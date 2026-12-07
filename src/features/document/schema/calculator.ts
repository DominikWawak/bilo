import { Node, mergeAttributes } from '@tiptap/core'

/* ── Calculator node — schema only ───────────────────────────────────
 *
 * The NodeView (`CalcNodeView`) stays in
 * `src/features/notes/TiptapEditor.tsx`; this module only declares the
 * node shape. The calculator carries no attributes — it is stateless
 * between sessions — so there is nothing beyond name/group/parse/render.
 */
export const CalcNode = Node.create({
  name: 'calculator',
  group: 'block',
  atom: true,
  draggable: true,

  parseHTML() {
    return [{ tag: 'div[data-calc-block]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-calc-block': 'true' })]
  },
})
