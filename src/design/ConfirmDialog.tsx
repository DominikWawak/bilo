import { useEffect, useId, useRef } from 'react'

type ConfirmDialogProps = {
  title: string
  /** Body text, one paragraph per entry. */
  message: readonly string[]
  confirmLabel: string
  cancelLabel?: string
  /** Destructive dialogs start with focus on Cancel, so Enter never deletes by accident. */
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * In-app confirmation dialog (app-polish Requirement 5.3, 5.6, 5.7).
 *
 * - `role="alertdialog"`, `aria-modal`, named by its visible title.
 * - Focus moves inside on open (Cancel for destructive dialogs, otherwise the
 *   confirm button), Tab and Shift+Tab wrap inside the dialog, and Escape or a
 *   backdrop click cancels.
 * - On close, focus returns to whatever held it when the dialog opened, or to
 *   `document.body`'s nearest sensible fallback if that element is gone.
 */
export const ConfirmDialog = ({
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) => {
  const titleId = useId()
  const bodyId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const openerRef = useRef<Element | null>(null)

  useEffect(() => {
    openerRef.current = document.activeElement
    ;(destructive ? cancelRef : confirmRef).current?.focus()
    return () => {
      const opener = openerRef.current
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [destructive])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
      return
    }
    if (e.key !== 'Tab') return
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="bilo-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel() }}>
      <div
        ref={dialogRef}
        className="bilo-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="bilo-dialog-title">{title}</h2>
        <div id={bodyId} className="bilo-dialog-body">
          {message.map((line) => <p key={line}>{line}</p>)}
        </div>
        <div className="bilo-dialog-actions">
          <button ref={cancelRef} type="button" className="bilo-dialog-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={`bilo-dialog-btn bilo-dialog-btn--primary${destructive ? ' bilo-dialog-btn--danger' : ''}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
