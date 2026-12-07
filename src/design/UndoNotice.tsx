import { useEffect, useRef, useState } from 'react'

type UndoNoticeProps = {
  /** Changes whenever a new notice replaces the current one; restarts the timer. */
  noticeKey: string
  message: string
  actionLabel: string
  onAction: () => void
  onDismiss: () => void
  /** Minimum time on screen. The timer is paused while hovered or focused. */
  durationMs?: number
}

/**
 * Bottom-of-window notice with one action, used for "Note deleted — Restore"
 * (app-polish Requirement 5.5). It does not take focus when it appears, is
 * announced through a polite live region, can be reached with Tab, and stays
 * up for at least `durationMs` and for as long as the pointer is over it or
 * focus is inside it.
 */
export const UndoNotice = ({
  noticeKey,
  message,
  actionLabel,
  onAction,
  onDismiss,
  durationMs = 6000,
}: UndoNoticeProps) => {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const remaining = useRef(durationMs)

  useEffect(() => {
    remaining.current = durationMs
  }, [noticeKey, durationMs])

  useEffect(() => {
    if (hovered || focused) return
    const started = Date.now()
    const timer = window.setTimeout(onDismiss, remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current = Math.max(1000, remaining.current - (Date.now() - started))
    }
  }, [hovered, focused, noticeKey, onDismiss])

  return (
    <div
      className="bilo-notice"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setFocused(false) }}
    >
      <span className="bilo-notice-text">{message}</span>
      <button type="button" className="bilo-notice-action" onClick={onAction}>{actionLabel}</button>
      <button type="button" className="bilo-notice-close" onClick={onDismiss} aria-label="Dismiss" title="Dismiss">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" />
        </svg>
      </button>
    </div>
  )
}
