import { Node, mergeAttributes } from '@tiptap/core'

/* ── Image node — schema only ────────────────────────────────────────
 *
 * The NodeView (`ImageNodeView`) stays in
 * `src/features/notes/TiptapEditor.tsx`; this module only declares the
 * node shape.
 */
export const ImageNode = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      width: {
        default: null,
        parseHTML: (el) => (el.getAttribute('data-width') ? Number(el.getAttribute('data-width')) : null),
        renderHTML: (attrs) => (attrs.width ? { 'data-width': attrs.width } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'img[src]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes(HTMLAttributes, { class: 'image-block-img' })]
  },
})
