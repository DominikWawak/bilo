import { Node, mergeAttributes } from '@tiptap/core'

/* ── Doodle (freehand sketch) node — schema only ─────────────────────
 *
 * The NodeView (`DoodleNodeView`) stays in
 * `src/features/notes/TiptapEditor.tsx`; this module only declares the
 * node shape.
 */
export const DoodleNode = Node.create({
  name: 'doodle',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      dataUrl: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-doodle-url') ?? '',
        renderHTML: (attrs) => (attrs.dataUrl ? { 'data-doodle-url': attrs.dataUrl } : {}),
      },
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-doodle-title') ?? '',
        renderHTML: (attrs) => (attrs.title ? { 'data-doodle-title': attrs.title } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-doodle-block]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-doodle-block': 'true', class: 'doodle-block' })]
  },
})
