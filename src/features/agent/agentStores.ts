/**
 * Persisted state for the agent channel: settings, the Activity_Log,
 * per-note revision numbers, and the ids of the notes Bilo maintains on the
 * user's behalf (Inbox, Focus log, Stand-up notes).
 *
 * None of these keys hold credentials. Jira credentials stay in
 * `bilo-ai-runtime-settings` and are read only by the relay handler at the
 * moment it makes a Jira call; they never appear in a tool result or in the
 * Activity_Log (Requirement 4.4).
 */

import { createPersistedStore } from './persistedStore'

/* ── Agent settings ───────────────────────────────────────────────── */

export type JiraAccess = 'off' | 'read' | 'write'

export type SkillInstallation = {
  readonly convention: string
  readonly path: string
  readonly installedAt: number
  /** FNV-1a hex of the installed text, to spot out-of-date installs. */
  readonly fingerprint: string
}

export type AgentSettings = {
  /** Requirement 4.6: off until the user turns it on. */
  readonly mcpEnabled: boolean
  readonly jiraAccess: JiraAccess
  /** null = use the generated default. */
  readonly skillText: string | null
  readonly installations: readonly SkillInstallation[]
  /** Restrict agent access to these sections; empty = all notes. */
  readonly scopedSectionIds: readonly string[]
  /** JS weekday numbers (0 = Sunday) the user works on. */
  readonly workdays: readonly number[]
  /** JQL for "my tickets" in stand-ups and bilo_jira_search mine:true. */
  readonly myTicketsJql: string
  /** Create today's stand-up note automatically on the first open of a workday. */
  readonly autoStandup: boolean
}

export const DEFAULT_MY_TICKETS_JQL = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC'

export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  mcpEnabled: false,
  jiraAccess: 'off',
  skillText: null,
  installations: [],
  scopedSectionIds: [],
  workdays: [1, 2, 3, 4, 5],
  myTicketsJql: DEFAULT_MY_TICKETS_JQL,
  autoStandup: false,
}

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

const parseAgentSettings = (raw: unknown): AgentSettings => {
  if (!raw || typeof raw !== 'object') return DEFAULT_AGENT_SETTINGS
  const r = raw as Record<string, unknown>
  const workdays = Array.isArray(r.workdays)
    ? r.workdays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6)
    : DEFAULT_AGENT_SETTINGS.workdays
  return {
    mcpEnabled: r.mcpEnabled === true,
    jiraAccess: r.jiraAccess === 'read' || r.jiraAccess === 'write' ? r.jiraAccess : 'off',
    skillText: typeof r.skillText === 'string' ? r.skillText : null,
    installations: Array.isArray(r.installations)
      ? (r.installations as SkillInstallation[]).filter((i) => i && typeof i.path === 'string' && typeof i.convention === 'string')
      : [],
    scopedSectionIds: isStringArray(r.scopedSectionIds) ? r.scopedSectionIds : [],
    workdays: workdays.length > 0 ? workdays : DEFAULT_AGENT_SETTINGS.workdays,
    myTicketsJql: typeof r.myTicketsJql === 'string' && r.myTicketsJql.trim() ? r.myTicketsJql : DEFAULT_MY_TICKETS_JQL,
    autoStandup: r.autoStandup === true,
  }
}

export const agentSettingsStore = createPersistedStore('bilo-agent-settings', parseAgentSettings)

export const updateAgentSettings = (patch: Partial<AgentSettings>) =>
  agentSettingsStore.update((current) => ({ ...current, ...patch }))

/* ── Activity_Log ─────────────────────────────────────────────────── */

export type ActivityEntry = {
  readonly id: string
  readonly at: number
  readonly tool: string
  readonly client: string
  readonly outcome: 'success' | 'failure'
  readonly reason?: string
  readonly noteId?: string
  readonly noteTitle?: string
  readonly idempotencyKey?: string
  readonly revisionBefore?: number
  readonly revisionAfter?: number
  /** Recorded result, kept only for keyed writes so a retry can be replayed. */
  readonly replay?: unknown
  /** One-line human summary for the activity list. */
  readonly summary?: string
}

const ACTIVITY_MAX = 5000

export const activityStore = createPersistedStore<readonly ActivityEntry[]>('bilo-activity-log', (raw) =>
  Array.isArray(raw) ? (raw as ActivityEntry[]).filter((e) => e && typeof e.id === 'string') : [],
)

export const appendActivity = (entry: ActivityEntry) =>
  activityStore.update((current) => {
    const next = [...current, entry]
    return next.length > ACTIVITY_MAX ? next.slice(next.length - ACTIVITY_MAX) : next
  })

/** Requirement 3.8: a keyed retry within the recent log returns the recorded result. */
export const findReplay = (tool: string, idempotencyKey: string): ActivityEntry | undefined => {
  const entries = activityStore.get()
  const start = Math.max(0, entries.length - 10_000)
  for (let i = entries.length - 1; i >= start; i--) {
    const e = entries[i]
    if (e.tool === tool && e.idempotencyKey === idempotencyKey && e.outcome === 'success') return e
  }
  return undefined
}

/* ── Revision_Identifiers ─────────────────────────────────────────── */

export const revisionStore = createPersistedStore<Readonly<Record<string, number>>>('bilo-note-revisions', (raw) =>
  raw && typeof raw === 'object' ? (raw as Record<string, number>) : {},
)

/** A note never written by an agent reads as revision 1. */
export const getRevision = (noteId: string): number => revisionStore.get()[noteId] ?? 1

export const bumpRevision = (noteId: string): number => {
  const next = getRevision(noteId) + 1
  revisionStore.update((current) => ({ ...current, [noteId]: next }))
  return next
}

/* ── Notes Bilo maintains for the user ────────────────────────────── */

export type SpecialNotes = {
  readonly inbox?: string
  readonly focusLog?: string
  readonly standupSection?: string
  readonly standups?: Readonly<Record<string, string>>
}

export const specialNotesStore = createPersistedStore<SpecialNotes>('bilo-special-notes', (raw) =>
  raw && typeof raw === 'object' ? (raw as SpecialNotes) : {},
)

/** Short, stable fingerprint for skill installs (not a security hash). */
export const fingerprint = (text: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/* ── Provenance: which notes an agent created ─────────────────────── */

/** noteId → Activity_Log entry id of the call that created it (Requirement 8.7, 4.13). */
export const agentAuthoredStore = createPersistedStore<Readonly<Record<string, string>>>('bilo-agent-authored', (raw) =>
  raw && typeof raw === 'object' ? (raw as Record<string, string>) : {},
)
