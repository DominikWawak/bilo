import type { JSONContent } from '@tiptap/core'
import { generateHTML, generateJSON } from '@tiptap/html'

import type { HtmlCodec, TiptapDoc } from './codec'
import { documentExtensions } from './schema'

/**
 * The webview's codec. Same as `browserCodec` in `codec.ts`, but imported
 * from its own module so the app bundle never pulls in
 * `@tiptap/html/server` (and its happy-dom dependency), which `codec.ts`
 * also imports for the Node test environment.
 */
export const webviewCodec: HtmlCodec = {
  parse: (html) => generateJSON(html, documentExtensions) as TiptapDoc,
  serialize: (doc) => generateHTML(doc as JSONContent, documentExtensions),
}
