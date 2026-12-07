import { Node, mergeAttributes } from '@tiptap/core'

/* ── PDF attachment node — schema only ───────────────────────────────
 *
 * The NodeView (`PdfNodeView`) stays in
 * `src/features/notes/TiptapEditor.tsx`; this module only declares the
 * node shape. Not part of the requirement's 16-type list, but kept in
 * the shared schema anyway (design Deviation D-1): dropping it on parse
 * would destroy attachments already present in a note's body.
 */
export const PdfNode = Node.create({
  name: 'pdfAttachment',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      filename: { default: '' },
      dataUrl: { default: '' },
      size: { default: 0 },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-pdf-block]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-pdf-block': 'true', class: 'pdf-block-static' })]
  },
})
