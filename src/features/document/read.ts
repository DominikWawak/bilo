/**
 * `readTable`, `readDiagram`, `readText` — the exact inverses of the
 * `upsert_table` / `upsert_diagram` node builders in `operations.ts`, plus a
 * full plain-text extraction over the parsed document.
 *
 * These functions accept an injected {@link HtmlCodec} explicitly, the same
 * way `applyOperation` does — `read.ts` has no closed-over codec of its own.
 * `createDocumentApi(codec)` (task 11.4) closes over the codec and exposes
 * these as the codec-bound `DocumentApi.readTable` / `readDiagram` /
 * `readText` the design's `DocumentApi` type declares.
 *
 * This module is strictly pure: it reads no clock, consumes no randomness,
 * reads no persisted storage, and makes no network request.
 *
 * Requirements: 2.4, 2.5
 */

import type { HtmlCodec, TiptapDoc } from './codec'
import { type BlockId, type Result, type TableDescriptor, unparseableBody, validateBlockId, validateBodySize } from './errors'

/* ── Minimal structural JSON node shape ──────────────────────────────
 *
 * Mirrors `operations.ts`'s local `JsonNode` / `JsonDoc` types exactly, so
 * the scan logic here reads the same shape `applyOperation` writes.
 */
type JsonNode = {
  readonly type: string
  readonly attrs?: Record<string, unknown>
  readonly content?: readonly JsonNode[]
  readonly text?: string
  readonly marks?: readonly unknown[]
}

type JsonDoc = { readonly type: 'doc'; readonly content: readonly JsonNode[] }

/* ── Parse guard ──────────────────────────────────────────────────────
 *
 * Identical in shape to `operations.ts`'s `parseBody`: `codec.parse` is
 * documented as throwing nothing, but the underlying `@tiptap/html` /
 * `@tiptap/html/server` implementations are not under this module's
 * control, so parsing is still wrapped defensively. No character offset is
 * available from a parse failure here either, so `charPosition` is always
 * reported as `0` — same documented limitation as `operations.ts`.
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

/**
 * Scans the TOP-LEVEL content for the first node whose `blockId` attribute
 * equals `targetId` — the same addressing `operations.ts`'s
 * `findTopLevelIndexByBlockId` uses, so a read targets exactly the node an
 * upsert would have targeted.
 */
const findTopLevelNodeByBlockId = (content: readonly JsonNode[], targetId: BlockId): JsonNode | undefined =>
  content.find((node) => node.attrs?.blockId === targetId)

/**
 * Extracts a cell's text content — the exact inverse of `tableCellNode`,
 * which wraps cell text in a single paragraph (`content: [paragraphNode(text)]`).
 * A cell built from empty text has no `content` array on its paragraph
 * (`paragraphNode` omits `content` when `text.length === 0`), so an absent
 * paragraph content array reads back as `''`.
 */
const readTableCellText = (cell: JsonNode): string => {
  const paragraph = cell.content?.[0]
  if (!paragraph || !paragraph.content) return ''
  // A paragraph's content is a list of inline nodes; `paragraphNode` only
  // ever constructs a single `text` node, but reading joins any inline
  // text content defensively rather than assuming exactly one child.
  return paragraph.content.map((inline) => inline.text ?? '').join('')
}

/* ── readTable ────────────────────────────────────────────────────────
 *
 * Exact inverse of `tableNode` / `tableCellNode` (operations.ts): rebuilds
 * the `TableDescriptor` a `table` node carrying `blockId === targetId` was
 * built from. `columns` is read back as the cell count of the first row
 * (matching how `tableNode` gives every row exactly `descriptor.columns`
 * cells), and `headerRow` is read back as whether the first row's cells are
 * `tableHeader` (matching `tableNode`'s `isHeaderRow = descriptor.headerRow
 * && rowIndex === 0`).
 */
export const readTable = (body: string, targetId: BlockId, codec: HtmlCodec): Result<TableDescriptor | null> => {
  const targetResult = validateBlockId(targetId, 'targetId')
  if (!targetResult.ok) return targetResult

  const sizeResult = validateBodySize(body)
  if (!sizeResult.ok) return sizeResult

  const parseResult = parseBody(body, codec)
  if (!parseResult.ok) return parseResult
  const doc = parseResult.value

  const node = findTopLevelNodeByBlockId(doc.content, targetId)
  if (!node || node.type !== 'table') return { ok: true, value: null }

  const rowNodes = node.content ?? []
  const firstRowCells = rowNodes[0]?.content ?? []
  const columns = firstRowCells.length
  const headerRow = firstRowCells.length > 0 && firstRowCells.every((cell) => cell.type === 'tableHeader')

  const rows = rowNodes.map((rowNode) => (rowNode.content ?? []).map((cell) => readTableCellText(cell)))

  return { ok: true, value: { headerRow, columns, rows } }
}

/* ── readDiagram ──────────────────────────────────────────────────────
 *
 * Exact inverse of `diagramNode` (operations.ts): `source` reads back the
 * `code` attribute, and `title` reads back the `title` attribute, with the
 * empty-string default `diagramNode` always writes (`title: title ?? ''`)
 * mapped back to `undefined` so a diagram upserted with no title round-trips
 * to `{ title: undefined }` rather than `{ title: '' }`.
 */
export const readDiagram = (
  body: string,
  targetId: BlockId,
  codec: HtmlCodec,
): Result<{ source: string; title?: string } | null> => {
  const targetResult = validateBlockId(targetId, 'targetId')
  if (!targetResult.ok) return targetResult

  const sizeResult = validateBodySize(body)
  if (!sizeResult.ok) return sizeResult

  const parseResult = parseBody(body, codec)
  if (!parseResult.ok) return parseResult
  const doc = parseResult.value

  const node = findTopLevelNodeByBlockId(doc.content, targetId)
  if (!node || node.type !== 'diagram') return { ok: true, value: null }

  const source = typeof node.attrs?.code === 'string' ? node.attrs.code : ''
  const title = typeof node.attrs?.title === 'string' && node.attrs.title.length > 0 ? node.attrs.title : undefined

  return { ok: true, value: { source, title } }
}

/* ── readText ─────────────────────────────────────────────────────────
 *
 * Full plain-text content of the body, in document order. Walks the parsed
 * JSON doc directly (not the DOM, not a regex over raw HTML) so this works
 * identically under `serverCodec` and `browserCodec` — the injected codec's
 * `parse` output is the only environment dependency, matching every other
 * function in this module. `editorUtils.ts`'s `htmlToText` strips tags out
 * of raw HTML with a regex; that approach is not reused here on purpose,
 * since it can't distinguish node boundaries (e.g. it won't insert any
 * separator between two adjacent block nodes) and it only operates on a
 * DOM-free string, not the structural JSON this module already parses to.
 */
const collectText = (node: JsonNode, out: string[]): void => {
  if (node.type === 'text') {
    out.push(node.text ?? '')
    return
  }
  for (const child of node.content ?? []) {
    collectText(child, out)
  }
}

export const readText = (body: string, codec: HtmlCodec): Result<string> => {
  const sizeResult = validateBodySize(body)
  if (!sizeResult.ok) return sizeResult

  const parseResult = parseBody(body, codec)
  if (!parseResult.ok) return parseResult
  const doc = parseResult.value

  const out: string[] = []
  for (const node of doc.content) {
    collectText(node, out)
  }

  return { ok: true, value: out.join('') }
}
