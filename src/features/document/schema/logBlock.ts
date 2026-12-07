import { Node, mergeAttributes } from '@tiptap/core'

/* ── Log Block node (schema only) ───────────────────────────────────
 *
 * Node views stay in the editor (`src/features/notes/TiptapEditor.tsx`);
 * this module only declares the shape of the node so it can be shared by
 * the editor and the pure Document_API codecs.
 *
 * `date` defaults to `null`, not a clock read. The Document_API must be
 * pure (Requirements 2.1, 2.8), so every writer — the `/log` slash command
 * from the editor's own clock, the MCP tool from the app process's local
 * date — supplies the date explicitly.
 */
export const LogBlock = Node.create({
  name: 'logBlock',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      date: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-log-date'),
        renderHTML: (attrs) => (attrs.date ? { 'data-log-date': attrs.date } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-log-block]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-log-block': 'true', class: 'log-block' }), 0]
  },
})
