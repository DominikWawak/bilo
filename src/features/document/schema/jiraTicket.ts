import { Node, mergeAttributes } from '@tiptap/core'

/* ── Jira inline node (schema only) ──────────────────────────────────
 *
 * The NodeView (`JiraTicketNodeView`) stays in
 * `src/features/notes/TiptapEditor.tsx`; this module only declares the
 * node shape.
 */
export const JiraTicketNode = Node.create({
  name: 'jiraTicket',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      ticketKey: { default: '' },
      summary: { default: '' },
      status: { default: '' },
      statusCategory: { default: 'todo' },
      url: { default: '' },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-jira-ticket]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-jira-ticket': 'true', class: 'jira-inline-chip' })]
  },
})
