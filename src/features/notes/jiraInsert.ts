/**
 * Jira_Chip insertion planner.
 *
 * A pure decision about what follows a `jiraTicket` node when it is inserted:
 * whether a `\u00A0` separator has to be emitted, where that separator goes,
 * and where the caret lands afterwards. It takes plain document text — no
 * editor instance, no DOM, no clock, no randomness — so the `/jira` overlay
 * path, the paste path, and the property tests can all share one answer.
 *
 * Requirements: 1.2, 1.3
 */

/** The single separator character a Jira_Chip insertion ever emits. */
export const JIRA_SEPARATOR = '\u00A0'

/**
 * Document positions a `jiraTicket` node occupies. It is an inline atom, so it
 * counts as one position regardless of the text it renders.
 */
export const JIRA_NODE_SIZE = 1

/**
 * True when `ch` already separates the chip from what follows, so emitting
 * another separator would leave two whitespace characters in the text.
 *
 * Criterion 1.2 names the space and the non-breaking space. Every other
 * whitespace character is treated the same way, which keeps the round-trip
 * property in criterion 1.4 ("exactly one whitespace character") true for text
 * that happens to carry a tab or a thin space at the insertion position.
 *
 * `null`, `undefined`, and `''` stand for "nothing follows" (end of block), and
 * are not separators: a chip at the end of a paragraph still gets one.
 */
export const isExistingSeparator = (ch: string | null | undefined): boolean =>
  typeof ch === 'string' && ch.length > 0 && /\s/u.test(ch)

/** Input to {@link planJiraInsert}: the text after the insertion point. */
export type JiraInsertContext = {
  /**
   * Document text from the insertion position to the end of the block the node
   * is inserted into. `''` means the insertion position is at the end of the
   * paragraph. Only the first character is inspected; callers may pass the
   * whole remainder of the block or just that character.
   */
  readonly textAfter: string
  /** Document position the `jiraTicket` node is inserted at. */
  readonly insertPos: number
  /** Positions the inserted node occupies. Defaults to {@link JIRA_NODE_SIZE}. */
  readonly nodeSize?: number
}

/** The planned insertion. Nothing here depends on editor state. */
export type JiraInsertPlan = {
  /** Whether a separator has to be inserted after the node. */
  readonly emitSeparator: boolean
  /** Text to insert after the node: the separator, or `''` when none is due. */
  readonly separator: string
  /**
   * Document position the separator is inserted at, or `null` when no
   * separator is emitted. Always immediately after the inserted node.
   */
  readonly separatorPos: number | null
  /**
   * Document position for the caret once the plan is applied: immediately after
   * the separator when one is emitted, otherwise immediately after the node.
   */
  readonly caretPos: number
  /**
   * The character the planner inspected, or `null` at the end of the block.
   * Reported so callers and tests can see what drove the decision.
   */
  readonly followingChar: string | null
}

/**
 * Plan a Jira_Chip insertion from the text that follows the insertion position.
 *
 * Emits exactly one `\u00A0` unless the following character already separates
 * the chip from the next character, and places the caret immediately after
 * whichever of the two ends the insertion.
 */
export const planJiraInsert = ({
  textAfter,
  insertPos,
  nodeSize = JIRA_NODE_SIZE,
}: JiraInsertContext): JiraInsertPlan => {
  // Whitespace is all BMP, so one UTF-16 unit is enough to classify it.
  const followingChar = textAfter.length > 0 ? textAfter.slice(0, 1) : null
  const emitSeparator = !isExistingSeparator(followingChar)
  const afterNode = Math.max(0, insertPos) + Math.max(0, nodeSize)

  return {
    emitSeparator,
    separator: emitSeparator ? JIRA_SEPARATOR : '',
    separatorPos: emitSeparator ? afterNode : null,
    caretPos: emitSeparator ? afterNode + JIRA_SEPARATOR.length : afterNode,
    followingChar,
  }
}

/**
 * {@link planJiraInsert} from a block's full text plus a character offset into
 * it. `offset` is clamped into `[0, text.length]`; `insertPos` defaults to the
 * clamped offset, which is what a caller working in plain text (a property
 * test, say) wants.
 */
export const planJiraInsertInText = (
  text: string,
  offset: number,
  options: { readonly insertPos?: number; readonly nodeSize?: number } = {},
): JiraInsertPlan => {
  const safeOffset = Math.max(0, Math.min(offset, text.length))
  return planJiraInsert({
    textAfter: text.slice(safeOffset),
    insertPos: options.insertPos ?? safeOffset,
    nodeSize: options.nodeSize,
  })
}
/* ── Backspace around the chip ───────────────────────────────────── */

/**
 * What Backspace does at a caret sitting just behind a Jira_Chip or behind the
 * separator that follows one.
 *
 * - `none` — nothing Jira-specific applies; the editor's own handling stands.
 * - `delete-separator` — remove only the `\u00A0`, leaving the node and its
 *   attributes untouched (criterion 1.13).
 * - `delete-node` — remove the whole `jiraTicket` node in one action, leaving
 *   the surrounding paragraph text unchanged (criterion 1.14).
 */
export type JiraBackspaceAction = 'none' | 'delete-separator' | 'delete-node'

/**
 * Document context Backspace is decided from. Every field is plain data, so the
 * decision is testable without an editor: the caller reads these off the
 * ProseMirror selection and the keymap applies whatever comes back.
 */
export type JiraBackspaceContext = {
  /** Document position of the caret. */
  readonly caretPos: number
  /** Whether the selection is a caret. A range selection is never ours. */
  readonly selectionEmpty: boolean
  /**
   * The text character immediately before the caret, or `null` when an inline
   * node (rather than text) precedes it, or the caret sits at the block start.
   */
  readonly charBefore: string | null
  /** Whether the node immediately before the caret is a `jiraTicket`. */
  readonly chipBeforeCaret: boolean
  /** Whether a `jiraTicket` sits immediately before {@link charBefore}. */
  readonly chipBeforeChar: boolean
  /** Positions the chip occupies. Defaults to {@link JIRA_NODE_SIZE}. */
  readonly chipSize?: number
}

/** The planned deletion. `from`/`to`/`caretPos` are `null` for `none`. */
export type JiraBackspacePlan = {
  readonly action: JiraBackspaceAction
  /** Start of the range to delete. */
  readonly from: number | null
  /** End of the range to delete. */
  readonly to: number | null
  /** Where the caret lands once the range is gone. */
  readonly caretPos: number | null
}

const NO_BACKSPACE_PLAN: JiraBackspacePlan = {
  action: 'none',
  from: null,
  to: null,
  caretPos: null,
}

/**
 * Decide what Backspace should do next to a Jira_Chip.
 *
 * Two cases are claimed, and only those two. The caret immediately after the
 * chip's separator deletes the separator alone and lands immediately after the
 * chip; the caret immediately after the chip itself removes the node whole,
 * rather than selecting it and waiting for a second keypress. Everything else
 * is left to the editor's own Backspace.
 *
 * Requirements: 1.13, 1.14
 */
export const planJiraBackspace = ({
  caretPos,
  selectionEmpty,
  charBefore,
  chipBeforeCaret,
  chipBeforeChar,
  chipSize = JIRA_NODE_SIZE,
}: JiraBackspaceContext): JiraBackspacePlan => {
  if (!selectionEmpty) return NO_BACKSPACE_PLAN

  // Criterion 1.13: only the separator the insertion planner emits, and only
  // when it is the chip's own separator. A plain space is somebody's text.
  if (charBefore === JIRA_SEPARATOR && chipBeforeChar) {
    const from = caretPos - JIRA_SEPARATOR.length
    if (from < 0) return NO_BACKSPACE_PLAN
    return { action: 'delete-separator', from, to: caretPos, caretPos: from }
  }

  // Criterion 1.14: nothing between the caret and the chip.
  if (charBefore === null && chipBeforeCaret) {
    const from = caretPos - Math.max(1, chipSize)
    if (from < 0) return NO_BACKSPACE_PLAN
    return { action: 'delete-node', from, to: caretPos, caretPos: from }
  }

  return NO_BACKSPACE_PLAN
}
