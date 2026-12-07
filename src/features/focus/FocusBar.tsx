import { useEffect, useId, useRef, useState } from 'react'

import type { Note } from '../notes/model'
import { usePersistedStore } from '../agent/persistedStore'
import { captureThoughtFromUi, logFocusFromUi, type RelayDeps } from '../agent/relayHandler'
import { focusStore, minutesRemaining, startFocus } from './focusStore'

/** Re-renders every 20 s so the remaining-time label stays current. */
const useMinuteTick = (active: boolean) => {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => setTick((t) => t + 1), 20_000)
    return () => window.clearInterval(id)
  }, [active])
}

type FocusBarProps = {
  readonly deps: RelayDeps
  readonly onOpenNote: (noteId: string) => void
}

/**
 * The strip shown at the top of the window while a focus session runs,
 * whether the user or an agent started it. It names the goal, shows the
 * time left, lets the user park a thought without leaving the page, and
 * ends the session (which records it in the Focus log).
 */
export const FocusBar = ({ deps, onOpenNote }: FocusBarProps) => {
  const { active } = usePersistedStore(focusStore)
  const [parking, setParking] = useState(false)
  const [thought, setThought] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useMinuteTick(active !== null)

  useEffect(() => {
    if (parking) inputRef.current?.focus()
  }, [parking])

  if (!active) return null

  // eslint-disable-next-line react-hooks/purity -- the label is refreshed by useMinuteTick
  const left = minutesRemaining(active, Date.now())
  const over = left === 0

  const park = () => {
    const text = thought.trim()
    if (text) captureThoughtFromUi(deps, text)
    setThought('')
    setParking(false)
  }

  return (
    <div className={`focus-bar${over ? ' focus-bar--over' : ''}`} role="status" aria-live="polite">
      <span className="focus-bar-label">Focus</span>
      <button
        type="button"
        className="focus-bar-goal"
        title={active.noteId ? 'Open the note for this session' : active.goal}
        onClick={() => active.noteId && onOpenNote(active.noteId)}
        disabled={!active.noteId}
      >
        {active.jiraKey ? `${active.jiraKey} · ` : ''}
        {active.goal}
      </button>
      <span className="focus-bar-time">{over ? "Time's up" : `${left} min left`}</span>
      {active.thoughts.length > 0 && (
        <span className="focus-bar-parked" title={active.thoughts.join('\n')}>
          {active.thoughts.length} parked
        </span>
      )}
      {parking ? (
        <form
          className="focus-bar-park-form"
          onSubmit={(e) => {
            e.preventDefault()
            park()
          }}
        >
          <input
            ref={inputRef}
            className="focus-bar-input"
            value={thought}
            onChange={(e) => setThought(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setParking(false)
              }
            }}
            placeholder="Park a thought for later…"
            aria-label="Thought to park in your Inbox"
            maxLength={2000}
          />
        </form>
      ) : (
        <button type="button" className="focus-bar-btn" onClick={() => setParking(true)} title="Park a thought in your Inbox">
          Park
        </button>
      )}
      <button type="button" className="focus-bar-btn" onClick={() => logFocusFromUi(deps)} title="End and record in the Focus log">
        End
      </button>
    </div>
  )
}

type FocusStartDialogProps = {
  readonly activeNote: Note | null
  readonly onClose: () => void
}

const DURATIONS = [25, 50, 90] as const

export const FocusStartDialog = ({ activeNote, onClose }: FocusStartDialogProps) => {
  const titleId = useId()
  const [goal, setGoal] = useState(activeNote && activeNote.title !== 'Untitled' ? activeNote.title : '')
  const [minutes, setMinutes] = useState<number>(50)
  const [linkNote, setLinkNote] = useState(activeNote !== null)
  const goalRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    goalRef.current?.focus()
    goalRef.current?.select()
  }, [])

  const start = () => {
    const text = goal.trim()
    if (!text) return
    const now = Date.now()
    startFocus({
      id: `focus-${now.toString(36)}`,
      goal: text.slice(0, 200),
      startedAt: now,
      plannedMinutes: minutes,
      ...(linkNote && activeNote ? { noteId: activeNote.id } : {}),
      startedBy: 'you',
    })
    onClose()
  }

  return (
    <div className="bilo-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <form
        className="bilo-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
        onSubmit={(e) => { e.preventDefault(); start() }}
      >
        <h2 id={titleId} className="bilo-dialog-title">Start a focus session</h2>
        <div className="bilo-dialog-body focus-dialog-fields">
          <label className="sp-label" htmlFor={`${titleId}-goal`}>One goal for this session</label>
          <input
            id={`${titleId}-goal`}
            ref={goalRef}
            className="sp-input"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Finish the retry logic for the sync job"
            maxLength={200}
          />
          <div className="focus-dialog-durations" role="radiogroup" aria-label="Length">
            {DURATIONS.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={minutes === d}
                className={`sp-btn${minutes === d ? ' sp-btn-primary' : ''}`}
                onClick={() => setMinutes(d)}
              >
                {d} min
              </button>
            ))}
          </div>
          {activeNote && (
            <label className="field-checkbox">
              <input type="checkbox" checked={linkNote} onChange={(e) => setLinkNote(e.target.checked)} />
              <span>Link to “{activeNote.title || 'Untitled'}”</span>
            </label>
          )}
        </div>
        <div className="bilo-dialog-actions">
          <button type="button" className="bilo-dialog-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="bilo-dialog-btn bilo-dialog-btn--primary" disabled={!goal.trim()}>Start</button>
        </div>
      </form>
    </div>
  )
}
