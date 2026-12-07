/**
 * Document_API error type, operation/outcome types, and bound validation.
 *
 * This module is strictly pure (design "The Document_API is strictly pure"):
 * it reads no clock, consumes no randomness, reads no persisted storage, and
 * makes no network request. No function here mutates any input it is given.
 *
 * The operation and outcome types (`DocumentOperation`, `ApplyContext`,
 * `ApplyEffect`, `ApplyOutcome`) live here alongside `DocumentError` and
 * `Result` because `operations.ts` (task 11.2) needs all of them together to
 * validate-then-apply, and `errors.ts` has no dependency on `operations.ts` —
 * keeping them in one file avoids a circular import between the two.
 *
 * Requirements: 2.9, 2.10
 */

/* ── Core opaque/value types (design "Operation descriptors") ───────── */

/** Opaque, caller-supplied block identifier. 1..64 chars, `[A-Za-z0-9_-]`. */
export type BlockId = string

/** A `YYYY-MM-DD` calendar date. Validated; never derived from a clock. */
export type IsoDate = string

export type TableDescriptor = {
  readonly headerRow: boolean
  /** 1..20 */
  readonly columns: number
  /** rows.length 1..500; each cell 0..1000 chars */
  readonly rows: readonly (readonly string[])[]
}

export type DocumentOperation =
  | { readonly kind: 'append_text'; readonly text: string } // <= 100_000 chars
  | { readonly kind: 'append_log_entry'; readonly date: IsoDate; readonly heading?: string; readonly text: string }
  | { readonly kind: 'create_section_heading'; readonly level: 1 | 2 | 3; readonly text: string } // <= 200 chars
  | { readonly kind: 'upsert_table'; readonly targetId: BlockId; readonly table: TableDescriptor }
  | {
      readonly kind: 'upsert_diagram'
      readonly targetId: BlockId
      readonly source: string // <= 50_000 chars
      readonly title?: string
    }
  | {
      readonly kind: 'append_tasks'
      readonly tasks: readonly { readonly text: string; readonly checked?: boolean }[] // <= 500 items
    }

/**
 * Everything impure an operation needs, supplied by the caller. The presence
 * of this type is what makes the Document_API pure: no clock, no randomness,
 * no storage.
 */
export type ApplyContext = {
  /** Stamped as data-bilo-op on every node the operation creates or replaces. */
  readonly opId: string
}

export type ApplyEffect = 'created' | 'updated' | 'appended'

export type ApplyOutcome = {
  readonly body: string
  readonly effect: ApplyEffect
  readonly touchedBlockIds: readonly BlockId[]
  readonly replaced?: readonly { readonly blockId: BlockId; readonly priorHtml: string }[]
}

/* ── Errors and Result (design "Errors") ─────────────────────────────── */

export type DocumentError =
  | { readonly code: 'schema_violation'; readonly field: string; readonly bound: string; readonly actual: string }
  | { readonly code: 'unparseable_body'; readonly charPosition: number; readonly detail: string }
  | { readonly code: 'invalid_date'; readonly field: string; readonly value: string }
  | { readonly code: 'body_too_large'; readonly limit: number; readonly actual: number }

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: DocumentError }

/* ── Declared bounds (Requirement 2.9, 2.10) ─────────────────────────── */

/** `append_text` text bound. */
export const TEXT_MAX_CHARS = 100_000
/** `append_tasks` item-count bound. */
export const TASKS_MAX_ITEMS = 500
/** `create_section_heading` text bound. */
export const HEADING_MAX_CHARS = 200
/** `upsert_table` minimum column count. */
export const TABLE_MIN_COLUMNS = 1
/** `upsert_table` maximum column count. */
export const TABLE_MAX_COLUMNS = 20
/** `upsert_table` minimum row count. */
export const TABLE_MIN_ROWS = 1
/** `upsert_table` maximum row count. */
export const TABLE_MAX_ROWS = 500
/** `upsert_table` maximum characters per cell. */
export const TABLE_MAX_CELL_CHARS = 1_000
/** `upsert_diagram` source bound. */
export const DIAGRAM_MAX_CHARS = 50_000
/** The largest Note body the Document_API accepts. */
export const BODY_MAX_CHARS = 1_000_000

/** Shape a `BlockId` must match: 1..64 chars of `[A-Za-z0-9_-]`. */
const BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/** Shape an `IsoDate` must match before calendar validity is checked. */
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/* ── Error constructors ──────────────────────────────────────────────── */

const schemaViolation = (field: string, bound: string, actual: string): DocumentError => ({
  code: 'schema_violation',
  field,
  bound,
  actual,
})

const invalidDate = (field: string, value: string): DocumentError => ({
  code: 'invalid_date',
  field,
  value,
})

const bodyTooLarge = (limit: number, actual: number): DocumentError => ({
  code: 'body_too_large',
  limit,
  actual,
})

/**
 * Constructs an `unparseable_body` error. Nothing in this module calls this
 * today — it is reserved for the codec failure path implemented in
 * `operations.ts` (task 11.2), which is the only place that can observe a
 * parse failure and its character position.
 */
export const unparseableBody = (charPosition: number, detail: string): DocumentError => ({
  code: 'unparseable_body',
  charPosition,
  detail,
})

/* ── Validation functions ────────────────────────────────────────────── */
/*
 * Every function below is pure and total: given the same input it always
 * returns the same `Result`, it never throws, and it never mutates its
 * argument. Each returns `Result<T>` so callers (task 11.2's
 * `applyOperation`) can short-circuit on `{ ok: false }` before mutating
 * anything.
 */

/**
 * Validates an `IsoDate` string shape (`YYYY-MM-DD`) and that it names a real
 * proleptic Gregorian calendar date (rejects e.g. `2024-02-30`). `field` names
 * the operation field being validated, for the returned error.
 */
export const validateIsoDate = (value: string, field: string): Result<IsoDate> => {
  const match = ISO_DATE_PATTERN.exec(value)
  if (!match) return { ok: false, error: invalidDate(field, value) }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])

  // UTC avoids any local-timezone rollover affecting the day-of-month check.
  const date = new Date(Date.UTC(year, month - 1, day))
  const isRealCalendarDate =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day

  if (!isRealCalendarDate) return { ok: false, error: invalidDate(field, value) }
  return { ok: true, value }
}

/**
 * Validates a `BlockId` shape: 1..64 characters of `[A-Za-z0-9_-]`. `field`
 * names the operation field being validated, for the returned error.
 */
export const validateBlockId = (value: string, field: string): Result<BlockId> => {
  if (!BLOCK_ID_PATTERN.test(value)) {
    return { ok: false, error: schemaViolation(field, '1..64 chars of [A-Za-z0-9_-]', value) }
  }
  return { ok: true, value }
}

/** Validates overall Note body size against `BODY_MAX_CHARS`. */
export const validateBodySize = (body: string): Result<string> => {
  if (body.length > BODY_MAX_CHARS) {
    return { ok: false, error: bodyTooLarge(BODY_MAX_CHARS, body.length) }
  }
  return { ok: true, value: body }
}

/** Validates a `TableDescriptor` against the table bounds. */
export const validateTableDescriptor = (table: TableDescriptor): Result<TableDescriptor> => {
  if (table.columns < TABLE_MIN_COLUMNS || table.columns > TABLE_MAX_COLUMNS) {
    return {
      ok: false,
      error: schemaViolation('table.columns', `${TABLE_MIN_COLUMNS}..${TABLE_MAX_COLUMNS} columns`, String(table.columns)),
    }
  }

  if (table.rows.length < TABLE_MIN_ROWS || table.rows.length > TABLE_MAX_ROWS) {
    return {
      ok: false,
      error: schemaViolation('table.rows', `${TABLE_MIN_ROWS}..${TABLE_MAX_ROWS} rows`, String(table.rows.length)),
    }
  }

  for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex++) {
    const row = table.rows[rowIndex]
    for (let cellIndex = 0; cellIndex < row.length; cellIndex++) {
      const cell = row[cellIndex]
      if (cell.length > TABLE_MAX_CELL_CHARS) {
        return {
          ok: false,
          error: schemaViolation(
            `table.rows[${rowIndex}][${cellIndex}]`,
            `<= ${TABLE_MAX_CELL_CHARS} chars`,
            String(cell.length),
          ),
        }
      }
    }
  }

  return { ok: true, value: table }
}

/**
 * Validates one `DocumentOperation` against its declared bound(s). Does not
 * validate `targetId` shape for `upsert_table` / `upsert_diagram` — callers
 * that need that should also call {@link validateBlockId} on `targetId`.
 */
export const validateOperation = (op: DocumentOperation): Result<DocumentOperation> => {
  switch (op.kind) {
    case 'append_text': {
      if (op.text.length > TEXT_MAX_CHARS) {
        return { ok: false, error: schemaViolation('text', `<= ${TEXT_MAX_CHARS} chars`, String(op.text.length)) }
      }
      return { ok: true, value: op }
    }

    case 'append_log_entry': {
      const dateResult = validateIsoDate(op.date, 'date')
      if (!dateResult.ok) return dateResult
      if (op.text.length > TEXT_MAX_CHARS) {
        return { ok: false, error: schemaViolation('text', `<= ${TEXT_MAX_CHARS} chars`, String(op.text.length)) }
      }
      if (op.heading !== undefined && op.heading.length > HEADING_MAX_CHARS) {
        return {
          ok: false,
          error: schemaViolation('heading', `<= ${HEADING_MAX_CHARS} chars`, String(op.heading.length)),
        }
      }
      return { ok: true, value: op }
    }

    case 'create_section_heading': {
      if (op.text.length > HEADING_MAX_CHARS) {
        return { ok: false, error: schemaViolation('text', `<= ${HEADING_MAX_CHARS} chars`, String(op.text.length)) }
      }
      return { ok: true, value: op }
    }

    case 'upsert_table': {
      const tableResult = validateTableDescriptor(op.table)
      if (!tableResult.ok) return tableResult
      return { ok: true, value: op }
    }

    case 'upsert_diagram': {
      if (op.source.length > DIAGRAM_MAX_CHARS) {
        return {
          ok: false,
          error: schemaViolation('source', `<= ${DIAGRAM_MAX_CHARS} chars`, String(op.source.length)),
        }
      }
      return { ok: true, value: op }
    }

    case 'append_tasks': {
      if (op.tasks.length > TASKS_MAX_ITEMS) {
        return {
          ok: false,
          error: schemaViolation('tasks', `<= ${TASKS_MAX_ITEMS} items`, String(op.tasks.length)),
        }
      }
      return { ok: true, value: op }
    }
  }
}
