/**
 * Focus sessions: one active session at a time, plus a bounded history.
 * Started and ended either by the user (the focus bar) or by an agent
 * (bilo_start_focus / bilo_end_focus). Thoughts parked during a session
 * (bilo_capture_thought, or the bar's "park a thought" field) are kept on
 * the session so the summary shows what was deferred.
 */

import { createPersistedStore } from '../agent/persistedStore'

export type FocusSession = {
  readonly id: string
  readonly goal: string
  readonly startedAt: number
  readonly plannedMinutes: number
  readonly noteId?: string
  readonly jiraKey?: string
  readonly startedBy: string
  readonly thoughts: readonly string[]
}

export type CompletedFocusSession = FocusSession & {
  readonly endedAt: number
  readonly summary?: string
}

export type FocusState = {
  readonly active: FocusSession | null
  readonly history: readonly CompletedFocusSession[]
}

const HISTORY_MAX = 300

const parseFocus = (raw: unknown): FocusState => {
  if (!raw || typeof raw !== 'object') return { active: null, history: [] }
  const r = raw as Partial<FocusState>
  const active = r.active && typeof r.active.goal === 'string' ? { ...r.active, thoughts: r.active.thoughts ?? [] } : null
  return { active, history: Array.isArray(r.history) ? r.history : [] }
}

export const focusStore = createPersistedStore<FocusState>('bilo-focus', parseFocus)

export const startFocus = (session: Omit<FocusSession, 'thoughts'>): { started: FocusSession; ended: CompletedFocusSession | null } => {
  const ended = endFocus(undefined, session.startedAt)
  const started: FocusSession = { ...session, thoughts: [] }
  focusStore.update((s) => ({ ...s, active: started }))
  return { started, ended }
}

export const endFocus = (summary: string | undefined, now: number): CompletedFocusSession | null => {
  const { active } = focusStore.get()
  if (!active) return null
  const completed: CompletedFocusSession = { ...active, endedAt: now, ...(summary ? { summary } : {}) }
  focusStore.update((s) => ({
    active: null,
    history: [...s.history, completed].slice(-HISTORY_MAX),
  }))
  return completed
}

export const parkThought = (text: string) => {
  focusStore.update((s) => (s.active ? { ...s, active: { ...s.active, thoughts: [...s.active.thoughts, text].slice(-100) } } : s))
}

export const minutesRemaining = (session: FocusSession, now: number): number =>
  Math.max(0, Math.round(session.plannedMinutes - (now - session.startedAt) / 60_000))

export const minutesElapsed = (session: { startedAt: number }, end: number): number =>
  Math.max(0, Math.round((end - session.startedAt) / 60_000))
