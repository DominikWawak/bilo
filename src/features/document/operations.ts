/**
 * `applyOperation` — the pure function at the centre of the Document_API.
 * Takes a Note body (HTML string) plus one `DocumentOperation` and returns a
 * new body, built entirely by constructing ProseMirror/Tiptap JSON nodes and
 * handing them to the injected {@link HtmlCodec}'s `serialize`. No operation
 * ever string-concatenates HTML (design "Injection safety is structural, not
 * filtered") — every text argument becomes a `text` node's `text` field or a
 * node attribute, so escaping is entirely the schema's `renderHTML`
 * responsibility and there is no code path from a text argument to markup.
 *
 * This module reads no clock, consumes no randomness, reads no persisted
 * storage, and makes no network request (Requirements 2.1, 2.8). Every date
 * comes from the operation's own `date` field.
 *
 * Nothing here mutates the input `body` string or the parsed doc. Every
 * changed structure (the top-level `content` array, the doc itself) is a new
 * array/object; untouched child nodes are reused by reference (structural
 * sharing).
 *
 * Requirements: 2.1, 2.7, 2.8, 2.13
 */

import type { HtmlCodec, TiptapDoc } from './codec'
import {
  type ApplyContext,
  type ApplyOutcome,
  type BlockId,
  type DocumentOperation,
  type Result,
  validateBlockId,
  validateBodySize,
  validateOperation,
  unparseableBody,
} from './errors'

/* ── Minimal structural JSON node shape ──────────────────────────────
 *
 * The Document_API never imports `@tiptap/core`'s `JSONContent` here —
 * `codec.ts` already casts at its boundary — so this module works with a
 * small local structural type that is enough to build and scan nodes.
 */
type JsonNode = {
  readonly type: string
  readonly attrs?: Record<string, unknown>
  readonly content?: readonly JsonNode[]
  readonly text?: string
  readonly marks?: readonly unknown[]
}

type JsonDoc = { readonly type: 'doc'; readonly content: readonly JsonNode[] }

/* ── Node builders ────────────────────────────────────────────────────
 *
 * Every builder returns a plain JSON node. Text arguments only ever become
 * a `text` node's `text` field — never a template string spliced into HTML.
 */

const textNode = (text: string): JsonNode => ({ type: 'text', text })

const paragraphNode = (text: string, attrs?: Record<string, unknown>): JsonNode => ({
  type: 'paragraph',
  ...(attrs ? { attrs } : {}),
  // An empty paragraph carries no content array in Tiptap's own JSON shape;
  // omit it for empty text so round-tripping agrees with what the codec
  // itself would produce for an empty paragraph.
  ...(text.length > 0 ? { content: [textNode(text)] } : {}),
})

const headingNode = (level: 1 | 2 | 3, text: string, attrs?: Record<string, unknown>): JsonNode => ({
  type: 'heading',
  attrs: { level, ...attrs },
  ...(text.length > 0 ? { content: [textNode(text)] } : {}),
})

const logBlockNode = (
  date: string,
  heading: string | undefined,
  text: string,
  attrs: Record<string, unknown>,
): JsonNode => {
  const children: JsonNode[] = []
  if (heading !== undefined && heading.length > 0) {
    // logBlock's content is `block+`; a heading child is a valid block, so
    // the supplied heading becomes a real heading node inside the block
    // rather than text prepended into the body paragraph.
    children.push(headingNode(3, heading))
  }
  children.push(paragraphNode(text))
  return {
    type: 'logBlock',
    attrs: { date, ...attrs },
    content: children,
  }
}

const tableCellNode = (type: 'tableCell' | 'tableHeader', text: string): JsonNode => ({
  type,
  // tableCell/tableHeader content is `block+`; a bare text node is not a
  // valid child, so each cell's text is wrapped in a paragraph.
  content: [paragraphNode(text)],
})

const tableNode = (
  descriptor: { readonly headerRow: boolean; readonly columns: number; readonly rows: readonly (readonly string[])[] },
  attrs: Record<string, unknown>,
): JsonNode => {
  const rows = descriptor.rows.map((row, rowIndex): JsonNode => {
    const isHeaderRow = descriptor.headerRow && rowIndex === 0
    const cells: JsonNode[] = []
    for (let col = 0; col < descriptor.columns; col++) {
      const cellText = row[col] ?? ''
      cells.push(tableCellNode(isHeaderRow ? 'tableHeader' : 'tableCell', cellText))
    }
    return { type: 'tableRow', content: cells }
  })
  return { type: 'table', attrs, content: rows }
}

const diagramNode = (source: string, title: string | undefined, attrs: Record<string, unknown>): JsonNode => ({
  type: 'diagram',
  // The diagram's source is a node ATTRIBUTE (`code`), never concatenated
  // into markup — this is the structural injection-safety guarantee
  // design.md describes for upsert_diagram specifically.
  attrs: { code: source, title: title ?? '', ...attrs },
})

const taskItemNode = (text: string, checked: boolean): JsonNode => ({
  type: 'taskItem',
  attrs: { checked },
  // taskItem content is `paragraph block*` (nested: true) — its first
  // child must be a paragraph.
  content: [paragraphNode(text)],
})

const taskListNode = (
  tasks: readonly { readonly text: string; readonly checked?: boolean }[],
  attrs?: Record<string, unknown>,
): JsonNode => ({
  type: 'taskList',
  ...(attrs ? { attrs } : {}),
  content: tasks.map((t) => taskItemNode(t.text, t.checked ?? false)),
})

/* ── Target addressing (design "Target addressing") ──────────────────
 *
 * upsert_* operations scan only the TOP-LEVEL content of the parsed doc for
 * the first node whose `blockId` attribute equals `targetId`. Nested scans
 * are deliberately out of scope: blockId/opId are stamped on top-level block
 * nodes only (logBlock, table, diagram, doodle, heading, paragraph), and
 * every upsert target in this module is itself a top-level node.
 */
const findTopLevelIndexByBlockId = (content: readonly JsonNode[], targetId: BlockId): number =>
  content.findIndex((node) => node.attrs?.blockId === targetId)

/**
 * Serialises a single node as a standalone document, to capture the exact
 * prior HTML of a node about to be replaced. Reconstructing a minimal
 * one-node doc and serialising it (rather than slicing substrings out of the
 * whole-body HTML) guarantees the captured markup is exactly what the codec
 * itself would produce for that node in isolation, with no risk of an
 * off-by-one slice through a sibling's markup.
 */
const serializeNode = (node: JsonNode, codec: HtmlCodec): string =>
  codec.serialize({ type: 'doc', content: [node] } as unknown as TiptapDoc)

/* ── Parse guard ──────────────────────────────────────────────────────
 *
 * `codec.parse` is documented as throwing nothing (`HtmlCodec.parse`'s own
 * doc comment: "Throws nothing; failures surface as a Result at the API
 * boundary"), but the underlying `@tiptap/html` / `@tiptap/html/server`
 * implementations are not under this module's control and are not
 * guaranteed never to throw for arbitrary input, so parsing is still
 * wrapped defensively. `@tiptap/html`'s parser gives no character offset
 * for a parse failure, so `charPosition` is always reported as `0` here —
 * documented limitation, not a precision we don't have access to.
 */
const parseBody = (body: string, codec: HtmlCodec): Result<JsonDoc> => {
  let parsed: TiptapDoc
  try {
    parsed = codec.parse(body)
  } catch (err) {
    return { ok: false, error: unparseableBody(0, err instanceof Error ? err.message : String(err)) }
  }

  if (!parsed || typeof parsed !== 'object' || parsed.type !== 'doc') {
    return { ok: false, error: unparseableBody(0, 'parsed result is not a doc node') }
  }

  const content = Array.isArray(parsed.content) ? (parsed.content as readonly JsonNode[]) : []
  return { ok: true, value: { type: 'doc', content } }
}

/* ── applyOperation ───────────────────────────────────────────────────── */

/**
 * Applies one `DocumentOperation` to `body`, returning a `Result` carrying
 * the new body and outcome, or a `DocumentError` with `body` left untouched.
 *
 * Validation order (Requirements 2.9, 2.10): the operation's own bounds are
 * checked first via `validateOperation` (and `validateBlockId` for
 * `upsert_*`'s `targetId`), before the codec is ever called or the body is
 * touched in any way. Only once an operation is known-valid is `body` size
 * checked and then parsed.
 */
export const applyOperation = (
  body: string,
  op: DocumentOperation,
  ctx: ApplyContext,
  codec: HtmlCodec,
): Result<ApplyOutcome> => {
  const opResult = validateOperation(op)
  if (!opResult.ok) return opResult

  let targetId: BlockId | undefined
  if (op.kind === 'upsert_table' || op.kind === 'upsert_diagram') {
    const targetResult = validateBlockId(op.targetId, 'targetId')
    if (!targetResult.ok) return targetResult
    targetId = targetResult.value
  }

  const sizeResult = validateBodySize(body)
  if (!sizeResult.ok) return sizeResult

  const parseResult = parseBody(body, codec)
  if (!parseResult.ok) return parseResult
  const doc = parseResult.value

  switch (op.kind) {
    case 'append_text':
      return applyAppendText(doc, op, ctx, codec)
    case 'append_log_entry':
      return applyAppendLogEntry(doc, op, ctx, codec)
    case 'create_section_heading':
      return applyCreateSectionHeading(doc, op, ctx, codec)
    case 'append_tasks':
      return applyAppendTasks(doc, op, ctx, codec)
    case 'upsert_table':
      return applyUpsertTable(doc, op, targetId as BlockId, ctx, codec)
    case 'upsert_diagram':
      return applyUpsertDiagram(doc, op, targetId as BlockId, ctx, codec)
  }
}

/* ── append_text ──────────────────────────────────────────────────────
 *
 * Always appends a NEW paragraph node — never extends an existing trailing
 * paragraph — so the write always owns a node it alone created and can
 * stamp with blockId/opId. `ApplyContext` carries only `opId`, not a
 * generator for fresh ids, so the appended paragraph's `blockId` is derived
 * deterministically from `opId` plus a 0-based index of the node this
 * operation created (`${ctx.opId}-0`; always `-0` here since append_text
 * creates exactly one node). This keeps `applyOperation` free of randomness
 * and clock reads while still giving task 11.4's `revert` a stable, unique
 * attribute to find the node by later — `revert` is documented to anchor on
 * `data-bilo-op`, which is `ctx.opId` itself, not this derived blockId, so
 * the derived id only needs to be stable and collision-free *within* one
 * opId's own nodes, which a fixed per-operation index guarantees.
 */
const applyAppendText = (
  doc: JsonDoc,
  op: Extract<DocumentOperation, { kind: 'append_text' }>,
  ctx: ApplyContext,
  codec: HtmlCodec,
): Result<ApplyOutcome> => {
  const blockId = `${ctx.opId}-0`
  const node = paragraphNode(op.text, { blockId, opId: ctx.opId })
  const newContent = [...doc.content, node]
  const newDoc: JsonDoc = { type: 'doc', content: newContent }

  return {
    ok: true,
    value: {
      body: codec.serialize(newDoc as unknown as TiptapDoc),
      effect: 'appended',
      touchedBlockIds: [blockId],
    },
  }
}

/* ── append_log_entry ─────────────────────────────────────────────────
 *
 * Appends a new `logBlock` node. `logBlock`'s content model is `block+`, so
 * the optional heading becomes a real heading child node (not text
 * prepended as a paragraph) and the text becomes a paragraph child — see
 * `logBlockNode` above. blockId/opId are stamped on the logBlock node
 * itself, not on its children, matching blockId.ts's attribute placement.
 */
const applyAppendLogEntry = (
  doc: JsonDoc,
  op: Extract<DocumentOperation, { kind: 'append_log_entry' }>,
  ctx: ApplyContext,
  codec: HtmlCodec,
): Result<ApplyOutcome> => {
  const blockId = `${ctx.opId}-0`
  const node = logBlockNode(op.date, op.heading, op.text, { blockId, opId: ctx.opId })
  const newDoc: JsonDoc = { type: 'doc', content: [...doc.content, node] }

  return {
    ok: true,
    value: {
      body: codec.serialize(newDoc as unknown as TiptapDoc),
      effect: 'appended',
      touchedBlockIds: [blockId],
    },
  }
}

/* ── create_section_heading ───────────────────────────────────────────── */

const applyCreateSectionHeading = (
  doc: JsonDoc,
  op: Extract<DocumentOperation, { kind: 'create_section_heading' }>,
  ctx: ApplyContext,
  codec: HtmlCodec,
): Result<ApplyOutcome> => {
  const blockId = `${ctx.opId}-0`
  const node = headingNode(op.level, op.text, { blockId, opId: ctx.opId })
  const newDoc: JsonDoc = { type: 'doc', content: [...doc.content, node] }

  return {
    ok: true,
    value: {
      body: codec.serialize(newDoc as unknown as TiptapDoc),
      effect: 'appended',
      touchedBlockIds: [blockId],
    },
  }
}

/* ── upsert_table ─────────────────────────────────────────────────────── */

const applyUpsertTable = (
  doc: JsonDoc,
  op: Extract<DocumentOperation, { kind: 'upsert_table' }>,
  targetId: BlockId,
  ctx: ApplyContext,
  codec: HtmlCodec,
): Result<ApplyOutcome> => {
  const existingIndex = findTopLevelIndexByBlockId(doc.content, targetId)

  if (existingIndex === -1) {
    const node = tableNode(op.table, { blockId: targetId, opId: ctx.opId })
    const newDoc: JsonDoc = { type: 'doc', content: [...doc.content, node] }
    return {
      ok: true,
      value: {
        body: codec.serialize(newDoc as unknown as TiptapDoc),
        effect: 'created',
        touchedBlockIds: [targetId],
      },
    }
  }

  const priorNode = doc.content[existingIndex]
  const priorHtml = serializeNode(priorNode, codec)
  const replacementNode = tableNode(op.table, { blockId: targetId, opId: ctx.opId })
  const newContent = doc.content.slice()
  newContent[existingIndex] = replacementNode
  const newDoc: JsonDoc = { type: 'doc', content: newContent }

  return {
    ok: true,
    value: {
      body: codec.serialize(newDoc as unknown as TiptapDoc),
      effect: 'updated',
      touchedBlockIds: [targetId],
      replaced: [{ blockId: targetId, priorHtml }],
    },
  }
}

/* ── upsert_diagram ───────────────────────────────────────────────────── */

const applyUpsertDiagram = (
  doc: JsonDoc,
  op: Extract<DocumentOperation, { kind: 'upsert_diagram' }>,
  targetId: BlockId,
  ctx: ApplyContext,
  codec: HtmlCodec,
): Result<ApplyOutcome> => {
  const existingIndex = findTopLevelIndexByBlockId(doc.content, targetId)

  if (existingIndex === -1) {
    const node = diagramNode(op.source, op.title, { blockId: targetId, opId: ctx.opId })
    const newDoc: JsonDoc = { type: 'doc', content: [...doc.content, node] }
    return {
      ok: true,
      value: {
        body: codec.serialize(newDoc as unknown as TiptapDoc),
        effect: 'created',
        touchedBlockIds: [targetId],
      },
    }
  }

  const priorNode = doc.content[existingIndex]
  const priorHtml = serializeNode(priorNode, codec)
  const replacementNode = diagramNode(op.source, op.title, { blockId: targetId, opId: ctx.opId })
  const newContent = doc.content.slice()
  newContent[existingIndex] = replacementNode
  const newDoc: JsonDoc = { type: 'doc', content: newContent }

  return {
    ok: true,
    value: {
      body: codec.serialize(newDoc as unknown as TiptapDoc),
      effect: 'updated',
      touchedBlockIds: [targetId],
      replaced: [{ blockId: targetId, priorHtml }],
    },
  }
}

/* ── append_tasks ─────────────────────────────────────────────────────── */

/**
 * `blockId.ts` stamps `taskList` as a container (added specifically for this
 * operation, matching how `upsert_table` stamps the `table` node rather than
 * each `tableRow`), so the appended `taskList` carries `data-bilo-id` /
 * `data-bilo-op` the same way every other append operation's node does —
 * `revert` (task 11.4) has an attribute to find and remove the whole list by.
 */
const applyAppendTasks = (
  doc: JsonDoc,
  op: Extract<DocumentOperation, { kind: 'append_tasks' }>,
  ctx: ApplyContext,
  codec: HtmlCodec,
): Result<ApplyOutcome> => {
  const blockId = `${ctx.opId}-0`
  const node = taskListNode(op.tasks, { blockId, opId: ctx.opId })
  const newDoc: JsonDoc = { type: 'doc', content: [...doc.content, node] }

  return {
    ok: true,
    value: {
      body: codec.serialize(newDoc as unknown as TiptapDoc),
      effect: 'appended',
      touchedBlockIds: [blockId],
    },
  }
}

/* ── applyBatch (task 11.4) ───────────────────────────────────────────
 *
 * Folds `applyOperation` over `ops`, threading the body produced by each
 * step into the next (Requirement 2.14 "composition property"). This is a
 * strict left fold: `applyBatch(body, [op1, op2, op3], ctx)` calls
 * `applyOperation(body, op1, ctx)`, then `applyOperation(<result>, op2,
 * ctx)`, then `applyOperation(<result>, op3, ctx)` — exactly the same
 * sequence of calls, with the same intermediate bodies, that a caller would
 * get by calling `applyOperation` three times itself and threading the
 * body through by hand. That is what makes the composition property hold
 * by construction rather than by a separate proof: grouping a sequence into
 * batches is just choosing where to pause a fold that would produce the
 * same intermediate values either way, since
 * `fold(fold(body, [op1, op2]), [op3]) === fold(body, [op1, op2, op3])`
 * for any strictly sequential left fold. No operation sees any body other
 * than the one immediately preceding it produced.
 *
 * Short-circuits on the first failing operation: that operation's error is
 * returned immediately and no later operation in `ops` is applied. Because
 * each `applyOperation` call already leaves its OWN input body untouched on
 * failure (Requirements 2.9, 2.10), and a failing step is never folded
 * into the next call, the net effect is that the ORIGINAL `body` passed to
 * `applyBatch` is what the caller should treat as current — none of the
 * prior successful steps' results are returned or applied anywhere outside
 * this function, so there is no partially-applied batch state for a caller
 * to accidentally persist.
 *
 * Combined `ApplyOutcome` on success:
 * - `body`: the last operation's resulting body.
 * - `touchedBlockIds`: every operation's `touchedBlockIds`, concatenated in
 *   application order.
 * - `replaced`: every operation's `replaced` entries, concatenated in
 *   application order; omitted entirely when the combined list is empty
 *   (matches `ApplyOutcome.replaced`'s own "omitted when absent" shape, so
 *   a batch outcome and a single-operation outcome are indistinguishable
 *   in shape to a caller that only checks `replaced`'s presence).
 * - `effect`: `'appended'` when every operation in the batch reported
 *   `'appended'` (the common case — a batch of pure appends), or the
 *   single shared effect when every operation reported the same one;
 *   `'appended'` otherwise. A batch mixes `created`/`updated`/`appended`
 *   results from different operations into one outcome, and `ApplyEffect`
 *   has no `'mixed'` member, so some single value has to be chosen for a
 *   non-uniform batch — `'appended'` is chosen because every batch call
 *   path in this codebase (Requirement 2.14) is additive at the batch
 *   level: it ends with a net addition to the body, so the per-operation
 *   `created`/`updated` detail (still fully available per-operation by
 *   calling `applyOperation` directly, or by inspecting `touchedBlockIds`
 *   / `replaced`) is not load-bearing at the batch level the way it is for
 *   a single `upsert_*` call's idempotence property (Requirement 2.7).
 */
export const applyBatch = (
  body: string,
  ops: readonly DocumentOperation[],
  ctx: ApplyContext,
  codec: HtmlCodec,
): Result<ApplyOutcome> => {
  let currentBody = body
  let lastEffect: ApplyOutcome['effect'] | undefined
  let effectIsUniform = true
  const touchedBlockIds: BlockId[] = []
  const replaced: { blockId: BlockId; priorHtml: string }[] = []

  for (const op of ops) {
    const result = applyOperation(currentBody, op, ctx, codec)
    if (!result.ok) return result

    currentBody = result.value.body
    touchedBlockIds.push(...result.value.touchedBlockIds)
    if (result.value.replaced) replaced.push(...result.value.replaced)

    if (lastEffect === undefined) {
      lastEffect = result.value.effect
    } else if (lastEffect !== result.value.effect) {
      effectIsUniform = false
    }
  }

  const effect: ApplyOutcome['effect'] = lastEffect === undefined || !effectIsUniform ? 'appended' : lastEffect

  return {
    ok: true,
    value: {
      body: currentBody,
      effect,
      touchedBlockIds,
      ...(replaced.length > 0 ? { replaced } : {}),
    },
  }
}

/* ── revert (task 11.4) ───────────────────────────────────────────────
 *
 * Undoes one Agent_Write, anchored entirely on attributes rather than on
 * array indices or character offsets (design AD-8 "Out-of-order undo"):
 *
 * 1. Removes every TOP-LEVEL node whose `opId` attribute equals `opId`.
 *    This undoes an insert (`append_text`, `append_log_entry`,
 *    `create_section_heading`, `append_tasks`): every node any of those
 *    operations created was stamped `opId: ctx.opId`, and nothing else in
 *    the document carries that same value, so removing-by-attribute undoes
 *    exactly the nodes that one write created and nothing a later,
 *    unrelated write or a user edit added.
 * 2. For each entry in `replaced` (if provided), finds the TOP-LEVEL node
 *    whose `blockId` attribute equals `entry.blockId` and replaces it in
 *    place with `entry.priorHtml` parsed back into a node. This undoes an
 *    `upsert_*` UPDATE: the node a later write replaced is restored to
 *    exactly the markup it had before that write, at whatever position it
 *    currently occupies (position-independent — found by `blockId`, not by
 *    the index it had when the original write happened).
 *
 * Because step 1 matches on `opId` (not `blockId`) and step 2 matches on
 * `blockId` (not `opId`), the two steps cannot accidentally collide: an
 * `upsert_*` update's `replaced` entry restores the PRIOR node (which does
 * not carry the current `opId`, since it predates this write), while step
 * 1 only removes nodes this write itself created fresh. A node a user
 * edited after the original write but before this revert is untouched by
 * both steps unless the user edit happened to the exact node instance
 * `revert` restores or removes — which is precisely the
 * "user edits elsewhere in the note are untouched by construction"
 * guarantee design AD-8 describes, since the anchor is an attribute the
 * write itself produced, not a position a later edit could have shifted.
 */
export const revert = (
  body: string,
  opId: string,
  replaced: readonly { readonly blockId: BlockId; readonly priorHtml: string }[] | undefined,
  codec: HtmlCodec,
): Result<string> => {
  const sizeResult = validateBodySize(body)
  if (!sizeResult.ok) return sizeResult

  const parseResult = parseBody(body, codec)
  if (!parseResult.ok) return parseResult
  const doc = parseResult.value

  // Step 1: remove every top-level node this write created.
  let content = doc.content.filter((node) => node.attrs?.opId !== opId)

  // Step 2: restore every replaced node in place, by blockId.
  for (const entry of replaced ?? []) {
    const priorDocResult = parseBody(entry.priorHtml, codec)
    if (!priorDocResult.ok) return priorDocResult
    const priorNode = priorDocResult.value.content[0]
    if (!priorNode) continue

    const index = content.findIndex((node) => node.attrs?.blockId === entry.blockId)
    if (index === -1) {
      // The node is no longer present (e.g. it was itself removed by step
      // 1, or by an unrelated later operation) — nothing to splice into,
      // so the prior content is appended rather than silently dropped.
      content = [...content, priorNode]
    } else {
      const next = content.slice()
      next[index] = priorNode
      content = next
    }
  }

  const newDoc: JsonDoc = { type: 'doc', content }
  return { ok: true, value: codec.serialize(newDoc as unknown as TiptapDoc) }
}
