/**
 * Stand-up brief builder. Pure: every input (notes, focus history, Jira
 * results, the date, the codec) is supplied by the caller, so the same
 * inputs always give the same brief. Used by the bilo_get_standup_brief
 * tool and by the in-app "Stand-up" button.
 */

import type { HtmlCodec } from '../document/codec'
import { listLogEntries, listTasks } from '../document/agentOps'
import type { Note } from '../notes/model'
import type { CompletedFocusSession } from '../focus/focusStore'

export type StandupTicket = {
  readonly key: string
  readonly summary: string
  readonly status: string
  readonly statusCategory: string
  readonly url: string
}

export type StandupBrief = {
  readonly date: string
  readonly previousWorkday: string
  readonly yesterday: {
    readonly logEntries: readonly { noteId: string; noteTitle: string; text: string }[]
    readonly notesTouched: readonly { noteId: string; title: string }[]
    readonly focusSessions: readonly { goal: string; minutes: number; summary?: string; jiraKey?: string }[]
  }
  readonly today: {
    readonly calendarEntries: readonly { noteId: string; title: string; text?: string }[]
    readonly openTasks: readonly { noteId: string; noteTitle: string; text: string }[]
  }
  readonly blockers: readonly string[]
  readonly tickets: readonly StandupTicket[] | null
  readonly ticketsError?: string
  readonly markdown: string
}

const parseKey = (dateKey: string): Date => {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(y, m - 1, d)
}

const keyOf = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export const dayLabel = (dateKey: string): string =>
  parseKey(dateKey).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

/** The most recent working day strictly before `dateKey`. */
export const previousWorkday = (dateKey: string, workdays: readonly number[]): string => {
  const date = parseKey(dateKey)
  for (let i = 1; i <= 7; i++) {
    const candidate = new Date(date.getFullYear(), date.getMonth(), date.getDate() - i)
    if (workdays.length === 0 || workdays.includes(candidate.getDay())) return keyOf(candidate)
  }
  return keyOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1))
}

const dayBounds = (dateKey: string): [number, number] => {
  const start = parseKey(dateKey)
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
  return [start.getTime(), end.getTime()]
}

const BLOCKER_RE = /\b(blocked|blocker|blocking|waiting on|waiting for|stuck)\b/i

const oneLine = (text: string, max = 240): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export type StandupInput = {
  readonly date: string
  readonly notes: readonly Note[]
  readonly workdays: readonly number[]
  readonly focusHistory: readonly CompletedFocusSession[]
  readonly tickets: readonly StandupTicket[] | null
  readonly ticketsError?: string
  /** Notes Bilo maintains (Stand-up notes) that should not count as work. */
  readonly excludeNoteIds: ReadonlySet<string>
  readonly codec: HtmlCodec
}

export const buildStandupBrief = (input: StandupInput): StandupBrief => {
  const { date, codec } = input
  const prev = previousWorkday(date, input.workdays)
  const [prevStart, prevEnd] = dayBounds(prev)
  const notes = input.notes.filter((n) => !input.excludeNoteIds.has(n.id))

  const logEntries: { noteId: string; noteTitle: string; text: string }[] = []
  const todayLogs: { noteId: string; title: string; text?: string }[] = []
  for (const note of notes) {
    for (const entry of listLogEntries(note.body, codec)) {
      // A log entry's first line is its heading when it has one.
      const text = entry.text.includes('\n') ? entry.text.replace('\n', ' — ') : entry.text
      if (entry.date === prev) logEntries.push({ noteId: note.id, noteTitle: note.title, text: oneLine(text, 400) })
      if (entry.date === date) todayLogs.push({ noteId: note.id, title: note.title, text: oneLine(text) })
    }
  }

  const notesTouched = notes
    .filter((n) => n.updatedAt >= prevStart && n.updatedAt < prevEnd)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 12)
    .map((n) => ({ noteId: n.id, title: n.title || 'Untitled' }))

  const focusSessions = input.focusHistory
    .filter((s) => s.startedAt >= prevStart && s.startedAt < prevEnd)
    .map((s) => ({
      goal: s.goal,
      minutes: Math.max(0, Math.round((s.endedAt - s.startedAt) / 60_000)),
      ...(s.summary ? { summary: s.summary } : {}),
      ...(s.jiraKey ? { jiraKey: s.jiraKey } : {}),
    }))

  const calendarEntries: { noteId: string; title: string; text?: string }[] = [
    ...notes.filter((n) => n.linkedDateKey === date).map((n) => ({ noteId: n.id, title: n.title || 'Untitled' })),
    ...todayLogs,
  ]

  const openTasks: { noteId: string; noteTitle: string; text: string }[] = []
  const blockers: string[] = []
  const byRecent = [...notes].sort((a, b) => b.updatedAt - a.updatedAt)
  for (const note of byRecent) {
    for (const task of listTasks(note.body, codec)) {
      if (task.checked) continue
      if (BLOCKER_RE.test(task.text)) blockers.push(`${oneLine(task.text)} (${note.title})`)
      if (openTasks.length < 15) openTasks.push({ noteId: note.id, noteTitle: note.title, text: oneLine(task.text) })
    }
  }
  for (const entry of logEntries) {
    if (BLOCKER_RE.test(entry.text)) blockers.push(`${oneLine(entry.text)} (${entry.noteTitle})`)
  }

  const lines: string[] = []
  lines.push(`## Yesterday — ${dayLabel(prev)}`)
  if (logEntries.length === 0 && notesTouched.length === 0 && focusSessions.length === 0) {
    lines.push('- Nothing logged in Bilo.')
  }
  for (const e of logEntries) lines.push(`- ${e.text} _(${e.noteTitle})_`)
  if (notesTouched.length > 0) lines.push(`- Worked in: ${notesTouched.map((n) => n.title).join(', ')}`)
  if (focusSessions.length > 0) {
    const total = focusSessions.reduce((sum, s) => sum + s.minutes, 0)
    lines.push(`- Focus: ${focusSessions.length} session${focusSessions.length === 1 ? '' : 's'}, ${total} min`)
    for (const s of focusSessions) lines.push(`  - ${s.goal}${s.summary ? ` — ${s.summary}` : ''}`)
  }

  lines.push('', `## Today — ${dayLabel(date)}`)
  if (calendarEntries.length === 0 && openTasks.length === 0) lines.push('- Nothing planned in Bilo yet.')
  for (const c of calendarEntries) lines.push(`- ${c.text ? `${c.text} _(${c.title})_` : c.title}`)
  for (const t of openTasks.slice(0, 8)) lines.push(`- [ ] ${t.text}`)

  if (input.tickets && input.tickets.length > 0) {
    lines.push('', '## Tickets')
    for (const t of input.tickets) lines.push(`- [${t.key}](${t.url}) ${t.summary} — ${t.status}`)
  } else if (input.ticketsError) {
    lines.push('', '## Tickets', `- Could not load Jira: ${input.ticketsError}`)
  }

  lines.push('', '## Blockers')
  if (blockers.length === 0) lines.push('- None recorded.')
  for (const b of blockers.slice(0, 8)) lines.push(`- ${b}`)

  return {
    date,
    previousWorkday: prev,
    yesterday: { logEntries, notesTouched, focusSessions },
    today: { calendarEntries, openTasks },
    blockers: blockers.slice(0, 8),
    tickets: input.tickets,
    ...(input.ticketsError ? { ticketsError: input.ticketsError } : {}),
    markdown: lines.join('\n'),
  }
}
