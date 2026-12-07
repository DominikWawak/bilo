import { Node, mergeAttributes } from '@tiptap/core'

/* ── Diagram node (Mermaid) — schema only ────────────────────────────
 *
 * The NodeView (`DiagramNodeView`) stays in
 * `src/features/notes/TiptapEditor.tsx`; this module only declares the
 * node shape.
 */
export const DiagramNode = Node.create({
  name: 'diagram',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      code: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-diagram-code') ?? '',
        renderHTML: (attrs) => ({ 'data-diagram-code': attrs.code }),
      },
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-diagram-title') ?? '',
        renderHTML: (attrs) => (attrs.title ? { 'data-diagram-title': attrs.title } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-diagram-block]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-diagram-block': 'true', class: 'diagram-block' })]
  },
})
