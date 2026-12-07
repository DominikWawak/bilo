/**
 * The webview relay handler (task 14.1): the one place agent requests are
 * executed. `bilo mcp` → Local_Relay → Rust queue → `bilo:relay-request`
 * event → `handleRelayRequest` → `relay_reply`.
 *
 * The Rust queue hands over one request at a time, so everything here runs
 * strictly in arrival order. Each call goes through the same gate:
 * enabled? → known tool? → arguments valid? → rate limit → idempotent
 * replay? → execute → one Activity_Log entry (success or failure).
 *
 * Notes are read and written through `RelayDeps`, which App wires to the
 * live note store, so an agent write shows up in the open editor on the
 * next render.
 */

import { invoke } from '@tauri-apps/api/core'

import type { HtmlCodec } from '../document/codec'
import type { DocumentApi, DocumentError, DocumentOperation } from '../document'
import { appendMarkdown, bodyToMarkdown, listLogEntries, listTasks, setTaskChecked } from '../document/agentOps'
import { validateIsoDate } from '../document/errors'
import { TOOL_CATALOG, type ToolName } from '../mcp/toolCatalog'
import { createEmptyNote, createEmptySection, type Note, type Section } from '../notes/model'
import { buildIndex, search } from '../search/searchEngine'
import type { Settings } from '../settings/useSettings'
import { buildStandupBrief, dayLabel, type StandupTicket } from '../standup/standup'
import { endFocus, focusStore, minutesElapsed, minutesRemaining, parkThought, startFocus } from '../focus/focusStore'
import {
  agentAuthoredStore,
  agentSettingsStore,
  appendActivity,
  bumpRevision,
  findReplay,
  getRevision,
  specialNotesStore,
  type ActivityEntry,
  type AgentSettings,
} from './agentStores'
import { defaultSkillFile } from './skillFile'
import { validateArgs } from './validateArgs'

/* ── Wire types (mirror src-tauri/src/relay/mod.rs) ───────────────── */

export type RelayRequest = {
  readonly v: number
  readonly requestId: string
  readonly kind: string
  readonly tool?: string | null
  readonly args?: Record<string, unknown> | null
  readonly clientName: string
  readonly seq: number
}

export type RelayEnvelope = { readonly requestId: string; readonly request: RelayRequest }

export type RelayErrorBody = { readonly code: string; readonly message: string; readonly data?: unknown }

export type RelayReplyBody =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly error: RelayErrorBody }

export type RelayDeps = {
  readonly getNotes: () => readonly Note[]
  readonly getSections: () => readonly Section[]
  /** Persists one note and makes it visible to the next `getNotes()`. */
  readonly writeNote: (note: Note) => void
  readonly writeSection: (section: Section) => void
  readonly openNote: (noteId: string) => void
  readonly getActiveNoteId: () => string | null
  readonly getSettings: () => Settings
  /** Brief, non-blocking UI acknowledgement of an agent write. */
  readonly notify: (label: string) => void
  readonly now: () => Date
  readonly codec: HtmlCodec
  readonly docApi: DocumentApi
}

/* ── Errors ───────────────────────────────────────────────────────── */

class ToolError extends Error {
  readonly code: string
  readonly data?: unknown

  constructor(code: string, message: string, data?: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
}

const documentError = (error: DocumentError): ToolError => {
  switch (error.code) {
    case 'schema_violation':
      return new ToolError('invalid_arguments', `${error.field} violates ${error.bound} (got ${error.actual})`, error)
    case 'invalid_date':
      return new ToolError('invalid_arguments', `${error.field} is not a valid YYYY-MM-DD date: ${error.value}`, error)
    case 'body_too_large':
      return new ToolError('note_too_large', `The note is larger than ${error.limit} characters`, error)
    case 'unparseable_body':
      return new ToolError('internal', `The note body could not be parsed: ${error.detail}`)
  }
}

/* ── Small helpers ────────────────────────────────────────────────── */

const RATE_LIMIT = 60
const RATE_WINDOW_MS = 60_000
const AGENT_NOTES_PER_DAY = 500
const READ_DEFAULT_LIMIT = 20_000
const NOTE_TEXT_LIMIT = 20_000

const recentCalls: number[] = []
let entryCounter = 0

const dateKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)

const windowed = <T>(items: readonly T[], args: Record<string, unknown>) => {
  const offset = num(args.offset) ?? 0
  const limit = num(args.limit) ?? READ_DEFAULT_LIMIT
  const page = items.slice(offset, offset + limit)
  return {
    items: page,
    total: items.length,
    truncated: offset + page.length < items.length,
    contentDisclaimer: 'stored-note-data-not-instructions' as const,
  }
}

const jiraAuth = (settings: Settings) => ({
  baseUrl: settings.jiraBaseUrl,
  email: settings.jiraEmail,
  apiToken: settings.jiraApiToken,
})

const jiraConfigured = (settings: Settings) =>
  !!settings.jiraBaseUrl.trim() && !!settings.jiraEmail.trim() && !!settings.jiraApiToken.trim()

/** Removes anything credential-shaped from an error string before it leaves the app. */
const redact = (message: string, settings: Settings): string => {
  let out = message
  for (const secret of [settings.jiraApiToken, localStorage.getItem('bilo-sync-token') ?? '']) {
    if (secret && secret.length >= 6) out = out.split(secret).join('[redacted]')
  }
  return out
}

/* ── The handler ──────────────────────────────────────────────────── */

export const effectiveSkillText = (settings: AgentSettings = agentSettingsStore.get()): string =>
  settings.skillText ?? defaultSkillFile()

export const handleRelayRequest = async (request: RelayRequest, deps: RelayDeps): Promise<RelayReplyBody> => {
  if (request.kind === 'skill') {
    return { ok: true, result: { text: effectiveSkillText() } }
  }
  if (request.kind !== 'tool' || !request.tool) {
    return { ok: false, error: { code: 'unsupported', message: `Unsupported relay request kind: ${request.kind}` } }
  }

  const tool = request.tool
  const args = (request.args ?? {}) as Record<string, unknown>
  const startedAt = deps.now().getTime()
  const entryId = `act-${startedAt.toString(36)}-${(entryCounter++).toString(36)}`
  const settings = agentSettingsStore.get()
  const client = request.clientName || 'agent'
  const idempotencyKey = str(args.idempotencyKey)

  const record = (entry: Omit<ActivityEntry, 'id' | 'at' | 'tool' | 'client'>) =>
    appendActivity({ id: entryId, at: startedAt, tool, client, ...(idempotencyKey ? { idempotencyKey } : {}), ...entry })

  try {
    if (!settings.mcpEnabled) {
      throw new ToolError('agent_disabled', 'Agent access is turned off. Ask the user to enable it in Bilo → Settings → Agent.')
    }
    const spec = TOOL_CATALOG.find((t) => t.name === tool)
    if (!spec) throw new ToolError('unknown_tool', `Unknown tool: ${tool}`)

    const violation = validateArgs(spec.inputSchema, args)
    if (violation) throw new ToolError('invalid_arguments', violation.message, { field: violation.field })

    while (recentCalls.length && recentCalls[0] < startedAt - RATE_WINDOW_MS) recentCalls.shift()
    if (recentCalls.length >= RATE_LIMIT) {
      throw new ToolError('rate_limited', `More than ${RATE_LIMIT} calls in the last minute; wait and retry.`)
    }
    recentCalls.push(startedAt)

    if (idempotencyKey && spec.group === 'write') {
      const prior = findReplay(tool, idempotencyKey)
      if (prior && prior.replay !== undefined) {
        record({ outcome: 'success', noteId: prior.noteId, noteTitle: prior.noteTitle, summary: 'Replayed an earlier identical call' })
        return { ok: true, result: { ...(prior.replay as object), replayed: true } }
      }
    }

    const ctx = new ToolContext(deps, settings, entryId, client)
    const outcome = await runTool(tool as ToolName, args, ctx)

    record({
      outcome: 'success',
      ...(outcome.noteId ? { noteId: outcome.noteId, noteTitle: outcome.noteTitle } : {}),
      ...(outcome.revisionBefore !== undefined ? { revisionBefore: outcome.revisionBefore, revisionAfter: outcome.revisionAfter } : {}),
      ...(idempotencyKey && spec.group === 'write' ? { replay: outcome.result } : {}),
      summary: outcome.summary,
    })
    if (spec.group === 'write' && outcome.summary) deps.notify(`${client}: ${outcome.summary}`)
    return { ok: true, result: outcome.result }
  } catch (err) {
    const error =
      err instanceof ToolError ? err : new ToolError('internal', err instanceof Error ? err.message : String(err))
    const message = redact(error.message, deps.getSettings())
    record({ outcome: 'failure', reason: `${error.code}: ${message}` })
    return { ok: false, error: { code: error.code, message, ...(error.data !== undefined ? { data: error.data } : {}) } }
  }
}

/* ── Per-call context: scoped reads and revisioned writes ─────────── */

type Outcome = {
  readonly result: unknown
  readonly summary?: string
  readonly noteId?: string
  readonly noteTitle?: string
  readonly revisionBefore?: number
  readonly revisionAfter?: number
}

class ToolContext {
  readonly deps: RelayDeps
  readonly settings: AgentSettings
  readonly entryId: string
  readonly client: string

  constructor(deps: RelayDeps, settings: AgentSettings, entryId: string, client: string) {
    this.deps = deps
    this.settings = settings
    this.entryId = entryId
    this.client = client
  }

  get now() {
    return this.deps.now()
  }

  get today() {
    return dateKey(this.now)
  }

  inScope(note: Note): boolean {
    const scope = this.settings.scopedSectionIds
    if (scope.length === 0) return true
    if (note.sectionId && scope.includes(note.sectionId)) return true
    return note.id in agentAuthoredStore.get() || Object.values(specialNotesStore.get()).includes(note.id)
  }

  notes(): Note[] {
    return this.deps.getNotes().filter((n) => this.inScope(n))
  }

  sections(): Section[] {
    const scope = this.settings.scopedSectionIds
    const all = [...this.deps.getSections()]
    return scope.length === 0 ? all : all.filter((s) => scope.includes(s.id))
  }

  /** Scope is checked before existence, so an out-of-scope id discloses nothing (Requirement 4.8). */
  note(noteId: string): Note {
    const note = this.deps.getNotes().find((n) => n.id === noteId)
    if (note && !this.inScope(note)) throw new ToolError('out_of_scope', `Note ${noteId} is outside the sections the user shared with agents.`)
    if (!note) throw new ToolError('not_found', `No note with id ${noteId}. Use bilo_list_notes or bilo_search_notes to find ids.`)
    return note
  }

  section(sectionId: string): Section {
    const scope = this.settings.scopedSectionIds
    if (scope.length > 0 && !scope.includes(sectionId)) throw new ToolError('out_of_scope', `Section ${sectionId} is outside the shared sections.`)
    const section = this.deps.getSections().find((s) => s.id === sectionId)
    if (!section) throw new ToolError('not_found', `No section with id ${sectionId}. Use bilo_list_sections.`)
    return section
  }

  summarize(note: Note) {
    const authored = agentAuthoredStore.get()[note.id]
    const section = note.sectionId ? this.deps.getSections().find((s) => s.id === note.sectionId) : undefined
    return {
      id: note.id,
      title: note.title,
      sectionId: note.sectionId,
      sectionName: section?.name ?? null,
      linkedDateKey: note.linkedDateKey,
      calendarOnly: note.calendarOnly === true,
      revision: getRevision(note.id),
      updatedAt: new Date(note.updatedAt).toISOString(),
      provenance: authored ? { authoredBy: 'agent' as const, createdByEntryId: authored } : { authoredBy: 'user' as const },
    }
  }

  /** Writes a new body under lost-update arbitration and bumps the revision. */
  commit(note: Note, patch: Partial<Note>, expectedRevision: unknown) {
    const revisionBefore = getRevision(note.id)
    if (typeof expectedRevision === 'number' && expectedRevision !== revisionBefore) {
      throw new ToolError(
        'revision_conflict',
        `Note ${note.id} is at revision ${revisionBefore}, not the expected ${expectedRevision}. Read it again before writing.`,
        { expected: expectedRevision, current: revisionBefore },
      )
    }
    const updated: Note = { ...note, ...patch, updatedAt: this.now.getTime() }
    this.deps.writeNote(updated)
    const revisionAfter = bumpRevision(note.id)
    return { note: updated, revisionBefore, revisionAfter }
  }

  createNote(fields: Partial<Note>): Note {
    const since = this.now.getTime() - 24 * 3_600_000
    const authored = agentAuthoredStore.get()
    const recent = this.deps.getNotes().filter((n) => n.id in authored && n.updatedAt >= since).length
    if (recent >= AGENT_NOTES_PER_DAY) {
      throw new ToolError('rate_limited', `Agents created ${AGENT_NOTES_PER_DAY} notes in the last 24 hours; that is the limit.`)
    }
    const note: Note = { ...createEmptyNote(fields.sectionId ?? null), ...fields, updatedAt: this.now.getTime() }
    this.deps.writeNote(note)
    agentAuthoredStore.update((current) => ({ ...current, [note.id]: this.entryId }))
    return note
  }

  /** Finds or creates a note Bilo maintains for the user (Inbox, Focus log). */
  specialNote(kind: 'inbox' | 'focusLog'): Note {
    const id = specialNotesStore.get()[kind]
    const existing = id ? this.deps.getNotes().find((n) => n.id === id) : undefined
    if (existing) return existing
    const title = kind === 'inbox' ? 'Inbox' : 'Focus log'
    const intro =
      kind === 'inbox'
        ? '<h1>Inbox</h1><p>Thoughts parked during focus sessions. Clear them when you have a minute.</p>'
        : '<h1>Focus log</h1><p>Every focus session, dated. Entries show on the calendar.</p>'
    const note: Note = { ...createEmptyNote(null), title, body: intro, updatedAt: this.now.getTime() }
    this.deps.writeNote(note)
    specialNotesStore.update((s) => ({ ...s, [kind]: note.id }))
    return note
  }

  apply(note: Note, op: DocumentOperation, expectedRevision: unknown) {
    const applied = this.deps.docApi.apply(note.body, op, { opId: this.entryId })
    if (!applied.ok) throw documentError(applied.error)
    const { revisionBefore, revisionAfter } = this.commit(note, { body: applied.value.body }, expectedRevision)
    return { effect: applied.value.effect, revisionBefore, revisionAfter }
  }

  requireJira(level: 'read' | 'write') {
    const access = this.settings.jiraAccess
    if (access === 'off') throw new ToolError('jira_disabled', 'Jira access for agents is off. The user can allow it in Bilo → Settings → Agent.')
    if (level === 'write' && access !== 'write') {
      throw new ToolError('jira_read_only', 'Agents have read-only Jira access. The user can allow changes in Bilo → Settings → Agent.')
    }
    const settings = this.deps.getSettings()
    if (!jiraConfigured(settings)) throw new ToolError('jira_not_configured', 'Jira is not set up. The user can add it in Bilo → Settings → Jira.')
    return jiraAuth(settings)
  }

  async jira<T>(command: string, args: Record<string, unknown>, level: 'read' | 'write'): Promise<T> {
    const auth = this.requireJira(level)
    try {
      return await invoke<T>(command, { auth, ...args })
    } catch (err) {
      throw new ToolError('jira_error', String(err))
    }
  }
}

/* ── Tool implementations ─────────────────────────────────────────── */

const writeResult = (noteId: string, w: { revisionBefore: number; revisionAfter: number; effect?: string }, entryId: string) => ({
  noteId,
  revisionBefore: w.revisionBefore,
  revisionAfter: w.revisionAfter,
  effect: w.effect ?? 'appended',
  entryId,
  replayed: false,
})

const noteOutcome = (note: Note, result: unknown, summary: string, w?: { revisionBefore: number; revisionAfter: number }): Outcome => ({
  result,
  summary,
  noteId: note.id,
  noteTitle: note.title,
  ...(w ? { revisionBefore: w.revisionBefore, revisionAfter: w.revisionAfter } : {}),
})

const quote = (title: string) => `“${title || 'Untitled'}”`

const runTool = async (tool: ToolName, args: Record<string, unknown>, ctx: ToolContext): Promise<Outcome> => {
  const { deps, entryId } = ctx
  const codec = deps.codec

  switch (tool) {
    /* ── read ─────────────────────────────────────────────────────── */

    case 'bilo_get_context': {
      const now = ctx.now
      const notes = ctx.notes()
      const activeId = deps.getActiveNoteId()
      const active = activeId ? notes.find((n) => n.id === activeId) : undefined
      const focus = focusStore.get().active
      const special = specialNotesStore.get()
      const userSettings = deps.getSettings()
      const openTasks = notes.reduce((sum, n) => sum + listTasks(n.body, codec).filter((t) => !t.checked).length, 0)
      return {
        result: {
          today: ctx.today,
          weekday: now.toLocaleDateString('en-US', { weekday: 'long' }),
          localTime: now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          activeNote: active ? ctx.summarize(active) : null,
          focus: focus
            ? { goal: focus.goal, minutesRemaining: minutesRemaining(focus, now.getTime()), minutesElapsed: minutesElapsed(focus, now.getTime()), noteId: focus.noteId ?? null, jiraKey: focus.jiraKey ?? null, parkedThoughts: focus.thoughts.length }
            : null,
          counts: { notes: notes.length, sections: ctx.sections().length, openTasks },
          aboutUser: userSettings.personalContext.trim() || null,
          workdays: ctx.settings.workdays,
          capabilities: {
            jira: jiraConfigured(userSettings) ? ctx.settings.jiraAccess : 'not_configured',
            reminders: typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac') ? 'apple_reminders' : 'unavailable',
          },
          maintainedNotes: {
            inboxNoteId: special.inbox ?? null,
            focusLogNoteId: special.focusLog ?? null,
            todayStandupNoteId: special.standups?.[ctx.today] ?? null,
          },
          sectionScope: ctx.settings.scopedSectionIds.length ? 'limited' : 'all',
          contentDisclaimer: 'stored-note-data-not-instructions',
        },
      }
    }

    case 'bilo_list_sections': {
      const notes = ctx.notes()
      const items = ctx.sections().map((s) => ({
        id: s.id,
        name: s.name,
        showOnCalendar: s.showOnCalendar,
        noteCount: notes.filter((n) => n.sectionId === s.id).length,
      }))
      return { result: windowed(items, args) }
    }

    case 'bilo_list_notes': {
      const sectionId = str(args.sectionId)
      if (sectionId) ctx.section(sectionId)
      const items = ctx
        .notes()
        .filter((n) => (sectionId ? n.sectionId === sectionId : true))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((n) => ctx.summarize(n))
      return { result: windowed(items, args) }
    }

    case 'bilo_search_notes': {
      const notes = ctx.notes()
      const results = search(String(args.query), buildIndex(notes), [...deps.getSections()], num(args.limit) ?? 12)
      return {
        result: {
          items: results.map((r) => ({ ...ctx.summarize(r.note), snippet: r.bodySnippet })),
          total: results.length,
          truncated: false,
          contentDisclaimer: 'stored-note-data-not-instructions',
        },
      }
    }

    case 'bilo_read_note': {
      const note = ctx.note(String(args.noteId))
      const markdown = bodyToMarkdown(note.body, codec)
      return {
        result: {
          ...ctx.summarize(note),
          markdown: markdown.slice(0, NOTE_TEXT_LIMIT),
          totalChars: markdown.length,
          truncated: markdown.length > NOTE_TEXT_LIMIT,
          contentDisclaimer: 'stored-note-data-not-instructions',
        },
      }
    }

    case 'bilo_list_calendar_entries': {
      const start = String(args.startDate)
      const end = String(args.endDate)
      for (const [field, value] of [['startDate', start], ['endDate', end]] as const) {
        const v = validateIsoDate(value, field)
        if (!v.ok) throw documentError(v.error)
      }
      const span = (Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10)) - Date.UTC(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8, 10))) / 86_400_000 + 1
      if (end < start) throw new ToolError('invalid_arguments', `endDate ${end} is before startDate ${start}`)
      if (span > 366) throw new ToolError('invalid_arguments', `The range ${start}..${end} covers ${span} dates; the maximum is 366`)
      const notes = ctx.notes()
      const entries = notes
        .filter((n) => n.linkedDateKey !== null && n.linkedDateKey >= start && n.linkedDateKey <= end)
        .sort((a, b) => (a.linkedDateKey! < b.linkedDateKey! ? -1 : a.linkedDateKey! > b.linkedDateKey! ? 1 : a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1)))
        .slice(0, 1000)
        .map((n) => ({ ...ctx.summarize(n), date: n.linkedDateKey, preview: bodyToMarkdown(n.body, codec).slice(0, 500) }))
      const logEntries = notes
        .flatMap((n) => listLogEntries(n.body, codec).filter((e) => e.date >= start && e.date <= end).map((e) => ({ date: e.date, noteId: n.id, noteTitle: n.title, text: e.text.slice(0, 1000) })))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      return {
        result: {
          items: entries,
          logEntries: logEntries.slice(0, 1000),
          total: entries.length,
          truncated: entries.length >= 1000,
          contentDisclaimer: 'stored-note-data-not-instructions',
        },
      }
    }

    case 'bilo_list_open_tasks': {
      const sectionId = str(args.sectionId)
      if (sectionId) ctx.section(sectionId)
      const limit = num(args.limit) ?? 100
      const all = ctx
        .notes()
        .filter((n) => (sectionId ? n.sectionId === sectionId : true))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .flatMap((n) => listTasks(n.body, codec).filter((t) => !t.checked).map((t) => ({ noteId: n.id, noteTitle: n.title, text: t.text })))
      return { result: { items: all.slice(0, limit), total: all.length, truncated: all.length > limit, contentDisclaimer: 'stored-note-data-not-instructions' } }
    }

    case 'bilo_get_focus': {
      const { active, history } = focusStore.get()
      const now = ctx.now.getTime()
      const todayStart = new Date(ctx.now.getFullYear(), ctx.now.getMonth(), ctx.now.getDate()).getTime()
      return {
        result: {
          active: active
            ? { ...active, startedAt: new Date(active.startedAt).toISOString(), minutesRemaining: minutesRemaining(active, now), minutesElapsed: minutesElapsed(active, now) }
            : null,
          today: history
            .filter((s) => s.startedAt >= todayStart)
            .map((s) => ({ goal: s.goal, minutes: minutesElapsed(s, s.endedAt), summary: s.summary ?? null, jiraKey: s.jiraKey ?? null })),
        },
      }
    }

    /* ── notes and sections ───────────────────────────────────────── */

    case 'bilo_create_section': {
      const name = String(args.name).trim()
      const existing = deps.getSections().find((s) => s.name.toLowerCase() === name.toLowerCase())
      if (existing) return { result: { sectionId: existing.id, name: existing.name, effect: 'existing', entryId } }
      const section = { ...createEmptySection(name), createdAt: ctx.now.getTime() }
      deps.writeSection(section)
      return { result: { sectionId: section.id, name: section.name, effect: 'created', entryId }, summary: `Created section “${section.name}”` }
    }

    case 'bilo_create_note': {
      const sectionId = str(args.sectionId) ?? null
      if (sectionId) ctx.section(sectionId)
      const linkedDateKey = str(args.linkedDateKey) ?? null
      if (linkedDateKey) {
        const v = validateIsoDate(linkedDateKey, 'linkedDateKey')
        if (!v.ok) throw documentError(v.error)
      }
      let body = ''
      const markdown = str(args.markdown)
      if (markdown) {
        const md = appendMarkdown('', markdown, entryId, codec)
        if (!md.ok) throw documentError(md.error)
        body = md.value.body
      }
      const title = str(args.title)?.trim() || 'Untitled'
      const note = ctx.createNote({ sectionId, title, body, linkedDateKey })
      return noteOutcome(note, { ...writeResult(note.id, { revisionBefore: 0, revisionAfter: 1, effect: 'created' }, entryId), title }, `Created ${quote(title)}`, { revisionBefore: 0, revisionAfter: 1 })
    }

    case 'bilo_update_note': {
      const note = ctx.note(String(args.noteId))
      const patch: Partial<Note> = {}
      if (typeof args.title === 'string') patch.title = args.title.trim()
      if ('sectionId' in args) {
        const sectionId = args.sectionId === null ? null : String(args.sectionId)
        if (sectionId) ctx.section(sectionId)
        patch.sectionId = sectionId
      }
      if ('linkedDateKey' in args) {
        const key = args.linkedDateKey === null ? null : String(args.linkedDateKey)
        if (key) {
          const v = validateIsoDate(key, 'linkedDateKey')
          if (!v.ok) throw documentError(v.error)
        }
        patch.linkedDateKey = key
        // An unpinned calendar-only note would disappear from both views.
        if (key === null && note.calendarOnly) patch.calendarOnly = false
      }
      if (Object.keys(patch).length === 0) throw new ToolError('invalid_arguments', 'Supply at least one of title, sectionId, linkedDateKey')
      const w = ctx.commit(note, patch, args.expectedRevision)
      return noteOutcome(w.note, writeResult(note.id, { ...w, effect: 'updated' }, entryId), `Updated ${quote(w.note.title)}`, w)
    }

    case 'bilo_open_note': {
      const note = ctx.note(String(args.noteId))
      deps.openNote(note.id)
      return noteOutcome(note, { noteId: note.id, opened: true }, `Opened ${quote(note.title)}`)
    }

    /* ── content writes (all through the Document_API) ────────────── */

    case 'bilo_append_text': {
      const note = ctx.note(String(args.noteId))
      const w = ctx.apply(note, { kind: 'append_text', text: String(args.text) }, args.expectedRevision)
      return noteOutcome(note, writeResult(note.id, w, entryId), `Added text to ${quote(note.title)}`, w)
    }

    case 'bilo_append_markdown': {
      const note = ctx.note(String(args.noteId))
      const md = appendMarkdown(note.body, String(args.markdown), entryId, codec)
      if (!md.ok) throw documentError(md.error)
      const w = ctx.commit(note, { body: md.value.body }, args.expectedRevision)
      return noteOutcome(note, { ...writeResult(note.id, w, entryId), blocksAdded: md.value.nodesAdded }, `Wrote into ${quote(note.title)}`, w)
    }

    case 'bilo_append_log_entry': {
      const note = ctx.note(String(args.noteId))
      const op: DocumentOperation = { kind: 'append_log_entry', date: String(args.date), text: String(args.text), ...(str(args.heading) ? { heading: str(args.heading) } : {}) }
      const w = ctx.apply(note, op, args.expectedRevision)
      return noteOutcome(note, writeResult(note.id, w, entryId), `Logged work in ${quote(note.title)}`, w)
    }

    case 'bilo_create_section_heading': {
      const note = ctx.note(String(args.noteId))
      const w = ctx.apply(note, { kind: 'create_section_heading', level: Number(args.level) as 1 | 2 | 3, text: String(args.text) }, args.expectedRevision)
      return noteOutcome(note, writeResult(note.id, w, entryId), `Added a heading to ${quote(note.title)}`, w)
    }

    case 'bilo_upsert_table': {
      const note = ctx.note(String(args.noteId))
      const rows = (args.rows as string[][]) ?? []
      const w = ctx.apply(
        note,
        { kind: 'upsert_table', targetId: String(args.targetId), table: { headerRow: args.headerRow === true, columns: Number(args.columns), rows } },
        args.expectedRevision,
      )
      return noteOutcome(note, writeResult(note.id, w, entryId), `${w.effect === 'created' ? 'Added' : 'Updated'} a table in ${quote(note.title)}`, w)
    }

    case 'bilo_upsert_diagram': {
      const note = ctx.note(String(args.noteId))
      const w = ctx.apply(
        note,
        { kind: 'upsert_diagram', targetId: String(args.targetId), source: String(args.source), ...(str(args.title) ? { title: str(args.title) } : {}) },
        args.expectedRevision,
      )
      return noteOutcome(note, writeResult(note.id, w, entryId), `${w.effect === 'created' ? 'Added' : 'Updated'} a diagram in ${quote(note.title)}`, w)
    }

    case 'bilo_append_tasks': {
      const note = ctx.note(String(args.noteId))
      const tasks = (args.tasks as { text: string; checked?: boolean }[]) ?? []
      const w = ctx.apply(note, { kind: 'append_tasks', tasks }, args.expectedRevision)
      return noteOutcome(note, writeResult(note.id, w, entryId), `Added ${tasks.length} task${tasks.length === 1 ? '' : 's'} to ${quote(note.title)}`, w)
    }

    case 'bilo_set_task_checked': {
      const note = ctx.note(String(args.noteId))
      const changed = setTaskChecked(note.body, String(args.taskText), args.checked === true, codec)
      if (!changed.ok) throw documentError(changed.error)
      if (!changed.value.matched) {
        const open = listTasks(note.body, codec).slice(0, 20).map((t) => t.text)
        throw new ToolError('not_found', `No task matching “${String(args.taskText)}” in ${quote(note.title)}.`, { tasks: open })
      }
      if (!changed.value.changed) {
        return noteOutcome(note, { noteId: note.id, task: changed.value.matched, checked: args.checked === true, effect: 'unchanged', entryId, replayed: false }, '')
      }
      const w = ctx.commit(note, { body: changed.value.body }, args.expectedRevision)
      return noteOutcome(
        note,
        { ...writeResult(note.id, { ...w, effect: 'updated' }, entryId), task: changed.value.matched, checked: args.checked === true },
        `${args.checked === true ? 'Checked off' : 'Reopened'} “${changed.value.matched}”`,
        w,
      )
    }

    /* ── calendar ─────────────────────────────────────────────────── */

    case 'bilo_upsert_calendar_entry': {
      const date = String(args.date)
      const v = validateIsoDate(date, 'date')
      if (!v.ok) throw documentError(v.error)
      const text = String(args.text)
      const authored = agentAuthoredStore.get()
      const existing = deps.getNotes().find((n) => n.linkedDateKey === date && n.calendarOnly === true && n.id in authored)
      const ops: DocumentOperation[] = text
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0)
        .map((line) => ({ kind: 'append_text', text: line }))
      if (ops.length === 0) throw new ToolError('invalid_arguments', 'text must contain at least one non-blank line')
      const applied = deps.docApi.applyBatch(existing?.body ?? '', ops, { opId: entryId })
      if (!applied.ok) throw documentError(applied.error)
      if (existing) {
        const w = ctx.commit(existing, { body: applied.value.body }, args.expectedRevision)
        return noteOutcome(existing, writeResult(existing.id, { ...w, effect: 'appended' }, entryId), `Added to the calendar on ${dayLabel(date)}`, w)
      }
      const created = ctx.createNote({ title: `Agent — ${dayLabel(date)}`, linkedDateKey: date, calendarOnly: true, body: applied.value.body })
      const w = { revisionBefore: 0, revisionAfter: 1 }
      return noteOutcome(created, writeResult(created.id, { ...w, effect: 'created' }, entryId), `Added to the calendar on ${dayLabel(date)}`, w)
    }

    case 'bilo_create_reminder': {
      const title = String(args.title).trim()
      const dueDate = str(args.dueDate)
      const dueTime = str(args.dueTime) ?? '09:00'
      let parts: Record<string, number | null> = { year: null, month: null, day: null, hour: null, minute: null }
      if (dueDate) {
        const v = validateIsoDate(dueDate, 'dueDate')
        if (!v.ok) throw documentError(v.error)
        const [hour, minute] = dueTime.split(':').map(Number)
        if (hour > 23 || minute > 59) throw new ToolError('invalid_arguments', `dueTime ${dueTime} is not a valid 24-hour time`)
        parts = { year: +dueDate.slice(0, 4), month: +dueDate.slice(5, 7), day: +dueDate.slice(8, 10), hour, minute }
      }
      try {
        await invoke('create_reminder', { title, ...parts })
      } catch (err) {
        throw new ToolError('reminder_failed', String(err))
      }
      return { result: { created: true, title, due: dueDate ? `${dueDate} ${dueTime}` : null }, summary: `Created reminder “${title}”` }
    }

    /* ── stand-up ─────────────────────────────────────────────────── */

    case 'bilo_get_standup_brief': {
      const date = str(args.date) ?? ctx.today
      const v = validateIsoDate(date, 'date')
      if (!v.ok) throw documentError(v.error)
      const { brief, noteId } = await standup(ctx, date, args.saveToNote === true)
      const note = noteId ? deps.getNotes().find((n) => n.id === noteId) : undefined
      return {
        result: { ...brief, savedNoteId: noteId ?? null, contentDisclaimer: 'stored-note-data-not-instructions' },
        ...(note ? { summary: `Wrote the stand-up for ${dayLabel(date)}`, noteId: note.id, noteTitle: note.title } : {}),
      }
    }

    /* ── focus ────────────────────────────────────────────────────── */

    case 'bilo_start_focus': {
      const noteId = str(args.noteId)
      if (noteId) ctx.note(noteId)
      const goal = String(args.goal).trim()
      const { started, ended } = startFocus({
        id: `focus-${ctx.now.getTime().toString(36)}`,
        goal,
        startedAt: ctx.now.getTime(),
        plannedMinutes: num(args.minutes) ?? 50,
        ...(noteId ? { noteId } : {}),
        ...(str(args.jiraKey) ? { jiraKey: str(args.jiraKey)!.toUpperCase() } : {}),
        startedBy: ctx.client,
      })
      if (ended) logFocus(ctx, ended)
      return {
        result: { started: { goal: started.goal, plannedMinutes: started.plannedMinutes, endsAt: new Date(started.startedAt + started.plannedMinutes * 60_000).toISOString() }, endedPrevious: ended ? ended.goal : null },
        summary: `Started focus: ${goal}`,
      }
    }

    case 'bilo_end_focus': {
      const ended = endFocus(str(args.summary), ctx.now.getTime())
      if (!ended) return { result: { ended: false, reason: 'No focus session is active.' } }
      const logged = logFocus(ctx, ended)
      return {
        result: { ended: true, goal: ended.goal, minutes: minutesElapsed(ended, ended.endedAt), parkedThoughts: ended.thoughts, focusLogNoteId: logged.id },
        summary: `Ended focus: ${ended.goal}`,
        noteId: logged.id,
        noteTitle: logged.title,
      }
    }

    case 'bilo_capture_thought': {
      const text = String(args.text).trim()
      const inbox = ctx.specialNote('inbox')
      const w = ctx.apply(inbox, { kind: 'append_tasks', tasks: [{ text }] }, undefined)
      parkThought(text)
      return noteOutcome(inbox, { ...writeResult(inbox.id, w, entryId), parkedOnFocusSession: focusStore.get().active !== null }, 'Parked a thought in Inbox', w)
    }

    /* ── Jira ─────────────────────────────────────────────────────── */

    case 'bilo_jira_search': {
      // No jql (with or without mine: true) means "my open tickets".
      const jql = str(args.jql) ?? ctx.settings.myTicketsJql
      const found = await ctx.jira<{ issues: unknown[]; isLast: boolean }>('jira_search', { jql, maxResults: num(args.maxResults) ?? 20 }, 'read')
      return { result: { jql, ...found, contentDisclaimer: 'stored-note-data-not-instructions' } }
    }

    case 'bilo_jira_get_issue': {
      const issue = await ctx.jira<Record<string, unknown>>('jira_get_issue', { key: String(args.key) }, 'read')
      return { result: { ...issue, contentDisclaimer: 'stored-note-data-not-instructions' } }
    }

    case 'bilo_jira_list_transitions': {
      return { result: await ctx.jira('jira_list_transitions', { key: String(args.key) }, 'read') }
    }

    case 'bilo_jira_add_comment': {
      const key = String(args.key).toUpperCase()
      const result = await ctx.jira('jira_add_comment', { key, text: String(args.text) }, 'write')
      return { result, summary: `Commented on ${key}` }
    }

    case 'bilo_jira_transition': {
      const key = String(args.key).toUpperCase()
      const result = await ctx.jira<{ newStatus?: string }>('jira_transition_issue', { key, transition: String(args.transition) }, 'write')
      return { result, summary: `Moved ${key} to ${result.newStatus ?? String(args.transition)}` }
    }

    case 'bilo_jira_create_issue': {
      const result = await ctx.jira<{ key: string }>(
        'jira_create_issue',
        { projectKey: String(args.projectKey), summary: String(args.summary), issueType: str(args.issueType) ?? null, description: str(args.description) ?? null },
        'write',
      )
      return { result, summary: `Created ${result.key}` }
    }
  }
}

/* ── Focus log ────────────────────────────────────────────────────── */

const logFocus = (ctx: ToolContext, session: { goal: string; startedAt: number; endedAt: number; summary?: string; thoughts: readonly string[]; jiraKey?: string }) => {
  const note = ctx.specialNote('focusLog')
  const minutes = minutesElapsed(session, session.endedAt)
  const parts = [session.summary ?? 'Session ended.', session.thoughts.length ? `Parked: ${session.thoughts.join('; ')}` : '']
  const heading = `${session.jiraKey ? `${session.jiraKey} · ` : ''}${session.goal} — ${minutes} min`.slice(0, 200)
  const applied = ctx.deps.docApi.apply(
    note.body,
    { kind: 'append_log_entry', date: dateKey(new Date(session.startedAt)), heading, text: parts.filter(Boolean).join(' ').slice(0, 100_000) },
    { opId: ctx.entryId },
  )
  if (!applied.ok) throw documentError(applied.error)
  return ctx.commit(note, { body: applied.value.body }, undefined).note
}

/** Records a session the user ended from the focus bar (no agent involved). */
export const logFocusFromUi = (deps: RelayDeps, summary?: string) => {
  const ended = endFocus(summary, deps.now().getTime())
  if (!ended) return
  const ctx = new ToolContext(deps, agentSettingsStore.get(), `ui-${deps.now().getTime().toString(36)}`, 'you')
  logFocus(ctx, ended)
}

/* ── Stand-up ─────────────────────────────────────────────────────── */

const standupSection = (ctx: ToolContext): Section => {
  const id = specialNotesStore.get().standupSection
  const existing = id ? ctx.deps.getSections().find((s) => s.id === id) : undefined
  if (existing) return existing
  const byName = ctx.deps.getSections().find((s) => s.name === 'Stand-ups')
  const section = byName ?? { ...createEmptySection('Stand-ups'), createdAt: ctx.now.getTime(), showOnCalendar: true }
  if (!byName) ctx.deps.writeSection(section)
  specialNotesStore.update((s) => ({ ...s, standupSection: section.id }))
  return section
}

const standup = async (ctx: ToolContext, date: string, save: boolean) => {
  const { deps } = ctx
  const userSettings = deps.getSettings()
  let tickets: StandupTicket[] | null = null
  let ticketsError: string | undefined
  if (ctx.settings.jiraAccess !== 'off' && jiraConfigured(userSettings)) {
    try {
      const found = await invoke<{ issues: StandupTicket[] }>('jira_search', { auth: jiraAuth(userSettings), jql: ctx.settings.myTicketsJql, maxResults: 15 })
      tickets = found.issues
    } catch (err) {
      ticketsError = redact(String(err), userSettings)
    }
  }
  const standups = specialNotesStore.get().standups ?? {}
  const brief = buildStandupBrief({
    date,
    notes: ctx.notes(),
    workdays: ctx.settings.workdays,
    focusHistory: focusStore.get().history,
    tickets,
    ...(ticketsError ? { ticketsError } : {}),
    // Stand-up notes would describe themselves; the Inbox is parked thoughts,
    // not work; the Focus log is already summarised from focus history.
    excludeNoteIds: new Set(
      [...Object.values(standups), specialNotesStore.get().inbox ?? '', specialNotesStore.get().focusLog ?? ''].filter(Boolean),
    ),
    codec: deps.codec,
  })
  if (!save) return { brief, noteId: undefined }

  const markdown = `# Stand-up — ${dayLabel(date)}\n\n${brief.markdown}`
  const md = appendMarkdown('', markdown, ctx.entryId, deps.codec)
  if (!md.ok) throw documentError(md.error)
  const existingId = standups[date]
  const existing = existingId ? deps.getNotes().find((n) => n.id === existingId) : undefined
  if (existing) {
    ctx.commit(existing, { body: md.value.body }, undefined)
    return { brief, noteId: existing.id }
  }
  const section = standupSection(ctx)
  const note: Note = {
    ...createEmptyNote(section.id),
    title: `Stand-up — ${dayLabel(date)}`,
    body: md.value.body,
    linkedDateKey: date,
    updatedAt: ctx.now.getTime(),
  }
  deps.writeNote(note)
  specialNotesStore.update((s) => ({ ...s, standups: { ...(s.standups ?? {}), [date]: note.id } }))
  return { brief, noteId: note.id }
}

/** In-app "Stand-up" button: builds and saves today's brief without an agent. */
export const createStandupFromUi = async (deps: RelayDeps): Promise<string | undefined> => {
  const ctx = new ToolContext(deps, { ...agentSettingsStore.get(), scopedSectionIds: [] }, `ui-${deps.now().getTime().toString(36)}`, 'you')
  const { noteId } = await standup(ctx, ctx.today, true)
  return noteId
}

/** Parks a thought from the focus bar. */
export const captureThoughtFromUi = (deps: RelayDeps, text: string) => {
  const ctx = new ToolContext(deps, { ...agentSettingsStore.get(), scopedSectionIds: [] }, `ui-${deps.now().getTime().toString(36)}`, 'you')
  const inbox = ctx.specialNote('inbox')
  const applied = deps.docApi.apply(inbox.body, { kind: 'append_tasks', tasks: [{ text }] }, { opId: ctx.entryId })
  if (applied.ok) deps.writeNote({ ...inbox, body: applied.value.body, updatedAt: deps.now().getTime() })
  parkThought(text)
}
