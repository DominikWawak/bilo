/**
 * Shared property-test generators.
 *
 * Every property test in the repository draws its inputs from this module so
 * that the generated input space is declared once and cannot drift between
 * tests. The bounds encoded here come straight from the requirements:
 *
 * - Requirement 2.11 — property tests over the empty string, every node type in
 *   the configured node set, bodies of 0 to 1,000,000 characters, HTML
 *   metacharacters, emoji, combining marks, and right-to-left text; at least
 *   100 generated inputs per property.
 * - Requirement 2.4 / 2.5 — table descriptors of 1–20 columns, 1–500 rows and
 *   up to 1,000 characters per cell; diagram sources up to 50,000 characters.
 * - Requirement 12.10 — Interface_State round trip over both booleans, every
 *   integer width 200–480, and every subset of the live section identifiers.
 * - Requirement 7.8 / 7.9 — settings migration and its idempotence over
 *   persisted settings values written by the pre-change application.
 *
 * Sizing note: the declared bounds are large (a 1,000,000-character body, a
 * 500 x 20 table). Generating at the bound on every run would make the suite
 * unusably slow, so the default generators are weighted towards small values
 * and reach the bound rarely, with explicit `…AtBound` builders for tests that
 * want the extreme deliberately. Nothing here narrows the declared bounds —
 * it only changes how often each part of the range is sampled.
 *
 * Requirements: 2.11, 12.10, 7.8, 7.9
 */
import fc from 'fast-check'
import type { Parameters as FcParameters } from 'fast-check'

/* ── Shared run configuration ────────────────────────────────────── */

/** Minimum generated inputs per property, fixed by Requirements 2.11, 7.8, 7.9, 12.10. */
export const PROPERTY_RUNS = 100

/**
 * The single run configuration every property test passes to `fc.assert`, so
 * the run count is declared once. Spread it to override locally, e.g.
 * `{ ...fcConfig, numRuns: 20 }` for a deliberately expensive at-the-bound run.
 */
export const fcConfig: FcParameters<unknown> = {
  numRuns: PROPERTY_RUNS,
  // Keep counterexamples small enough to read in CI output.
  endOnFailure: false,
}

/* ── Declared bounds ─────────────────────────────────────────────── */

/** Requirement 2.10 — the largest Note body the Document_API accepts. */
export const BODY_MAX_CHARS = 1_000_000
/** Requirement 2.9 — `append_text` text bound. */
export const TEXT_MAX_CHARS = 100_000
/** Requirement 2.9 — `create_section_heading` text bound. */
export const HEADING_MAX_CHARS = 200
/** Requirement 2.9 — `append_tasks` item-count bound. */
export const TASKS_MAX_ITEMS = 500
/** Requirement 2.5 — `upsert_diagram` source bound. */
export const DIAGRAM_MAX_CHARS = 50_000

/** Requirement 2.4 — table descriptor bounds. */
export const TABLE_BOUNDS = {
  minColumns: 1,
  maxColumns: 20,
  minRows: 1,
  maxRows: 500,
  maxCellChars: 1_000,
} as const

/** Requirement 12.7 — Sidebar_Width bounds. */
export const SIDEBAR_WIDTH_BOUNDS = { min: 200, max: 480, default: 280 } as const

/**
 * Body lengths worth hitting exactly: both ends of the 0–1,000,000 range plus
 * the interior bounds the Document_API checks. Tests that want the extreme pass
 * these to {@link noteBodyOfLength} with a reduced `numRuns`.
 */
export const BODY_LENGTH_BOUNDARIES = [0, 1, 1_000, TEXT_MAX_CHARS, BODY_MAX_CHARS] as const

/* ── Text values ─────────────────────────────────────────────────── */

/**
 * HTML metacharacters and the sequences that break naive escaping. Requirement
 * 2.12 (injection safety) is about these surviving as character data.
 */
export const HTML_METACHARACTER_SAMPLES = [
  '<',
  '>',
  '&',
  '"',
  "'",
  '&amp;',
  '&lt;script&gt;',
  '<script>alert(1)</script>',
  '"><img src=x onerror=alert(1)>',
  '</p><p data-bilo-op="forged">',
  '<!-- comment -->',
  ']]>',
  '<![CDATA[x]]>',
  '&#60;&#62;',
  '\u0000',
  'a & b < c > d " e \' f',
] as const

/** Emoji, including multi-code-point sequences and ZWJ families. */
export const EMOJI_SAMPLES = [
  '😀',
  '🧑‍💻',
  '👩🏽‍🚀',
  '👨‍👩‍👧‍👦',
  '🇵🇱',
  '☺️',
  '🏳️‍🌈',
  '1️⃣',
] as const

/** Base letters carrying combining marks, which must not be normalised away. */
export const COMBINING_MARK_SAMPLES = [
  'e\u0301', // e + combining acute
  'a\u0300\u0308', // stacked marks
  'n\u0303',
  'o\u031B\u0301',
  '\u0915\u094D\u0937', // Devanagari conjunct
  'z\u0334\u0353\u0359', // many marks on one base
] as const

/** Right-to-left runs, including explicit bidi control characters. */
export const RTL_SAMPLES = [
  'שלום',
  'مرحبا بالعالم',
  'עברית and English',
  '\u200Fמימין לשמאל\u200E',
  '\u202Bمضمون\u202C',
  'نص\u0640عربي',
] as const

/** Plain ASCII words, so the common case is still well covered. */
const asciiText = fc.string({ unit: 'grapheme-ascii', minLength: 0, maxLength: 40 })

/** Arbitrary printable Unicode, graphemes kept intact. */
const unicodeText = fc.string({ unit: 'grapheme', minLength: 0, maxLength: 24 })

/** One hostile or interesting fragment. */
const textFragment = fc.oneof(
  { weight: 4, arbitrary: asciiText },
  { weight: 2, arbitrary: unicodeText },
  { weight: 2, arbitrary: fc.constantFrom(...HTML_METACHARACTER_SAMPLES) },
  { weight: 1, arbitrary: fc.constantFrom(...EMOJI_SAMPLES) },
  { weight: 1, arbitrary: fc.constantFrom(...COMBINING_MARK_SAMPLES) },
  { weight: 1, arbitrary: fc.constantFrom(...RTL_SAMPLES) },
  { weight: 1, arbitrary: fc.constantFrom(' ', '\n', '\t', '\u00A0', '\u2028') },
)

export type TextValueOptions = {
  /** Maximum generated length in UTF-16 code units. Default 200. */
  readonly maxChars?: number
  /** Reject the empty string. Default false — the empty string matters. */
  readonly nonEmpty?: boolean
}

/**
 * A text value a caller could hand to any Document_Operation: a join of ASCII,
 * arbitrary Unicode, HTML metacharacters, emoji, combining marks and
 * right-to-left runs (Requirement 2.11).
 */
export const textValue = (options: TextValueOptions = {}): fc.Arbitrary<string> => {
  const maxChars = options.maxChars ?? 200
  const joined = fc
    .array(textFragment, { minLength: options.nonEmpty ? 1 : 0, maxLength: 6 })
    .map((parts) => parts.join('').slice(0, maxChars))
  return options.nonEmpty ? joined.filter((s) => s.length > 0) : joined
}

/** A text value that fits the `create_section_heading` bound (≤200 chars). */
export const headingText = (): fc.Arbitrary<string> =>
  textValue({ maxChars: HEADING_MAX_CHARS, nonEmpty: true })

/** A `YYYY-MM-DD` calendar date. Never read from a clock (Requirement 2.8). */
export const isoDate = (): fc.Arbitrary<string> =>
  fc
    .date({ min: new Date('1970-01-01T00:00:00Z'), max: new Date('2099-12-31T00:00:00Z'), noInvalidDate: true })
    .map((d) => d.toISOString().slice(0, 10))

/** An opaque BlockId: 1–64 chars of `[A-Za-z0-9_-]` (design: `BlockId`). */
export const blockId = (): fc.Arbitrary<string> => fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/)

/* ── Note bodies ─────────────────────────────────────────────────── */

/**
 * The configured node set named by Requirement 2.2. A body generator must be
 * able to produce every one of these.
 */
export const CONFIGURED_NODE_TYPES = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'table',
  'codeBlock',
  'blockquote',
  'logBlock',
  'diagram',
  'doodle',
  'calculator',
  'image',
  'jiraTicket',
] as const

export type ConfiguredNodeType = (typeof CONFIGURED_NODE_TYPES)[number]

/** Escape text for use as HTML character data. */
const escapeText = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Escape text for use inside a double-quoted HTML attribute. */
const escapeAttribute = (value: string): string => escapeText(value).replace(/"/g, '&quot;')

const tableHtml = (rows: readonly (readonly string[])[], headerRow: boolean): string => {
  const cell = (text: string, header: boolean) =>
    header ? `<th>${escapeText(text)}</th>` : `<td>${escapeText(text)}</td>`
  const body = rows
    .map((row, index) => `<tr>${row.map((text) => cell(text, headerRow && index === 0)).join('')}</tr>`)
    .join('')
  return `<table><tbody>${body}</tbody></table>`
}

/**
 * An HTML fragment that contains the given node type. `listItem`, `taskItem`
 * and `jiraTicket` are not block-level in Bilo's schema, so they are wrapped in
 * the parent the schema requires — the fragment still exercises the type.
 */
export const nodeFragment = (type: ConfiguredNodeType): fc.Arbitrary<string> => {
  switch (type) {
    case 'paragraph':
      return textValue({ maxChars: 120 }).map((t) => `<p>${escapeText(t)}</p>`)
    case 'heading':
      return fc
        .tuple(fc.integer({ min: 1, max: 3 }), headingText())
        .map(([level, t]) => `<h${level}>${escapeText(t)}</h${level}>`)
    case 'bulletList':
    case 'listItem':
      return fc
        .array(textValue({ maxChars: 60 }), { minLength: 1, maxLength: 4 })
        .map((items) => `<ul>${items.map((t) => `<li><p>${escapeText(t)}</p></li>`).join('')}</ul>`)
    case 'orderedList':
      return fc
        .array(textValue({ maxChars: 60 }), { minLength: 1, maxLength: 4 })
        .map((items) => `<ol>${items.map((t) => `<li><p>${escapeText(t)}</p></li>`).join('')}</ol>`)
    case 'taskList':
    case 'taskItem':
      return fc
        .array(fc.tuple(textValue({ maxChars: 60 }), fc.boolean()), { minLength: 1, maxLength: 4 })
        .map(
          (items) =>
            `<ul data-type="taskList">${items
              .map(
                ([t, checked]) =>
                  `<li data-type="taskItem" data-checked="${checked}"><p>${escapeText(t)}</p></li>`,
              )
              .join('')}</ul>`,
        )
    case 'table':
      return tableDescriptor({ maxColumns: 4, maxRows: 4, maxCellChars: 40 }).map((t) =>
        tableHtml(t.rows, t.headerRow),
      )
    case 'codeBlock':
      return textValue({ maxChars: 120 }).map((t) => `<pre><code>${escapeText(t)}</code></pre>`)
    case 'blockquote':
      return textValue({ maxChars: 120 }).map((t) => `<blockquote><p>${escapeText(t)}</p></blockquote>`)
    case 'logBlock':
      return fc
        .tuple(isoDate(), textValue({ maxChars: 120 }))
        .map(
          ([date, t]) =>
            `<div data-log-block="true" data-log-date="${date}" class="log-block"><p>${escapeText(t)}</p></div>`,
        )
    case 'diagram':
      return fc
        .tuple(diagramSource({ maxChars: 200 }), textValue({ maxChars: 40 }))
        .map(
          ([code, title]) =>
            `<div data-diagram-block="true" data-diagram-code="${escapeAttribute(code)}" data-diagram-title="${escapeAttribute(title)}" class="diagram-block"></div>`,
        )
    case 'doodle':
      return textValue({ maxChars: 40 }).map(
        (title) =>
          `<div data-doodle-block="true" data-doodle-url="data:image/png;base64,iVBORw0KGgo=" data-doodle-title="${escapeAttribute(title)}" class="doodle-block"></div>`,
      )
    case 'calculator':
      return fc.constant('<div data-calc-block="true"></div>')
    case 'image':
      return textValue({ maxChars: 40 }).map(
        (alt) =>
          `<img src="data:image/png;base64,iVBORw0KGgo=" alt="${escapeAttribute(alt)}" class="image-block-img">`,
      )
    case 'jiraTicket':
      return fc
        .tuple(fc.stringMatching(/^[A-Z]{2,6}-[0-9]{1,5}$/), textValue({ maxChars: 40 }))
        .map(
          ([key, summary]) =>
            `<p><span data-jira-ticket="true" ticketKey="${key}" summary="${escapeAttribute(summary)}" statusCategory="todo" class="jira-inline-chip"></span>\u00A0</p>`,
        )
  }
}

export type NoteBodyOptions = {
  /** Maximum number of block fragments. Default 6. */
  readonly maxFragments?: number
  /** Include the empty string as a possible value. Default true (Requirement 2.2). */
  readonly allowEmpty?: boolean
  /** Restrict to these node types. Default: every configured type. */
  readonly nodeTypes?: readonly ConfiguredNodeType[]
}

/**
 * A valid Note body: either the empty string or an HTML string parseable under
 * the configured node set (Requirement 2.2). Fragment order and node types are
 * both generated, so a body may mix any of the 16 types.
 */
export const noteBody = (options: NoteBodyOptions = {}): fc.Arbitrary<string> => {
  const types = options.nodeTypes ?? CONFIGURED_NODE_TYPES
  const fragment = fc.constantFrom(...types).chain((type) => nodeFragment(type))
  const nonEmpty = fc
    .array(fragment, { minLength: 1, maxLength: options.maxFragments ?? 6 })
    .map((parts) => parts.join(''))
  if (options.allowEmpty === false) return nonEmpty
  return fc.oneof({ weight: 1, arbitrary: fc.constant('') }, { weight: 9, arbitrary: nonEmpty })
}

/**
 * A body containing every configured node type exactly once, in a generated
 * order. Cheap, and guarantees full node-set coverage in a single input.
 */
export const noteBodyCoveringEveryNodeType = (): fc.Arbitrary<string> =>
  fc
    .tuple(...CONFIGURED_NODE_TYPES.map((type) => nodeFragment(type)))
    .chain((fragments) => fc.shuffledSubarray(fragments, { minLength: fragments.length }))
    .map((fragments) => fragments.join(''))

/**
 * A valid body of approximately `chars` characters, built by repetition rather
 * than by generating a million random characters. Use it, with a reduced
 * `numRuns`, to exercise the 0–1,000,000 body range at its bound
 * (Requirement 2.10, 2.11).
 */
export const noteBodyOfLength = (chars: number): fc.Arbitrary<string> => {
  if (chars <= 0) return fc.constant('')
  return textValue({ maxChars: 200, nonEmpty: true }).map((seed) => {
    const escaped = escapeText(seed)
    const open = '<p>'
    const close = '</p>'
    const inner = Math.max(0, chars - open.length - close.length)
    let filler = ''
    while (filler.length < inner) filler += escaped
    return `${open}${filler.slice(0, inner)}${close}`
  })
}

/**
 * Body length drawn across the whole declared 0–1,000,000 range, weighted so
 * the common case stays small. Pair with {@link noteBodyOfLength}.
 */
export const noteBodyLength = (): fc.Arbitrary<number> =>
  fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: 0, max: 2_000 }) },
    { weight: 3, arbitrary: fc.integer({ min: 2_001, max: 100_000 }) },
    { weight: 1, arbitrary: fc.integer({ min: 100_001, max: BODY_MAX_CHARS }) },
  )

/* ── Table descriptors ───────────────────────────────────────────── */

/**
 * Structural mirror of the design's `TableDescriptor`. Declared locally so this
 * module type-checks before `src/features/document/` exists; the shape is
 * assignable to the real type once that lands.
 */
export type TableDescriptorLike = {
  readonly headerRow: boolean
  readonly columns: number
  readonly rows: readonly (readonly string[])[]
}

export type TableDescriptorOptions = {
  readonly maxColumns?: number
  readonly maxRows?: number
  readonly maxCellChars?: number
}

/**
 * Total characters of cell text a single generated table may hold. Keeps a
 * 500-row, 20-column table from also carrying 1,000-character cells, which
 * would be ten million characters per generated input.
 */
const TABLE_CELL_BUDGET = 20_000

/**
 * A `TableDescriptor` within the Requirement 2.4 bounds: 1–20 columns, 1–500
 * rows, ≤1,000 characters per cell. Column and row counts span the full range,
 * weighted small; per-cell length is capped by a total-character budget so
 * large tables stay cheap.
 */
export const tableDescriptor = (options: TableDescriptorOptions = {}): fc.Arbitrary<TableDescriptorLike> => {
  const maxColumns = Math.min(options.maxColumns ?? TABLE_BOUNDS.maxColumns, TABLE_BOUNDS.maxColumns)
  const maxRows = Math.min(options.maxRows ?? TABLE_BOUNDS.maxRows, TABLE_BOUNDS.maxRows)
  const maxCellChars = Math.min(options.maxCellChars ?? TABLE_BOUNDS.maxCellChars, TABLE_BOUNDS.maxCellChars)

  const columnCount = fc.integer({ min: TABLE_BOUNDS.minColumns, max: maxColumns })
  const rowCount =
    maxRows <= 20
      ? fc.integer({ min: TABLE_BOUNDS.minRows, max: maxRows })
      : fc.oneof(
          { weight: 9, arbitrary: fc.integer({ min: TABLE_BOUNDS.minRows, max: 20 }) },
          { weight: 1, arbitrary: fc.integer({ min: 21, max: maxRows }) },
        )

  return fc.tuple(columnCount, rowCount, fc.boolean()).chain(([columns, rows, headerRow]) => {
    const perCell = Math.max(1, Math.min(maxCellChars, Math.floor(TABLE_CELL_BUDGET / (columns * rows))))
    const cell = textValue({ maxChars: perCell })
    return fc
      .array(fc.array(cell, { minLength: columns, maxLength: columns }), {
        minLength: rows,
        maxLength: rows,
      })
      .map((grid) => ({ headerRow, columns, rows: grid }))
  })
}

/**
 * A table at the Requirement 2.4 maximum: 20 columns, 500 rows, 1,000-character
 * cells. Ten million characters per input, so run it with a small `numRuns`.
 */
export const tableDescriptorAtBound = (): fc.Arbitrary<TableDescriptorLike> =>
  textValue({ maxChars: 64, nonEmpty: true }).map((seed) => {
    let cell = ''
    while (cell.length < TABLE_BOUNDS.maxCellChars) cell += seed
    cell = cell.slice(0, TABLE_BOUNDS.maxCellChars)
    const row = Array.from({ length: TABLE_BOUNDS.maxColumns }, () => cell)
    return {
      headerRow: true,
      columns: TABLE_BOUNDS.maxColumns,
      rows: Array.from({ length: TABLE_BOUNDS.maxRows }, () => row),
    }
  })

/* ── Diagram sources ─────────────────────────────────────────────── */

export type DiagramSourceOptions = {
  /** Maximum generated length. Default 2,000; the declared bound is 50,000. */
  readonly maxChars?: number
}

/**
 * A diagram source of up to 50,000 characters including HTML metacharacters and
 * newlines (Requirement 2.5). Lengths are weighted small; the bound is reached
 * by repetition, not by generating 50,000 random characters.
 */
export const diagramSource = (options: DiagramSourceOptions = {}): fc.Arbitrary<string> => {
  const maxChars = Math.min(options.maxChars ?? 2_000, DIAGRAM_MAX_CHARS)
  const lines = fc.array(
    fc.oneof(
      textValue({ maxChars: 60 }),
      fc.constantFrom(
        'graph TD;',
        'A[Start] --> B{Choice}',
        'B -->|yes & no| C["<quoted>"]',
        'sequenceDiagram',
        '  Alice->>Bob: <hello>',
        'classDiagram',
        '%% a comment',
      ),
    ),
    { minLength: 0, maxLength: 12 },
  )
  return lines.map((parts) => parts.join('\n').slice(0, maxChars))
}

/** A diagram source padded to exactly the Requirement 2.5 bound. */
export const diagramSourceAtBound = (): fc.Arbitrary<string> =>
  diagramSource({ maxChars: 500 }).map((seed) => {
    const unit = seed.length > 0 ? `${seed}\n` : 'A-->B\n'
    let source = ''
    while (source.length < DIAGRAM_MAX_CHARS) source += unit
    return source.slice(0, DIAGRAM_MAX_CHARS)
  })

/* ── Interface_State ─────────────────────────────────────────────── */

/**
 * Structural mirror of the design's `InterfaceState`. Declared locally so this
 * module type-checks before `src/features/interfaceState/model.ts` exists.
 */
export type InterfaceStateLike = {
  readonly sidebarOpen: boolean
  readonly sidebarPinned: boolean
  readonly sidebarWidth: number
  readonly collapsedSectionIds: readonly string[]
}

/** A Section identifier, shaped like the ids the Note_Store generates. */
export const sectionId = (): fc.Arbitrary<string> => fc.stringMatching(/^[a-z0-9]{6,12}$/)

/** 1–12 distinct Section identifiers, standing in for the live Note_Store. */
export const sectionIds = (): fc.Arbitrary<string[]> =>
  fc.uniqueArray(sectionId(), { minLength: 1, maxLength: 12 })

export type InterfaceStateOptions = {
  /** The live Section identifiers; `collapsedSectionIds` is a subset of these. */
  readonly sectionIds?: readonly string[]
}

/**
 * A valid Interface_State: both Sidebar_Open_State values, both
 * Sidebar_Pinned_State values, every integer width in 200–480 inclusive, and
 * any subset of the supplied Section identifiers (Requirement 12.10).
 */
export const interfaceState = (options: InterfaceStateOptions = {}): fc.Arbitrary<InterfaceStateLike> =>
  fc.record({
    sidebarOpen: fc.boolean(),
    sidebarPinned: fc.boolean(),
    sidebarWidth: fc.integer({ min: SIDEBAR_WIDTH_BOUNDS.min, max: SIDEBAR_WIDTH_BOUNDS.max }),
    collapsedSectionIds: options.sectionIds
      ? fc.subarray([...options.sectionIds])
      : fc.uniqueArray(sectionId(), { minLength: 0, maxLength: 12 }),
  })

/**
 * A live section list together with an Interface_State whose collapsed ids are a
 * subset of it — the exact shape Requirement 12.10 quantifies over.
 */
export const interfaceStateWithSections = (): fc.Arbitrary<{
  liveSectionIds: readonly string[]
  state: InterfaceStateLike
}> =>
  sectionIds().chain((ids) =>
    interfaceState({ sectionIds: ids }).map((state) => ({ liveSectionIds: ids, state })),
  )

/**
 * Widths outside the accepted range, plus wrong-typed values: the inputs
 * Requirement 12.7 and 12.8 say must fall back to the default.
 */
export const invalidSidebarWidth = (): fc.Arbitrary<unknown> =>
  fc.oneof(
    fc.integer({ min: -10_000, max: SIDEBAR_WIDTH_BOUNDS.min - 1 }),
    fc.integer({ min: SIDEBAR_WIDTH_BOUNDS.max + 1, max: 10_000 }),
    fc.constantFrom<unknown>(null, undefined, '280', Number.NaN, Number.POSITIVE_INFINITY, 280.5, {}, []),
  )

/* ── Pre-change persisted settings ───────────────────────────────── */

/**
 * The Legacy_AI_Settings keys the Migration_Routine deletes (design: `LegacyKeys`).
 */
export const LEGACY_SETTINGS_KEYS = [
  'acpApiKey',
  'kiroApiKey',
  'preferredAgent',
  'cursorTranscriptsDir',
] as const

/** The keys the migration must preserve character-for-character. */
export const RETAINED_SETTINGS_KEYS = [
  'personalContext',
  'jiraBaseUrl',
  'jiraEmail',
  'jiraApiToken',
] as const

/**
 * Structural mirror of the settings object the pre-change application wrote to
 * `bilo-ai-runtime-settings` (`AIRuntimeSettings` in
 * `src/features/ai/useAIRuntimeSettings.ts`).
 */
export type PreChangeSettingsLike = {
  readonly acpApiKey: string
  readonly kiroApiKey: string
  readonly preferredAgent: 'cursor' | 'kiro'
  readonly personalContext: string
  readonly cursorTranscriptsDir: string
  readonly jiraBaseUrl: string
  readonly jiraEmail: string
  readonly jiraApiToken: string
}

/** A settings-sized free-text value: long enough to matter, short enough to be fast. */
const settingsText = () => textValue({ maxChars: 120 })

/**
 * A complete settings object as the pre-change application wrote it
 * (Requirement 7.8). Values include HTML metacharacters, emoji, combining marks
 * and right-to-left text, since the migration must preserve them exactly.
 */
export const preChangeSettings = (): fc.Arbitrary<PreChangeSettingsLike> =>
  fc.record({
    acpApiKey: settingsText(),
    kiroApiKey: settingsText(),
    preferredAgent: fc.constantFrom<'cursor' | 'kiro'>('cursor', 'kiro'),
    personalContext: settingsText(),
    cursorTranscriptsDir: settingsText(),
    jiraBaseUrl: settingsText(),
    jiraEmail: settingsText(),
    jiraApiToken: settingsText(),
  })

/**
 * A settings object with an arbitrary subset of keys present — the pre-change
 * reader filled missing keys with defaults, so partial objects are on disk too.
 */
export const partialPreChangeSettings = (): fc.Arbitrary<Partial<PreChangeSettingsLike>> =>
  preChangeSettings().chain((full) => {
    const keys = Object.keys(full) as (keyof PreChangeSettingsLike)[]
    return fc.subarray(keys).map((present) => {
      const picked: Partial<Record<keyof PreChangeSettingsLike, unknown>> = {}
      for (const key of present) picked[key] = full[key]
      return picked as Partial<PreChangeSettingsLike>
    })
  })

/**
 * A settings object carrying no Legacy_AI_Settings key — the input
 * Requirement 7.9 requires the Migration_Routine to leave byte-identical.
 */
export const postChangeSettings = (): fc.Arbitrary<{
  personalContext: string
  jiraBaseUrl: string
  jiraEmail: string
  jiraApiToken: string
}> =>
  fc.record({
    personalContext: settingsText(),
    jiraBaseUrl: settingsText(),
    jiraEmail: settingsText(),
    jiraApiToken: settingsText(),
  })

/**
 * The raw persisted string the Migration_Routine actually reads, including the
 * degenerate forms Requirement 7.15 names: absent, truncated, unparseable, and
 * type-mismatched.
 */
export const persistedSettingsRaw = (): fc.Arbitrary<string | null> =>
  fc.oneof(
    { weight: 6, arbitrary: preChangeSettings().map((s) => JSON.stringify(s)) },
    { weight: 3, arbitrary: partialPreChangeSettings().map((s) => JSON.stringify(s)) },
    { weight: 2, arbitrary: postChangeSettings().map((s) => JSON.stringify(s)) },
    { weight: 1, arbitrary: fc.constant(null) },
    {
      weight: 1,
      arbitrary: preChangeSettings()
        .chain((s) => {
          const json = JSON.stringify(s)
          return fc.integer({ min: 0, max: Math.max(0, json.length - 1) }).map((cut) => json.slice(0, cut))
        }),
    },
    { weight: 1, arbitrary: fc.constantFrom('', '{', 'null', '[]', '"a string"', '42', '{"a":', 'not json') },
    {
      weight: 1,
      arbitrary: fc
        .record({
          personalContext: fc.oneof<fc.Arbitrary<unknown>[]>(fc.integer(), fc.boolean(), fc.constant(null)),
          jiraBaseUrl: fc.oneof<fc.Arbitrary<unknown>[]>(fc.array(fc.integer()), fc.constant({})),
          preferredAgent: fc.oneof<fc.Arbitrary<unknown>[]>(fc.constant('vim'), fc.integer()),
        })
        .map((s) => JSON.stringify(s)),
    },
  )
