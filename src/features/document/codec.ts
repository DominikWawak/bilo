import type { JSONContent } from '@tiptap/core'
import { generateHTML as generateHTMLBrowser, generateJSON as generateJSONBrowser } from '@tiptap/html'
import { generateHTML as generateHTMLServer, generateJSON as generateJSONServer } from '@tiptap/html/server'

import { documentExtensions } from './schema'

/**
 * The pure document shape the Document_API operates over. A minimal,
 * structural view of a Tiptap/ProseMirror JSON document — just enough for
 * callers that only need to know it is a `doc` node.
 */
export type TiptapDoc = { readonly type: 'doc'; readonly content?: readonly unknown[] }

/**
 * The only environment dependency the Document_API takes (design AD-4).
 * Parsing and serialising HTML requires a DOM; injecting it as a codec lets
 * the Document_API itself stay pure with respect to its environment, reading
 * no ambient global.
 */
export type HtmlCodec = {
  readonly parse: (html: string) => TiptapDoc
  readonly serialize: (doc: TiptapDoc) => string
}

/**
 * Browser codec, used by the webview at runtime, where a real `window` is
 * always present. Built from `@tiptap/html`'s `.` entry point — note that
 * `@tiptap/html`'s own package `exports` map resolves that entry point to
 * its happy-dom-backed server build under Node's `"node"` condition, so
 * under tooling that runs in Node (e.g. this project's Vite/vitest) this
 * import can transparently become the same implementation as `serverCodec`.
 * That upstream resolution detail is harmless here precisely because both
 * codecs are built from the same `documentExtensions` array below.
 *
 * Constructed from the same `documentExtensions` array as `serverCodec`, so
 * the two cannot disagree about the schema (design AD-4, Property 3).
 */
export const browserCodec: HtmlCodec = {
  parse: (html) => generateJSONBrowser(html, documentExtensions) as TiptapDoc,
  serialize: (doc) => generateHTMLBrowser(doc as JSONContent, documentExtensions),
}

/**
 * Server codec, built from `@tiptap/html/server`. Runs in Node without a
 * DOM — it opens its own `happy-dom` window internally per call — which is
 * what lets the Document_API's property tests run under vitest's
 * `environment: 'node'`.
 *
 * Constructed from the same `documentExtensions` array as `browserCodec`, so
 * the two cannot disagree about the schema (design AD-4, Property 3).
 */
export const serverCodec: HtmlCodec = {
  parse: (html) => generateJSONServer(html, documentExtensions) as TiptapDoc,
  serialize: (doc) => generateHTMLServer(doc as JSONContent, documentExtensions),
}
