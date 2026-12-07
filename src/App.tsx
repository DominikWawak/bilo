import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { SearchPalette } from './features/search/SearchPalette'
import { SettingsPanel } from './features/settings/SettingsPanel'
import { useSettings } from './features/settings/useSettings'
import { CalendarView } from './features/calendar/CalendarView'
import { UndoNotice } from './design/UndoNotice'
import { htmlFirstLine } from './features/notes/editorUtils'
import { EditorPane } from './features/notes/EditorPane'
import { NotesSidebar } from './features/notes/NotesSidebar'
import type { Note } from './features/notes/model'
import { useNotesStore } from './features/notes/useNotesStore'
import { useSectionsStore } from './features/notes/useSectionsStore'
import { TaskStatusBar } from './features/tasks/TaskStatusBar'
import { useTaskQueue } from './features/tasks/useTaskQueue'
import { useAutoSync } from './features/sync/useAutoSync'
import { check } from '@tauri-apps/plugin-updater'
import { SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX } from './features/interfaceState/model'
import { getInterfaceState, writeSidebarOpen, writeSidebarPinned, writeSidebarWidth } from './features/interfaceState/store'
import { useAgentRelay } from './features/agent/useAgentRelay'
import { createStandupFromUi } from './features/agent/relayHandler'
import { agentSettingsStore, specialNotesStore } from './features/agent/agentStores'
import { FocusBar, FocusStartDialog } from './features/focus/FocusBar'

type ActiveView = 'notes' | 'calendar' | 'settings'

function App() {
  const { notes, upsertNote, removeNote, createNote, clearSection } = useNotesStore()
  const { sections, createSection, addSection, renameSection, removeSection, toggleCalendar } = useSectionsStore()
  const { settings, update: updateSettings } = useSettings()

  const { tasks, startTask, finishTask } = useTaskQueue()

  // Background push on the configured interval (Settings → GitHub Sync → Auto-sync)
  useAutoSync()

  const [activeNoteId, setActiveNoteId] = useState<string | null>(() => {
    if (notes.length > 0) return notes[0].id
    // First launch — no notes yet; createNote runs after mount via useEffect below
    return null
  })
  const [activeView, setActiveView] = useState<ActiveView>('notes')
  const [sidebarOpen, setSidebarOpenState] = useState(() => getInterfaceState().sidebarOpen)
  const [sidebarPinned, setSidebarPinnedState] = useState(() => getInterfaceState().sidebarPinned)
  const [sidebarWidth, setSidebarWidthState] = useState(() => getInterfaceState().sidebarWidth)
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const isResizing = useRef(false)

  // Wrapped setters keep React state and the Interface_State_Store in sync.
  // Sidebar_Open_State and Sidebar_Pinned_State persist on every change
  // (R12 C1, C2); Sidebar_Width persists only at the end of a resize drag
  // (see `startResize`'s `onUp`, R12 C3), so `setSidebarWidthState` (the raw
  // setter) is used during the drag itself.
  const setSidebarOpen = useCallback((value: boolean | ((prev: boolean) => boolean)) => {
    setSidebarOpenState((prev) => {
      const next = typeof value === 'function' ? value(prev) : value
      writeSidebarOpen(next)
      return next
    })
  }, [])

  const setSidebarPinned = useCallback((value: boolean | ((prev: boolean) => boolean)) => {
    setSidebarPinnedState((prev) => {
      const next = typeof value === 'function' ? value(prev) : value
      writeSidebarPinned(next)
      return next
    })
  }, [])

  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isResizing.current = true
    const startX = e.clientX
    const startW = sidebarWidth
    let finalWidth = startW
    const onMove = (ev: MouseEvent) => {
      if (!isResizing.current) return
      const next = Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, startW + ev.clientX - startX))
      finalWidth = next
      setSidebarWidthState(next)
    }
    const onUp = () => {
      isResizing.current = false
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      writeSidebarWidth(finalWidth)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [sidebarWidth])
  const [searchOpen, setSearchOpen] = useState(false)

  const activeNote = useMemo(
    () => notes.find((note) => note.id === activeNoteId) ?? null,
    [activeNoteId, notes],
  )

  // The agent channel: every MCP tool call lands here, through the same
  // stores the editor uses, so agent writes appear live.
  const notifyCounter = useRef(0)
  const relayDeps = useAgentRelay({
    notes,
    sections,
    settings,
    activeNoteId,
    upsertNote,
    addSection,
    openNote: (noteId) => {
      setActiveNoteId(noteId)
      setActiveView('notes')
    },
    notify: (label) => {
      const id = `agent-${notifyCounter.current++}`
      startTask(id, label)
      finishTask(id)
    },
  })

  const [focusDialogOpen, setFocusDialogOpen] = useState(false)
  const [standupBusy, setStandupBusy] = useState(false)

  const openStandup = useCallback(async () => {
    setStandupBusy(true)
    startTask('standup', 'Preparing stand-up…')
    try {
      const noteId = await createStandupFromUi(relayDeps)
      finishTask('standup')
      if (noteId) {
        setActiveNoteId(noteId)
        setActiveView('notes')
      }
    } catch (err) {
      finishTask('standup', String(err))
    } finally {
      setStandupBusy(false)
    }
  }, [finishTask, relayDeps, startTask])

  // Optional: create today's stand-up note on the first open of a workday.
  useEffect(() => {
    const maybeCreate = () => {
      const agent = agentSettingsStore.get()
      if (!agent.autoStandup) return
      const now = new Date()
      if (!agent.workdays.includes(now.getDay())) return
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      const existing = specialNotesStore.get().standups?.[today]
      if (existing && relayDeps.getNotes().some((n) => n.id === existing)) return
      void createStandupFromUi(relayDeps)
    }
    maybeCreate()
    window.addEventListener('focus', maybeCreate)
    return () => window.removeEventListener('focus', maybeCreate)
  }, [relayDeps])


  const calendarSectionIds = useMemo(
    () => new Set(sections.filter((s) => s.showOnCalendar).map((s) => s.id)),
    [sections],
  )
  const calendarNotes = useMemo(
    () => notes.filter((n) =>
      // Notes in calendar-enabled sections
      (n.sectionId !== null && calendarSectionIds.has(n.sectionId)) ||
      // Notes explicitly pinned to a calendar date via the + button
      n.linkedDateKey !== null
    ),
    [notes, calendarSectionIds],
  )

  // Create the welcome note on first launch only. It used to be recreated on
  // every launch with zero notes, so a user could never reach an empty list.
  useEffect(() => {
    const WELCOME_KEY = 'bilo-welcome-shown'
    const alreadyShown = localStorage.getItem(WELCOME_KEY) === '1'
    localStorage.setItem(WELCOME_KEY, '1')
    if (notes.length === 0 && !alreadyShown) {
      const note = createNote(null)
      const welcomeBody = [
        '<h1>Welcome to Bilo</h1>',
        '<p>A minimal writing space — close to paper, close to a typewriter.</p>',
        '<h2>Keyboard shortcuts</h2>',
        '<ul>',
        '<li><strong>⌘N</strong> — New note</li>',
        '<li><strong>⌘K</strong> — Search notes</li>',
        '<li><strong>⌘F</strong> — Find in note</li>',
        '<li><strong>⌘⇧, / ⌘⇧.</strong> — Decrease / increase text size</li>',
        '</ul>',
        '<h2>While writing</h2>',
        '<p>Type <strong>/</strong> on a blank line to insert headings, lists, tasks, log entries, and more.</p>',
        '<p>Type <strong>@</strong> to set a reminder on a note.</p>',
        '<h2>Calendar</h2>',
        '<p>Use <strong>/log</strong> to create dated entries that show on the calendar. Open it from the sidebar.</p>',
        '<p>Delete this note whenever you\'re ready. Happy writing.</p>',
      ].join('')
      upsertNote({ ...note, title: 'Welcome to Bilo', body: welcomeBody, updatedAt: Date.now() })
      setActiveNoteId(note.id)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Silent background update check on launch — production builds only
  useEffect(() => {
    if (import.meta.env.DEV) return
    check()
      .then((update) => { if (update) setUpdateAvailable(true) })
      .catch(() => { /* silently ignore — no network or no release yet */ })
  }, [])

  useEffect(() => {
    const onKeydown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        const note = createNote(null)
        setActiveNoteId(note.id)
        setActiveView('notes')
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen((o) => !o)
      }
      if (event.key === 'Escape') {
        if (searchOpen) setSearchOpen(false)
        else if (activeView === 'settings') setActiveView('notes')
        else if (sidebarOpen) setSidebarOpen(false)
      }
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [createNote, sidebarOpen, setSidebarOpen, activeView, searchOpen])

  // Notify mounted components (e.g. DiagramNodeView) when a view becomes active
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('bilo:view-active', { detail: activeView }))
  }, [activeView])

  const handleNewNote = (sectionId?: string | null) => {
    const note = createNote(sectionId ?? null)
    setActiveNoteId(note.id)
    setActiveView('notes')
  }

  const handleNewNoteForDate = (dateKey: string) => {
    const note = createNote(null)
    upsertNote({ ...note, linkedDateKey: dateKey, calendarOnly: true })
    setActiveNoteId(note.id)
    setActiveView('notes')
  }

  // Deleted note kept in memory so the notice can restore it exactly.
  const [deletedNote, setDeletedNote] = useState<Note | null>(null)

  const handleDeleteNote = (noteId: string) => {
    const note = notes.find((n) => n.id === noteId)
    if (!note) return
    removeNote(noteId)
    setDeletedNote(note)
    if (noteId === activeNoteId) {
      const remaining = notes.filter((n) => n.id !== noteId && !n.calendarOnly)
      setActiveNoteId(remaining[0]?.id ?? null)
    }
  }

  const handleRestoreNote = () => {
    if (!deletedNote) return
    const sectionStillExists = deletedNote.sectionId === null || sections.some((s) => s.id === deletedNote.sectionId)
    upsertNote({ ...deletedNote, sectionId: sectionStillExists ? deletedNote.sectionId : null })
    setActiveNoteId(deletedNote.id)
    setActiveView('notes')
    setDeletedNote(null)
  }
  const dismissDeletedNotice = useCallback(() => setDeletedNote(null), [])

  const handleUpdateActiveNote = (patch: Partial<Note>) => {
    if (!activeNote) return
    const update: Partial<Note> = { ...patch }
    // Auto-derive title from body only when the caller hasn't set a title explicitly
    // AND the current title was itself auto-derived (i.e. it still matches the first line of the old body)
    if ('body' in patch && typeof patch.body === 'string' && !('title' in patch)) {
      const previouslyDerived = htmlFirstLine(activeNote.body)
      const titleWasAutoDerived =
        activeNote.title === 'Untitled' || activeNote.title === previouslyDerived
      if (titleWasAutoDerived) {
        const derived = htmlFirstLine(patch.body)
        update.title = derived || 'Untitled'
      }
    }
    upsertNote({ ...activeNote, ...update, updatedAt: Date.now() })
  }

  const handleMoveNote = (noteId: string, sectionId: string | null) => {
    const note = notes.find((n) => n.id === noteId)
    if (!note) return
    upsertNote({ ...note, sectionId, updatedAt: note.updatedAt })
  }

  const handleSelectNoteFromCalendar = (noteId: string) => {
    setActiveNoteId(noteId)
    setActiveView('notes')
    setSidebarOpen(false)
  }

  const handleCreateNoteFromJira = (title: string, body: string) => {
    const note = createNote(null)
    upsertNote({ ...note, title, body, updatedAt: Date.now() })
    setActiveNoteId(note.id)
    setActiveView('notes')
  }

  const jiraSettings = useMemo(
    () => ({ baseUrl: settings.jiraBaseUrl, email: settings.jiraEmail, apiToken: settings.jiraApiToken }),
    [settings.jiraBaseUrl, settings.jiraEmail, settings.jiraApiToken],
  )

  return (
    <main className={`app-shell${sidebarPinned ? ' sidebar-pinned' : ''}`}>
      <button
        type="button"
        className="corner-toggle"
        onClick={() => {
          if (sidebarPinned) { setSidebarPinned(false) }
          else setSidebarOpen((open) => !open)
        }}
        aria-label="Toggle sidebar"
      >
        {(sidebarOpen || sidebarPinned) ? '✕' : '≡'}
      </button>

      <div
        className={`sidebar-backdrop ${sidebarOpen && !sidebarPinned ? 'visible' : ''}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`sidebar-drawer ${(sidebarOpen || sidebarPinned) ? 'open' : ''}`}
        style={{ width: sidebarWidth }}
      >
        <NotesSidebar
          notes={notes.filter((n) => !n.calendarOnly)}
          sections={sections}
          activeNoteId={activeNoteId}
          activeView={activeView}
          onSelectNote={(id) => { setActiveNoteId(id); setActiveView('notes'); if (!sidebarPinned) setSidebarOpen(false) }}
          onDeleteNote={handleDeleteNote}
          onNewNote={handleNewNote}
          onNewSection={() => createSection('Section')}
          onRenameSection={renameSection}
          onDeleteSection={(id) => { clearSection(id); removeSection(id) }}
          onToggleCalendar={toggleCalendar}
          onMoveNote={handleMoveNote}
          onOpenCalendar={() => { setActiveView('calendar'); if (!sidebarPinned) setSidebarOpen(false) }}
          onOpenSettings={() => { setActiveView('settings'); if (!sidebarPinned) setSidebarOpen(false) }}
          onOpenSearch={() => { setSearchOpen(true); if (!sidebarPinned) setSidebarOpen(false) }}
          sidebarPinned={sidebarPinned}
          onTogglePin={() => { setSidebarPinned(p => !p); setSidebarOpen(true) }}
          updateAvailable={updateAvailable}
          jiraSettings={jiraSettings}
          onCreateNoteFromJira={handleCreateNoteFromJira}
          onStartFocus={() => { setFocusDialogOpen(true); if (!sidebarPinned) setSidebarOpen(false) }}
          onOpenStandup={() => { void openStandup(); if (!sidebarPinned) setSidebarOpen(false) }}
          standupBusy={standupBusy}
        />
        <div className="sidebar-resize-handle" onMouseDown={startResize} aria-hidden="true" />
      </aside>

      {searchOpen && (
        <SearchPalette
          notes={notes}
          sections={sections}
          onSelect={(id) => { setActiveNoteId(id); setActiveView('notes'); setSidebarOpen(false) }}
          onClose={() => setSearchOpen(false)}
        />
      )}

      <FocusBar deps={relayDeps} onOpenNote={(id) => { setActiveNoteId(id); setActiveView('notes') }} />

      {focusDialogOpen && (
        <FocusStartDialog
          activeNote={activeNote}
          onClose={() => setFocusDialogOpen(false)}
        />
      )}

      <section className="workspace blank-sheet" data-view={activeView}>
        {activeView === 'settings' ? (
          <SettingsPanel
            settings={settings}
            sections={sections}
            onUpdateSettings={updateSettings}
            onClose={() => setActiveView('notes')}
            onNotesImported={() => window.location.reload()}
          />
        ) : (
          <>
            {/* Calendar — always mounted, hidden when not active */}
            <div style={{ display: activeView === 'calendar' ? 'contents' : 'none' }}>
              <CalendarView
                notes={calendarNotes}
                onSelectNote={handleSelectNoteFromCalendar}
                onClose={() => setActiveView('notes')}
                onNewNote={handleNewNoteForDate}
              />
            </div>

            {/* Editor — always mounted so its state survives view switches */}
            <div style={{ display: activeView === 'notes' ? 'contents' : 'none' }}>
              {activeNote ? (
                <EditorPane
                  note={activeNote}
                  sections={sections}
                  onBodyChange={(body) => handleUpdateActiveNote({ body })}
                  onTitleChange={(title) => handleUpdateActiveNote({ title: title.trim() || 'Untitled' })}
                />
              ) : (
                <div className="workspace-empty">
                  <h2 className="workspace-empty-title">No note open</h2>
                  <p className="workspace-empty-text">Create a note, or search for one you already have.</p>
                  <div className="workspace-empty-actions">
                    <button type="button" className="bilo-dialog-btn bilo-dialog-btn--primary" onClick={() => handleNewNote(null)}>
                      New note
                    </button>
                    <button type="button" className="bilo-dialog-btn" onClick={() => setSearchOpen(true)}>
                      Search notes
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {deletedNote && (
        <UndoNotice
          noticeKey={deletedNote.id}
          message={`Deleted “${deletedNote.title || 'Untitled'}”`}
          actionLabel="Restore"
          onAction={handleRestoreNote}
          onDismiss={dismissDeletedNotice}
        />
      )}

      {/* Global background task indicator */}
      <TaskStatusBar tasks={tasks} />
    </main>
  )
}

export default App
