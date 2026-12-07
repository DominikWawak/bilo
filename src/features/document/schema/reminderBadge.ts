import { Mark } from '@tiptap/core'

/* ── Reminder badge mark (schema only) ───────────────────────────────
 *
 * Extracted from `ReminderMark` in `src/features/notes/TiptapEditor.tsx`.
 * No NodeView/MarkView wiring here — marks don't carry one in this editor,
 * but the extraction keeps the schema module the single owner of shape.
 */
export const ReminderMark = Mark.create({
  name: 'reminderBadge',

  addAttributes() {
    return { 'data-date': { default: '' } }
  },

  parseHTML() {
    return [{ tag: 'span[data-reminder]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', { ...HTMLAttributes, 'data-reminder': 'true', class: 'reminder-badge' }, 0]
  },
})
