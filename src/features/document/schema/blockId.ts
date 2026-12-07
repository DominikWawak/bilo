import { Extension } from '@tiptap/core'

/* ── blockId / opId global attributes ────────────────────────────────
 *
 * Adds two addressing attributes to the node types the Document_API
 * targets (design "Target addressing", Requirements 2.7, 2.13):
 *
 * - `blockId` (`data-bilo-id`) — the caller-supplied identifier
 *   `upsert_table` / `upsert_diagram` address a node by.
 * - `opId` (`data-bilo-op`) — stamped on every node an Agent_Write
 *   creates or replaces, and later used as the reversal anchor
 *   (`revert` removes every node carrying a matching `data-bilo-op`).
 *
 * Both default to `null` and are omitted from rendered HTML when unset,
 * so documents that never go through the Document_API are unaffected.
 *
 * `taskList` is stamped as a container (matching how `table` is stamped
 * rather than each `tableRow`), so an `append_tasks` write has a node
 * carrying `data-bilo-op` for `revert` to anchor on — without it, undoing
 * an agent-appended task list would have no attribute to find it by.
 */
export const BlockId = Extension.create({
  name: 'blockId',

  addGlobalAttributes() {
    return [
      {
        types: ['logBlock', 'table', 'diagram', 'doodle', 'heading', 'paragraph', 'taskList'],
        attributes: {
          blockId: {
            default: null,
            parseHTML: (el) => el.getAttribute('data-bilo-id'),
            renderHTML: (attrs) => (attrs.blockId ? { 'data-bilo-id': attrs.blockId } : {}),
          },
          opId: {
            default: null,
            parseHTML: (el) => el.getAttribute('data-bilo-op'),
            renderHTML: (attrs) => (attrs.opId ? { 'data-bilo-op': attrs.opId } : {}),
          },
        },
      },
    ]
  },
})
