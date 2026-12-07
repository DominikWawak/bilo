import { useCallback, useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { AGENT_INFO_EVENT, AGENT_INFO_STATEMENT, TiptapEditor } from './TiptapEditor'
import type { Note, Section } from './model'

const formatNoteDate = (timestamp: number): string => {
  const d = new Date(timestamp)
  const date = d.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return `${date} · ${time}`
}

type EditorPaneProps = {
  note: Note
  sections: Section[]
  onBodyChange: (value: string) => void
  onTitleChange?: (title: string) => void
  disabled?: boolean
}

/* ── EditorPane ────────────────────────────────────────────────── */

export const EditorPane = ({
  note,
  sections: _sections,
  onBodyChange,
  onTitleChange,
  disabled = false,
}: EditorPaneProps) => {
  const editorRef = useRef<Editor | null>(null)
  const titleInputRef = useRef<HTMLTextAreaElement>(null)
  const [proseSize, setProseSize] = useState<number>(() => {
    const saved = localStorage.getItem('bilo-prose-size')
    return saved ? Number(saved) : 17
  })
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const findInputRef = useRef<HTMLInputElement>(null)
  const [localTitle, setLocalTitle] = useState(note.title === 'Untitled' ? '' : note.title)
  const [agentInfoOpen, setAgentInfoOpen] = useState(false)
  const agentInfoCloseRef = useRef<HTMLButtonElement>(null)

  // `/agent` slash entry (app-polish 5.2): show the statement inside the
  // editor. Focus moves to the notice's Close button, so keystrokes cannot
  // reach the note while it is shown; closing returns focus to the editor,
  // whose selection (the caret where `/agent` was typed) is unchanged.
  useEffect(() => {
    const open = () => setAgentInfoOpen(true)
    window.addEventListener(AGENT_INFO_EVENT, open)
    return () => window.removeEventListener(AGENT_INFO_EVENT, open)
  }, [])
  useEffect(() => {
    if (agentInfoOpen) agentInfoCloseRef.current?.focus()
  }, [agentInfoOpen])
  const closeAgentInfo = () => {
    setAgentInfoOpen(false)
    // view.focus() restores the stored selection synchronously. Tiptap's
    // commands.focus() defers to the next animation frame, so keys typed
    // straight after Escape were dropped.
    const editor = editorRef.current
    if (editor && !editor.isDestroyed) editor.view.focus()
  }

  // When the active note changes: sync title and close the find bar.
  useEffect(() => {
    setLocalTitle(note.title === 'Untitled' ? '' : note.title)
    setFindOpen(false)
    setFindQuery('')
    setAgentInfoOpen(false)
  }, [note.id])

  useEffect(() => {
    const onKeydown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        e.stopPropagation()
        setFindOpen(true)
        setTimeout(() => findInputRef.current?.select(), 30)
      }
      if (e.key === 'Escape' && findOpen) {
        setFindOpen(false)
        setFindQuery('')
      }
    }
    window.addEventListener('keydown', onKeydown, true)
    return () => window.removeEventListener('keydown', onKeydown, true)
  }, [findOpen])

  const doFind = useCallback((q: string, backwards = false) => {
    if (!q) return
    // @ts-expect-error window.find is non-standard but works in Chromium/WebKit
    window.find(q, false, backwards, true, false, true, false)
  }, [])

  // Synchronous focus, so keys typed right after the hand-off reach the note.
  const focusEditorNow = () => {
    const editor = editorRef.current
    if (editor && !editor.isDestroyed) editor.view.focus()
  }

  const closeFindBar = () => {
    setFindOpen(false)
    setFindQuery('')
    focusEditorNow()
  }

  const changeProseSize = useCallback((delta: number) => {
    setProseSize((prev) => {
      const next = Math.min(24, Math.max(12, prev + delta))
      localStorage.setItem('bilo-prose-size', String(next))
      return next
    })
  }, [])

  useEffect(() => {
    const onKeydown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey) {
        if (e.key === ',' || e.key === '<') { e.preventDefault(); changeProseSize(-1) }
        if (e.key === '.' || e.key === '>') { e.preventDefault(); changeProseSize(1) }
      }
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [changeProseSize])

  return (
    <section className="editor-pane minimal">
      {/* Scrollable writing surface */}
      <div className="editor-scroll">
        {/* In-note find bar (Cmd+F) */}
        {findOpen && (
          <div className="note-find-bar">
            <input
              ref={findInputRef}
              className="note-find-input"
              placeholder="Find in note…"
              value={findQuery}
              autoFocus
              onChange={(e) => {
                setFindQuery(e.target.value)
                if (e.target.value) doFind(e.target.value)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  doFind(findQuery, e.shiftKey)
                }
                if (e.key === 'Escape') closeFindBar()
              }}
            />
            <button type="button" className="note-find-nav" onClick={() => doFind(findQuery, true)} title="Previous (Shift+Enter)">↑</button>
            <button type="button" className="note-find-nav" onClick={() => doFind(findQuery)} title="Next (Enter)">↓</button>
            <button type="button" className="note-find-close" onClick={closeFindBar}>✕</button>
          </div>
        )}

        {agentInfoOpen && (
          <div
            className="editor-info-bar"
            role="status"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                closeAgentInfo()
              }
            }}
          >
            <p className="editor-info-text">{AGENT_INFO_STATEMENT}</p>
            <button ref={agentInfoCloseRef} type="button" className="editor-info-close" onClick={closeAgentInfo}>
              Close
            </button>
          </div>
        )}

        <div className="note-title-area">
          <textarea
            ref={titleInputRef}
            className="note-title-input"
            placeholder="Untitled"
            value={localTitle}
            rows={1}
            disabled={disabled}
            onChange={(e) => {
              const val = e.target.value.replace(/\n/g, '')
              setLocalTitle(val)
              onTitleChange?.(val)
              // Auto-resize
              const el = titleInputRef.current
              if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px` }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                focusEditorNow()
              }
            }}
          />
          <time className="note-timestamp" dateTime={new Date(note.updatedAt).toISOString()}>
            {formatNoteDate(note.updatedAt)}
          </time>
        </div>
        <div className="editor-zoom-canvas" style={{ '--prose-size': `${proseSize}px` } as React.CSSProperties}>
          <TiptapEditor
            content={note.body}
            onChange={onBodyChange}
            disabled={disabled}
            editorRef={editorRef}
          />
        </div>
      </div>

      {/* Fixed bottom zone — never zooms, always visible */}
      <div className="editor-bottom-bar">
        {/* Font size controls */}
        <div className="prose-size-controls">
          <button
            type="button"
            className="prose-size-btn"
            onClick={() => changeProseSize(-1)}
            disabled={proseSize <= 12}
            title="Smaller text (⌘⇧,)"
            aria-label="Decrease text size"
          >A−</button>
          <button
            type="button"
            className="prose-size-btn prose-size-reset"
            onClick={() => { setProseSize(17); localStorage.setItem('bilo-prose-size', '17') }}
            title="Reset text size"
            aria-label="Reset text size"
          >{proseSize}px</button>
          <button
            type="button"
            className="prose-size-btn"
            onClick={() => changeProseSize(1)}
            disabled={proseSize >= 24}
            title="Larger text (⌘⇧.)"
            aria-label="Increase text size"
          >A+</button>
        </div>
      </div>
    </section>
  )
}
