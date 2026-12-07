/**
 * `createDocumentApi(codec)` — the public entry point to the Document_API
 * (design.md, Components and Interfaces § 2 "Document_API"). Closes over a
 * single {@link HtmlCodec} and returns the `DocumentApi` surface: every
 * returned function already has its codec bound, so callers never pass one
 * themselves.
 *
 * This module itself is strictly pure: it holds no state beyond the closed-
 * over `codec`, reads no clock, consumes no randomness, reads no persisted
 * storage, and makes no network request.
 *
 * Requirements: 2.14, 5.8
 */

import { applyBatch, applyOperation, revert } from './operations'
import { readDiagram, readTable, readText } from './read'
import type { HtmlCodec } from './codec'
import type { ApplyContext, ApplyOutcome, BlockId, DocumentOperation, Result, TableDescriptor } from './errors'

export type { HtmlCodec, TiptapDoc } from './codec'
export type {
  ApplyContext,
  ApplyEffect,
  ApplyOutcome,
  BlockId,
  DocumentError,
  DocumentOperation,
  IsoDate,
  Result,
  TableDescriptor,
} from './errors'

/**
 * The Document_API surface (design.md `DocumentApi`). Every field is a
 * closure over the `codec` passed to {@link createDocumentApi} — the
 * returned functions match design.md's `DocumentApi` signatures exactly;
 * `codec` is never a parameter of any returned function.
 */
export type DocumentApi = {
  readonly apply: (body: string, op: DocumentOperation, ctx: ApplyContext) => Result<ApplyOutcome>
  readonly applyBatch: (body: string, ops: readonly DocumentOperation[], ctx: ApplyContext) => Result<ApplyOutcome>
  readonly readTable: (body: string, targetId: BlockId) => Result<TableDescriptor | null>
  readonly readDiagram: (body: string, targetId: BlockId) => Result<{ source: string; title?: string } | null>
  readonly readText: (body: string) => Result<string>
  /**
   * Removes every node carrying `data-bilo-op === opId` and restores
   * `replaced` entries in place. Position-independent: the anchor is an
   * attribute, not an offset (design AD-8).
   */
  readonly revert: (
    body: string,
    opId: string,
    replaced?: readonly { readonly blockId: BlockId; readonly priorHtml: string }[],
  ) => Result<string>
}

/** Builds a {@link DocumentApi} bound to `codec`. */
export const createDocumentApi = (codec: HtmlCodec): DocumentApi => ({
  apply: (body, op, ctx) => applyOperation(body, op, ctx, codec),
  applyBatch: (body, ops, ctx) => applyBatch(body, ops, ctx, codec),
  readTable: (body, targetId) => readTable(body, targetId, codec),
  readDiagram: (body, targetId) => readDiagram(body, targetId, codec),
  readText: (body) => readText(body, codec),
  revert: (body, opId, replaced) => revert(body, opId, replaced, codec),
})
