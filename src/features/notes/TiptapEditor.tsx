import { Extension } from '@tiptap/core'
import { EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type Editor, type NodeViewProps } from '@tiptap/react'
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion'
import { PluginKey, type EditorState } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '../../openUrl'
import { computeOverlayPlacement, type OverlaySize, type Rect } from '../../design/overlayPosition'
import {
  JIRA_NODE_SIZE,
  planJiraBackspace,
  planJiraInsert,
  type JiraBackspaceContext,
} from './jiraInsert'
import { documentExtensions } from '../document/schema'
import { LogBlock as SharedLogBlock } from '../document/schema/logBlock'
import { JiraTicketNode as SharedJiraTicketNode } from '../document/schema/jiraTicket'
import { DiagramNode as SharedDiagramNode } from '../document/schema/diagram'
import { DoodleNode as SharedDoodleNode } from '../document/schema/doodle'
import { CalcNode as SharedCalcNode } from '../document/schema/calculator'
import { ImageNode as SharedImageNode } from '../document/schema/image'
import { PdfNode as SharedPdfNode } from '../document/schema/pdfAttachment'

/* ── Log Block node ──────────────────────────────────────────────── */

// Local calendar date, NOT new Date().toISOString().slice(0, 10) — that is
// UTC, and would stamp a /log entry with the wrong calendar day for any user
// not in UTC (e.g. the evening before, or the morning after, local midnight).
// Matches CalendarView.tsx's own dk() so a /log entry always lands in the
// month/week/day cell the user actually typed it in.
const todayIso = () => {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const LogBlockView = ({ node }: NodeViewProps) => {
  const { date } = node.attrs as { date: string }

  const label = (() => {
    try {
      const d = new Date(`${date}T12:00:00`)
      return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    } catch {
      return date
    }
  })()

  return (
    <NodeViewWrapper as="div" className="log-block">
      <div className="log-block-header" contentEditable={false}>
        <span className="log-block-icon">◈</span>
        <span className="log-block-label">{label}</span>
      </div>
      <NodeViewContent className="log-block-content" />
    </NodeViewWrapper>
  )
}

const LogBlock = SharedLogBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(LogBlockView)
  },
})

/* ── Diagram node (Mermaid) ──────────────────────────────────────── */

declare global {
  interface Window {
    __mermaid?: {
      render: (id: string, definition: string) => Promise<{ svg: string }>
    }
  }
}

let diagramCounter = 0

const DiagramNodeView = ({ node, updateAttributes, selected }: NodeViewProps) => {
  const { code, title } = node.attrs as { code: string; title: string }
  const [editing, setEditing] = useState(!code)
  const [draft, setDraft] = useState(code || '')
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const id = useRef(`mermaid-${++diagramCounter}`)
  // Keep a ref to the latest svg so the visibility handler can check without
  // needing svg in its dependency array (which would re-subscribe on every render)
  const svgRef = useRef<string | null>(null)

  const render = useCallback(async (src: string) => {
    const mermaid = window.__mermaid
    if (!mermaid) { setError('Mermaid loading…'); return }
    // Give each render a unique id so Mermaid doesn't collide with a stale element
    id.current = `mermaid-${++diagramCounter}`
    try {
      const { svg: rendered } = await mermaid.render(id.current, src)
      setSvg(rendered)
      svgRef.current = rendered
      setError(null)
    } catch (e) {
      setError(String(e))
      setSvg(null)
      svgRef.current = null
    }
  }, [])

  // Render on mount / code or editing change
  useEffect(() => {
    if (code && !editing) render(code)
  }, [code, editing, render])

  // Re-render when the notes view becomes visible again (view switches, display:none lifted)
  useEffect(() => {
    const handler = (e: Event) => {
      const ev = e as CustomEvent<string>
      if (ev.detail === 'notes' && code && !editing && !svgRef.current) {
        render(code)
      }
    }
    window.addEventListener('bilo:view-active', handler)
    return () => window.removeEventListener('bilo:view-active', handler)
  }, [code, editing, render])

  const commit = () => {
    if (draft.trim()) {
      updateAttributes({ code: draft.trim() })
      setEditing(false)
    }
  }

  return (
    <NodeViewWrapper as="div" className={`diagram-block${selected ? ' diagram-selected' : ''}`} contentEditable={false}>
      <div className="diagram-toolbar">
        {/* Editable chart title — click to rename */}
        <input
          className="diagram-title-input"
          value={title}
          onChange={(e) => updateAttributes({ title: e.target.value })}
          placeholder="Chart title…"
          spellCheck={false}
        />
        <button type="button" className="diagram-edit-btn" onClick={() => setEditing((v) => !v)}>
          {editing ? 'preview' : 'edit'}
        </button>
      </div>
      {editing ? (
        <div className="diagram-editor-area">
          <textarea
            className="diagram-textarea"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`flowchart LR\n  A --> B --> C`}
            rows={6}
            spellCheck={false}
          />
          <button type="button" className="diagram-render-btn" onClick={commit}>
            Render ↵
          </button>
        </div>
      ) : (
        <div
          className="diagram-preview"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted mermaid SVG output
          dangerouslySetInnerHTML={{ __html: svg ?? '' }}
          onClick={() => setEditing(true)}
          title="Click to edit"
        />
      )}
      {error && <p className="diagram-error">{error}</p>}
    </NodeViewWrapper>
  )
}

const DiagramNode = SharedDiagramNode.extend({
  addNodeView() { return ReactNodeViewRenderer(DiagramNodeView) },
})

/* ── Doodle (freehand sketch) node ──────────────────────────────── */

const DoodleNodeView = ({ node, updateAttributes, selected }: NodeViewProps) => {
  const { dataUrl, title } = node.attrs as { dataUrl: string; title: string }
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [drawing, setDrawing] = useState(false)
  const [isEditing, setIsEditing] = useState(!dataUrl)
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen')
  const [strokeWidth, setStrokeWidth] = useState(2)
  const lastPos = useRef<{ x: number; y: number } | null>(null)

  // Restore saved drawing when entering edit mode
  useEffect(() => {
    if (!isEditing || !canvasRef.current) return
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    if (dataUrl) {
      const img = new Image()
      img.onload = () => ctx.drawImage(img, 0, 0)
      img.src = dataUrl
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [isEditing, dataUrl])

  const getPos = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / rect.width
    const scaleY = canvas.height / rect.height
    if ('touches' in e) {
      const t = e.touches[0]
      return { x: (t.clientX - rect.left) * scaleX, y: (t.clientY - rect.top) * scaleY }
    }
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY }
  }

  const startDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    setDrawing(true)
    lastPos.current = getPos(e)
  }

  const doDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    if (!drawing || !canvasRef.current) return
    const ctx = canvasRef.current.getContext('2d')!
    const pos = getPos(e)
    ctx.beginPath()
    ctx.moveTo(lastPos.current!.x, lastPos.current!.y)
    ctx.lineTo(pos.x, pos.y)
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out'
      ctx.strokeStyle = 'rgba(0,0,0,1)'
      ctx.lineWidth = strokeWidth * 6
    } else {
      ctx.globalCompositeOperation = 'source-over'
      ctx.strokeStyle = '#111'
      ctx.lineWidth = strokeWidth
    }
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.stroke()
    lastPos.current = pos
  }

  const endDraw = () => { setDrawing(false); lastPos.current = null }

  const clearCanvas = () => {
    if (!canvasRef.current) return
    canvasRef.current.getContext('2d')!.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height)
  }

  const saveSketch = () => {
    if (!canvasRef.current) return
    updateAttributes({ dataUrl: canvasRef.current.toDataURL('image/png') })
    setIsEditing(false)
  }

  return (
    <NodeViewWrapper as="div" className={`doodle-block${selected ? ' doodle-selected' : ''}`} contentEditable={false}>
      <div className="doodle-toolbar">
        <input
          className="doodle-title-input"
          value={title}
          onChange={(e) => updateAttributes({ title: e.target.value })}
          placeholder="Sketch title…"
          spellCheck={false}
        />
        {isEditing ? (
          <>
            <button type="button" className={`doodle-tool-btn${tool === 'pen' ? ' active' : ''}`} onClick={() => setTool('pen')}>pen</button>
            <button type="button" className={`doodle-tool-btn${tool === 'eraser' ? ' active' : ''}`} onClick={() => setTool('eraser')}>erase</button>
            <input
              type="range" min={1} max={12} value={strokeWidth}
              onChange={(e) => setStrokeWidth(Number(e.target.value))}
              className="doodle-size-slider"
              title="Stroke width"
            />
            <button type="button" className="doodle-clear-btn" onClick={clearCanvas}>clear</button>
            <button type="button" className="doodle-save-btn" onClick={saveSketch}>done ↵</button>
          </>
        ) : (
          <button type="button" className="doodle-edit-btn" onClick={() => setIsEditing(true)}>edit</button>
        )}
      </div>

      {isEditing ? (
        <canvas
          ref={canvasRef}
          className="doodle-canvas"
          width={680}
          height={320}
          onMouseDown={startDraw}
          onMouseMove={doDraw}
          onMouseUp={endDraw}
          onMouseLeave={endDraw}
          onTouchStart={startDraw}
          onTouchMove={doDraw}
          onTouchEnd={endDraw}
          style={{ cursor: tool === 'eraser' ? 'cell' : 'crosshair' }}
        />
      ) : dataUrl ? (
        <img
          src={dataUrl}
          alt={title || 'Sketch'}
          className="doodle-preview"
          onClick={() => setIsEditing(true)}
          title="Click to edit"
        />
      ) : (
        <div className="doodle-empty" onClick={() => setIsEditing(true)}>Click to draw</div>
      )}
    </NodeViewWrapper>
  )
}

const DoodleNode = SharedDoodleNode.extend({
  addNodeView() { return ReactNodeViewRenderer(DoodleNodeView) },
})

/* ── Calculator node ─────────────────────────────────────────────── */

const CalcNodeView = ({ deleteNode }: NodeViewProps) => {
  const [display, setDisplay] = useState('0')
  const [expr, setExpr] = useState('')
  const [hasResult, setHasResult] = useState(false)
  const [focused, setFocused] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  const press = (val: string) => {
    if (hasResult && /[0-9.]/.test(val)) {
      setExpr(val); setDisplay(val); setHasResult(false); return
    }
    if (hasResult) setHasResult(false)

    if (val === '=') {
      try {
        const safe = expr.replace(/[^0-9+\-*/.() ]/g, '')
        // biome-ignore lint/security/noGlobalEval: calculator expression, input sanitised
        const result = Function(`'use strict'; return (${safe})`)() as number
        const str = Number.isFinite(result) ? String(parseFloat(result.toFixed(10))) : 'Error'
        setDisplay(str); setExpr(str); setHasResult(true)
      } catch {
        setDisplay('Error'); setExpr(''); setHasResult(true)
      }
      return
    }
    if (val === 'C') { setExpr(''); setDisplay('0'); setHasResult(false); return }
    if (val === '⌫') {
      const next = expr.slice(0, -1) || '0'
      setExpr(expr.slice(0, -1)); setDisplay(next); return
    }
    const next = expr === '0' && /[0-9]/.test(val) ? val : expr + val
    setExpr(next); setDisplay(next)
  }

  // Keyboard handler — mirrors the button grid
  const handleKeyDown = (e: React.KeyboardEvent) => {
    const map: Record<string, string> = {
      'Enter': '=', 'Return': '=',
      'Backspace': '⌫', 'Delete': '⌫',
      'Escape': 'C',
    }
    const k = map[e.key] ?? e.key
    if (/^[0-9+\-*/.()%]$/.test(k) || ['=', '⌫', 'C'].includes(k)) {
      e.preventDefault()
      e.stopPropagation()    // prevent ProseMirror from consuming the key
      press(k)
    }
  }

  const rows = [
    ['C', '⌫', '%', '÷'],
    ['7', '8', '9', '×'],
    ['4', '5', '6', '−'],
    ['1', '2', '3', '+'],
    ['0', '.', '='],
  ]

  const toOp = (k: string) => ({ '÷': '/', '×': '*', '−': '-', '%': '%' }[k] ?? k)

  return (
    <NodeViewWrapper
      as="div"
      className={`calc-block${focused ? ' calc-block--focused' : ''}`}
      contentEditable={false}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: calculator needs focus for keyboard input
      tabIndex={0}
      ref={wrapRef}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={handleKeyDown}
      onMouseDown={(e: React.MouseEvent) => {
        e.preventDefault()  // stop ProseMirror text-selection
        wrapRef.current?.focus()
      }}
    >
      <div className="calc-header">
        <span className="calc-label">calc</span>
        <button type="button" className="calc-close" onClick={deleteNode} title="Remove">✕</button>
      </div>
      <div className="calc-display">{display}</div>
      <div className="calc-keys">
        {rows.map((row, ri) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static calculator layout
          <div key={ri} className="calc-row">
            {row.map((k) => (
              <button
                key={k}
                type="button"
                className={`calc-key${k === '=' ? ' calc-key--eq' : ''}${['C', '⌫'].includes(k) ? ' calc-key--fn' : ''}${['÷','×','−','+','%'].includes(k) ? ' calc-key--op' : ''}`}
                onClick={() => press(toOp(k))}
              >
                {k}
              </button>
            ))}
          </div>
        ))}
      </div>
    </NodeViewWrapper>
  )
}

const CalcNode = SharedCalcNode.extend({
  addNodeView() { return ReactNodeViewRenderer(CalcNodeView) },
})

/* ── Image node ──────────────────────────────────────────────────── */

const ImageNodeView = ({ node, updateAttributes, deleteNode }: NodeViewProps) => {
  const { src, alt, width } = node.attrs as { src: string; alt: string; width: number | null }
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState(false)

  // Drag-to-resize: track mouse on the resize handle
  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startW = wrapperRef.current?.offsetWidth ?? 400

    const onMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX
      const newW = Math.max(80, Math.min(startW + delta, 860))
      updateAttributes({ width: Math.round(newW) })
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [updateAttributes])

  const imgStyle: React.CSSProperties = {
    width: width ? `${width}px` : '100%',
    maxWidth: '100%',
    display: 'block',
  }

  return (
    <NodeViewWrapper as="div" className="image-block" contentEditable={false}>
      <div
        ref={wrapperRef}
        className={`image-block-inner${hovered ? ' image-hovered' : ''}`}
        style={{ display: 'inline-block', position: 'relative', maxWidth: '100%', width: width ? `${width}px` : undefined }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <img src={src} alt={alt || ''} style={imgStyle} draggable={false} />
        {hovered && (
          <>
            <button
              type="button"
              className="image-delete-btn"
              onClick={deleteNode}
              title="Remove image"
            >✕</button>
            <div
              className="image-resize-handle"
              title="Drag to resize"
              onMouseDown={startResize}
            />
          </>
        )}
      </div>
    </NodeViewWrapper>
  )
}

const ImageNode = SharedImageNode.extend({
  addNodeView() { return ReactNodeViewRenderer(ImageNodeView) },
})

/* ── PDF attachment node ─────────────────────────────────────────── */

const PdfNodeView = ({ node, deleteNode }: NodeViewProps) => {
  const { filename, dataUrl, size } = node.attrs as { filename: string; dataUrl: string; size: number }
  const [open, setOpen] = useState(false)
  // Convert data URL to object URL once for performance (avoids huge inline src strings)
  const objectUrl = useRef<string | null>(null)

  const getObjectUrl = () => {
    if (objectUrl.current) return objectUrl.current
    try {
      const base64 = dataUrl.split(',')[1]
      const binary = atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      const blob = new Blob([bytes], { type: 'application/pdf' })
      objectUrl.current = URL.createObjectURL(blob)
      return objectUrl.current
    } catch {
      return dataUrl
    }
  }

  const fmt = (bytes: number) =>
    bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`

  return (
    <NodeViewWrapper as="div" className="pdf-block" contentEditable={false}>
      {/* Header card */}
      <div className="pdf-block-header">
        <button
          type="button"
          className="pdf-toggle-btn"
          onClick={() => setOpen((v) => !v)}
          title={open ? 'Collapse PDF' : 'View PDF inline'}
        >
          <span className="pdf-icon">PDF</span>
          <span className="pdf-filename">{filename}</span>
          <span className="pdf-size">{fmt(size)}</span>
          <span className="pdf-chevron">{open ? '▲' : '▼'}</span>
        </button>
        <button type="button" className="pdf-delete-btn" onClick={deleteNode} title="Remove">✕</button>
      </div>

      {/* Inline PDF viewer */}
      {open && (
        <div className="pdf-viewer-wrap">
          <object
            data={getObjectUrl()}
            type="application/pdf"
            width="100%"
            height="600"
            className="pdf-embed-object"
          >
            {/* Fallback if the browser can't render inline */}
            <p className="pdf-fallback">
              Your browser can't display PDFs inline.{' '}
              <a href={getObjectUrl()} download={filename}>Download the file</a>.
            </p>
          </object>
        </div>
      )}
    </NodeViewWrapper>
  )
}

const PdfNode = SharedPdfNode.extend({
  addNodeView() { return ReactNodeViewRenderer(PdfNodeView) },
})

/* ── Jira link detection ─────────────────────────────────────────── */

// Regex that matches any Jira browse URL: .../browse/LM-1234
const JIRA_URL_RE = /https?:\/\/[^/\s]+\/browse\/([A-Z]+-\d+)/g

type JiraChip = {
  key: string
  summary: string
  status: string
  statusCategory: string
  url: string
  loading?: boolean
  error?: string
}

// Session cache so we don't re-fetch the same ticket
const jiraChipCache = new Map<string, JiraChip>()

async function fetchJiraChip(url: string, key: string): Promise<JiraChip> {
  if (jiraChipCache.has(key)) return jiraChipCache.get(key)!

  const rawSettings = localStorage.getItem('bilo-ai-runtime-settings')
  if (!rawSettings) {
    return { key, summary: '', status: '', statusCategory: 'todo', url, error: 'No Jira settings — configure in Settings → Jira' }
  }

  let s: Record<string, string>
  try { s = JSON.parse(rawSettings) } catch { return { key, summary: '', status: '', statusCategory: 'todo', url, error: 'Invalid settings' } }

  if (!s.jiraBaseUrl || !s.jiraEmail || !s.jiraApiToken) {
    return { key, summary: '', status: '', statusCategory: 'todo', url, error: 'Fill in Settings → Jira (base URL, email, token)' }
  }

  try {

    const result = await invoke<JiraChip>('fetch_jira_ticket', {
      baseUrl: s.jiraBaseUrl,
      email: s.jiraEmail,
      apiToken: s.jiraApiToken,
      ticketKey: key,
      ticketUrl: url,
    })
    jiraChipCache.set(key, result)
    return result
  } catch (e) {
    return { key, summary: '', status: '', statusCategory: 'todo', url, error: String(e) }
  }
}

/**
 * Text from `pos` to the end of the text block that holds it, which is all the
 * insertion planner needs to look at. `''` when `pos` is not inside a text
 * block (nothing follows within a block, so a separator is due).
 *
 * Inline leaves — another Jira_Chip, an image — come back as U+FFFC, a
 * non-whitespace character, so chip-followed-by-chip still gets its separator.
 */
const textAfterPos = (doc: ProseMirrorNode, pos: number): string => {
  const $pos = doc.resolve(pos)
  if (!$pos.parent.isTextblock) return ''
  return $pos.parent.textBetween($pos.parentOffset, $pos.parent.content.size, undefined, '\uFFFC')
}

/* ── Jira inline node ────────────────────────────────────────────── */

const JiraTicketNodeView = ({ node }: NodeViewProps) => {
  const { ticketKey, summary, status, statusCategory, url } = node.attrs as {
    ticketKey: string; summary: string; status: string; statusCategory: string; url: string
  }

  const dotColor = statusCategory === 'done' ? '#22c55e' : statusCategory === 'inProgress' ? '#f59e0b' : '#6b7280'

  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      <span
        className={`jira-inline-chip jira-cat-${statusCategory}`}
        role="link"
        tabIndex={0}
        title={`Click to open ${ticketKey} in Jira`}
        onClick={() => openUrl(url)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openUrl(url) }}
      >
        <span className="jira-ic-dot" style={{ background: dotColor }} />
        <span className="jira-ic-key">{ticketKey}</span>
        {summary && <span className="jira-ic-summary">{summary}</span>}
        {status && <span className="jira-ic-status">{status}</span>}
      </span>
    </NodeViewWrapper>
  )
}

const JiraTicketNode = SharedJiraTicketNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(JiraTicketNodeView)
  },
})

/**
 * Read the Backspace context off a ProseMirror selection: the character behind
 * the caret and whether a Jira_Chip sits behind the caret or behind that
 * character. All the editor-shaped work; the decision itself lives in
 * `planJiraBackspace`.
 *
 * `ResolvedPos.nodeBefore` returns only the part of a text node that precedes
 * the position, so a chip followed by more than one character of text reports
 * that text, never the chip.
 */
const jiraBackspaceContextAt = (state: EditorState): JiraBackspaceContext => {
  const { selection } = state
  const { $from, empty } = selection
  const base: JiraBackspaceContext = {
    caretPos: $from.pos,
    selectionEmpty: empty,
    charBefore: null,
    chipBeforeCaret: false,
    chipBeforeChar: false,
    chipSize: JIRA_NODE_SIZE,
  }
  if (!empty || !$from.parent.isTextblock) return base

  const before = $from.nodeBefore
  if (!before) return base

  // An inline atom directly behind the caret: the C14 case when it is a chip.
  if (!before.isText) {
    return {
      ...base,
      chipBeforeCaret: before.type.name === JiraTicketNode.name,
      chipSize: before.nodeSize,
    }
  }

  const text = before.text ?? ''
  if (text.length === 0) return base
  const charBefore = text.slice(-1)
  const beforeChar = state.doc.resolve($from.pos - charBefore.length).nodeBefore
  return {
    ...base,
    charBefore,
    chipBeforeChar: beforeChar?.type.name === JiraTicketNode.name,
    chipSize: beforeChar?.nodeSize ?? JIRA_NODE_SIZE,
  }
}

/**
 * Backspace around a Jira_Chip.
 *
 * Two keystrokes the editor otherwise gets wrong: the separator has to go on
 * its own, leaving the node and its attributes alone (R1 C13), and the chip
 * itself has to go whole in one action rather than being selected and waiting
 * for a second press, which is what ProseMirror's `selectNodeBackward` does to
 * an inline atom (R1 C14). Each runs as a single transaction, so one undo
 * restores it.
 *
 * Priority sits above StarterKit's so this keymap is consulted first; it
 * returns false for every other caret position, leaving default handling.
 *
 * Requirements: 1.13, 1.14
 */
const JiraChipBackspace = Extension.create({
  name: 'jiraChipBackspace',
  priority: 1000,

  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        const plan = planJiraBackspace(jiraBackspaceContextAt(editor.state))
        if (plan.from === null || plan.to === null || plan.caretPos === null) return false
        return editor
          .chain()
          .deleteRange({ from: plan.from, to: plan.to })
          .setTextSelection(plan.caretPos)
          .run()
      },
    }
  },
})

/* ── Slash command definitions ─────────────────────────────────── */

type SlashCommand = {
  label: string
  description: string
  advanced?: true
  command: (editor: Editor, range: { from: number; to: number }) => void
}

const buildCommands = (
  onJiraTrigger?: (insertPos: number, position: { top: number; left: number }) => void,
): SlashCommand[] => [
  {
    label: '/h1',
    description: 'Large heading',
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run(),
  },
  {
    label: '/h2',
    description: 'Medium heading',
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run(),
  },
  {
    label: '/h3',
    description: 'Small heading',
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run(),
  },
  {
    label: '/list',
    description: 'Bullet list',
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    label: '/ordered',
    description: 'Numbered list',
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    label: '/todo',
    description: 'Task / checklist',
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    label: '/table',
    description: 'Insert 3×3 table',
    advanced: true,
    command: (editor, range) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run(),
  },
  {
    label: '/code',
    description: 'Code block',
    advanced: true,
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    label: '/divider',
    description: 'Horizontal rule',
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
  {
    label: '/quote',
    description: 'Blockquote',
    command: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    label: '/log',
    description: 'Dated log entry — shows on calendar',
    command: (editor, range) => {
      editor.chain().focus().deleteRange(range).insertContent({
        type: 'logBlock',
        attrs: { date: todayIso() },
        content: [{ type: 'paragraph' }],
      }).run()
    },
  },
  {
    label: '/diagram',
    description: 'Insert a Mermaid diagram block',
    advanced: true,
    command: (editor, range) => {
      editor.chain().focus().deleteRange(range).insertContent({
        type: 'diagram',
        attrs: { code: '' },
      }).run()
    },
  },
  {
    label: '/calculate',
    description: 'Insert an inline calculator',
    advanced: true,
    command: (editor, range) => {
      editor.chain().focus().deleteRange(range).insertContent({ type: 'calculator' }).run()
    },
  },
  {
    label: '/doodle',
    description: 'Insert a freehand sketch canvas',
    advanced: true,
    command: (editor, range) => {
      editor.chain().focus().deleteRange(range).insertContent({
        type: 'doodle',
        attrs: { dataUrl: '', title: '' },
      }).run()
    },
  },
  {
    label: '/image',
    description: 'Insert image (from file picker)',
    advanced: true,
    command: (editor, range) => {
      editor.chain().focus().deleteRange(range).run()
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/*'
      input.onchange = () => {
        const file = input.files?.[0]
        if (!file) return
        const reader = new FileReader()
        reader.onload = () => {
          editor.chain().focus().insertContent({
            type: 'image',
            attrs: { src: reader.result as string, alt: file.name },
          }).run()
        }
        reader.readAsDataURL(file)
      }
      input.click()
    },
  },
  {
    label: '/pdf',
    description: 'Attach a PDF file',
    advanced: true,
    command: (editor, range) => {
      editor.chain().focus().deleteRange(range).run()
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'application/pdf'
      input.onchange = () => {
        const file = input.files?.[0]
        if (!file) return
        const reader = new FileReader()
        reader.onload = () => {
          editor.chain().focus().insertContent({
            type: 'pdfAttachment',
            attrs: { filename: file.name, dataUrl: reader.result as string, size: file.size },
          }).run()
        }
        reader.readAsDataURL(file)
      }
      input.click()
    },
  },
  {
    // Requirement 7 criteria 10, 11: exactly one slash entry about the
    // agent, stating that it works through MCP_Tools. Selecting it displays
    // the statement, makes no request, and leaves the Note body unchanged —
    // the slash-command text (the `/` plus query) is removed as part of
    // closing the menu as usual, but no new content is inserted, so the body
    // is byte-identical to what it held before the slash menu opened.
    label: '/agent',
    description: 'Your connected agent organises and answers questions through MCP tools',
    command: (_editor: Editor, range: { from: number; to: number }) => {
      _editor.chain().focus().deleteRange(range).run()
      // EditorPane shows the statement in an in-editor notice bar
      // (app-polish 5.2) instead of a native window.alert.
      window.dispatchEvent(new CustomEvent(AGENT_INFO_EVENT))
    },
  },
  ...(onJiraTrigger
    ? [
        {
          label: '/jira',
          description: 'Embed a Jira ticket inline',
          command: (editor: Editor, range: { from: number; to: number }) => {
            editor.chain().focus().deleteRange(range).run()
            const coords = editor.view.coordsAtPos(range.from)
            onJiraTrigger(range.from, { top: coords.bottom + 8, left: coords.left })
          },
        },
      ]
    : []),
]

/* ── Bubble toolbar (floating on text selection) ─────────────────── */

type EnhanceContext = { text: string; from: number; to: number }

type AIBubbleToolbarProps = {
  editor: Editor | null
}

const BUBBLE_H = 36

const AIBubbleToolbar = ({ editor }: AIBubbleToolbarProps) => {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null)
  const [ctx, setCtx] = useState<EnhanceContext | null>(null)
  const [linkMode, setLinkMode] = useState(false)
  const [linkVal, setLinkVal] = useState('')
  const linkInputRef = useRef<HTMLInputElement>(null)
  const linkModeRef = useRef(false)

  // Keep ref in sync so the blur handler (closure) can read the latest value
  useEffect(() => { linkModeRef.current = linkMode }, [linkMode])

  useEffect(() => {
    if (!editor) return

    const update = () => {
      const { from, to, empty } = editor.state.selection
      if (empty || from === to) {
        // Don't collapse toolbar if the link input has focus
        if (!linkModeRef.current) {
          setCoords(null)
          setCtx(null)
        }
        return
      }
      try {
        const text = editor.state.doc.textBetween(from, to, ' ').trim()
        if (!text) { if (!linkModeRef.current) { setCoords(null); setCtx(null) } return }

        const startC = editor.view.coordsAtPos(from)
        const endC   = editor.view.coordsAtPos(to)

        const midX = (startC.left + endC.left) / 2
        const toolbarW = 320
        const clampedLeft = Math.max(toolbarW / 2 + 8, Math.min(midX, window.innerWidth - toolbarW / 2 - 8))

        const wantTop = startC.top - BUBBLE_H - 8
        const top = wantTop < 8 ? endC.bottom + 8 : wantTop

        setCoords({ top, left: clampedLeft })
        setCtx({ text, from, to })
      } catch {
        if (!linkModeRef.current) { setCoords(null); setCtx(null) }
      }
    }

    const onBlur = () => {
      // If link input is open, keep toolbar alive — it needs focus
      if (linkModeRef.current) return
      setCoords(null)
      setCtx(null)
      setLinkMode(false)
    }

    editor.on('selectionUpdate', update)
    editor.on('blur', onBlur)
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('blur', onBlur)
    }
  }, [editor])

  useEffect(() => {
    if (linkMode) {
      const existing = editor?.getAttributes('link').href ?? ''
      setLinkVal(existing)
      setTimeout(() => linkInputRef.current?.focus(), 30)
    }
  }, [linkMode, editor])

  if (!coords || !ctx) return null

  const isBold   = editor?.isActive('bold')   ?? false
  const isItalic = editor?.isActive('italic') ?? false
  const isStrike = editor?.isActive('strike') ?? false
  const isCode   = editor?.isActive('code')   ?? false
  const isMark   = editor?.isActive('highlight') ?? false
  const isLink   = editor?.isActive('link')   ?? false

  const applyLink = () => {
    if (!editor) return
    const url = linkVal.trim()
    if (!url) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href: url.startsWith('http') ? url : `https://${url}` }).run()
    }
    setLinkMode(false)
  }

  return (
    <div
      className="bubble-toolbar"
      style={{ position: 'fixed', top: coords.top, left: coords.left, transform: 'translateX(-50%)', zIndex: 200 }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {linkMode ? (
        <div className="bubble-link-row">
          <span className="bubble-link-label">↗</span>
          <input
            ref={linkInputRef}
            className="bubble-link-input"
            placeholder="https://…"
            value={linkVal}
            onChange={(e) => setLinkVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); applyLink() }
              if (e.key === 'Escape') { setLinkMode(false); editor?.commands.focus() }
            }}
            onBlur={(e) => {
              // If focus moves outside the toolbar entirely, close everything
              const toolbar = e.currentTarget.closest('.bubble-toolbar')
              if (toolbar && e.relatedTarget && toolbar.contains(e.relatedTarget as Element)) return
              // Small delay so clicks on Apply/Remove register first
              setTimeout(() => { setLinkMode(false); setCoords(null); setCtx(null) }, 150)
            }}
          />
          <button type="button" className="bubble-link-confirm" title="Apply (Enter)" onClick={applyLink}>Apply</button>
          {isLink && (
            <button
              type="button"
              className="bubble-link-remove"
              title="Remove link"
              onClick={() => { editor?.chain().focus().unsetLink().run(); setLinkMode(false) }}
            >Remove</button>
          )}
        </div>
      ) : (
        <>
          <button type="button" className={`bubble-btn${isBold   ? ' active' : ''}`} onClick={() => editor?.chain().focus().toggleBold().run()}   title="Bold (⌘B)"><b>B</b></button>
          <button type="button" className={`bubble-btn${isItalic ? ' active' : ''}`} onClick={() => editor?.chain().focus().toggleItalic().run()} title="Italic (⌘I)"><i>I</i></button>
          <button type="button" className={`bubble-btn${isStrike ? ' active' : ''}`} onClick={() => editor?.chain().focus().toggleStrike().run()} title="Strikethrough"><s>S</s></button>
          <button type="button" className={`bubble-btn${isCode   ? ' active' : ''}`} onClick={() => editor?.chain().focus().toggleCode().run()}   title="Inline code"><code>`</code></button>
          <button type="button" className={`bubble-btn bubble-btn-mark${isMark ? ' active' : ''}`} onClick={() => editor?.chain().focus().toggleHighlight().run()} title="Highlight">▲</button>
          <div className="bubble-divider" />
          <button type="button" className={`bubble-btn bubble-btn-link${isLink ? ' active' : ''}`} onClick={() => setLinkMode(true)} title="Add link">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
            </svg>
          </button>
        </>
      )}
    </div>
  )
}

/* ── Table toolbar (appears when cursor is inside a table) ──────── */

const TableToolbar = ({ editor }: { editor: Editor | null }) => {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null)

  useEffect(() => {
    if (!editor) return

    const update = () => {
      const inTable = editor.isActive('table')
      if (!inTable) { setCoords(null); return }

      // Position above the table DOM node
      try {
        const { from } = editor.state.selection
        const domNode = editor.view.domAtPos(from).node as HTMLElement
        const tableEl = domNode.nodeType === 1
          ? (domNode as HTMLElement).closest('table') ?? (domNode as HTMLElement)
          : (domNode.parentElement?.closest('table') ?? domNode.parentElement)

        if (!tableEl) { setCoords(null); return }
        const rect = tableEl.getBoundingClientRect()
        const TOOLBAR_H = 32
        const top = Math.max(8, rect.top - TOOLBAR_H - 6)
        const left = rect.left + rect.width / 2
        setCoords({ top, left })
      } catch {
        setCoords(null)
      }
    }

    editor.on('selectionUpdate', update)
    editor.on('transaction', update)
    editor.on('blur', () => setCoords(null))
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('transaction', update)
    }
  }, [editor])

  if (!coords || !editor) return null

  const btn = (label: string, title: string, action: () => void, danger = false) => (
    <button
      key={title}
      type="button"
      className={`tbl-btn${danger ? ' tbl-btn-danger' : ''}`}
      title={title}
      onMouseDown={(e) => { e.preventDefault(); action() }}
    >{label}</button>
  )

  return (
    <div
      className="table-toolbar"
      style={{ position: 'fixed', top: coords.top, left: coords.left, transform: 'translateX(-50%)', zIndex: 200 }}
    >
      <span className="tbl-group-label">Col</span>
      {btn('+◀', 'Add column before', () => editor.chain().focus().addColumnBefore().run())}
      {btn('+▶', 'Add column after',  () => editor.chain().focus().addColumnAfter().run())}
      {btn('✕', 'Delete column',       () => editor.chain().focus().deleteColumn().run(), true)}
      <div className="tbl-divider" />
      <span className="tbl-group-label">Row</span>
      {btn('+▲', 'Add row before', () => editor.chain().focus().addRowBefore().run())}
      {btn('+▼', 'Add row after',  () => editor.chain().focus().addRowAfter().run())}
      {btn('✕', 'Delete row',       () => editor.chain().focus().deleteRow().run(), true)}
      <div className="tbl-divider" />
      {btn('⌫ table', 'Delete whole table', () => editor.chain().focus().deleteTable().run(), true)}
    </div>
  )
}

/* ── Slash command Tiptap extension ────────────────────────────── */

type SlashMenuProps = {
  open: boolean
  query: string
  position: { top: number; left: number }
  items: SlashCommand[]
  selectedIndex: number
  onSelect: (cmd: SlashCommand) => void
}

type SlashCallbacks = {
  onStart: (items: SlashCommand[], position: DOMRect | null, query: string, props: unknown) => void
  onUpdate: (items: SlashCommand[], position: DOMRect | null, query: string, props: unknown) => void
  onExit: () => void
  onKeyDown: (event: KeyboardEvent) => boolean
}

/**
 * Returns {top, left} for a floating menu anchored to a caret DOMRect, via
 * the shared Overlay_Surface containment helper (R1 C18). The menu's size
 * is estimated ahead of its own render (its `min-width` and CSS
 * `max-height`), since the DOM node does not exist yet at open time; this
 * mirrors the estimate the caller already made before this helper existed.
 */
function menuPosition(
  rect: DOMRect,
  menuSize: OverlaySize = { width: 220, height: 296 },
  gap = 6,
): { top: number; left: number } {
  const anchor: Rect = {
    top: rect.top,
    left: rect.left,
    right: rect.left,
    bottom: rect.bottom,
    width: 0,
    height: rect.height,
  }
  const windowSize = { width: window.innerWidth, height: window.innerHeight }
  return computeOverlayPlacement(anchor, menuSize, windowSize, { gap })
}

const slashPluginKey = new PluginKey('slashCommands')

function makeSlashExtension(callbacksRef: React.MutableRefObject<SlashCallbacks>, commands: SlashCommand[]) {
  return Extension.create({
    name: 'slashCommands',
    addProseMirrorPlugins() {
      return [
        Suggestion({
          pluginKey: slashPluginKey,
          editor: this.editor,
          char: '/',
          allowSpaces: false,
          startOfLine: false,
          items: ({ query }: { query: string }) => {
            const q = query.toLowerCase()
            return commands.filter(
              (c) =>
                c.label.toLowerCase().includes(q) ||
                c.description.toLowerCase().includes(q),
            )
          },
          render: () => ({
            onStart: (props: SuggestionProps<SlashCommand>) => {
              callbacksRef.current.onStart(
                props.items,
                props.clientRect?.() ?? null,
                props.query,
                props,
              )
            },
            onUpdate: (props: SuggestionProps<SlashCommand>) => {
              callbacksRef.current.onUpdate(
                props.items,
                props.clientRect?.() ?? null,
                props.query,
                props,
              )
            },
            onKeyDown: ({ event }: { event: KeyboardEvent }) =>
              callbacksRef.current.onKeyDown(event),
            onExit: () => callbacksRef.current.onExit(),
          }),
          command: ({
            editor,
            range,
            props,
          }: {
            editor: Editor
            range: { from: number; to: number }
            props: SlashCommand
          }) => {
            props.command(editor, range)
          },
        }),
      ]
    },
  })
}

/* ── @ Reminder Tiptap extension ───────────────────────────────── */

/** A date preset or sentinel for the custom picker */
type AtOption = {
  label: string          // display label
  sublabel?: string      // secondary info e.g. "9:00 AM"
  getDate?: () => Date   // undefined means "Custom…"
  isCustom?: true
}

const nextWeekday = (weekday: number): Date => {
  const d = new Date()
  const diff = (weekday - d.getDay() + 7) % 7 || 7
  d.setDate(d.getDate() + diff)
  d.setHours(9, 0, 0, 0)
  return d
}

const AT_OPTIONS: AtOption[] = [
  {
    label: 'Today',
    sublabel: '5:00 PM',
    getDate: () => { const d = new Date(); d.setHours(17, 0, 0, 0); return d },
  },
  {
    label: 'Tomorrow',
    sublabel: '9:00 AM',
    getDate: () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d },
  },
  {
    label: 'This Friday',
    sublabel: '9:00 AM',
    getDate: () => nextWeekday(5),
  },
  {
    label: 'Next Monday',
    sublabel: '9:00 AM',
    getDate: () => nextWeekday(1),
  },
  {
    label: 'Pick date & time…',
    isCustom: true,
  },
]

const formatReminderBadge = (d: Date): string => {
  const today = new Date()
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)
  const isToday = d.toDateString() === today.toDateString()
  const isTomorrow = d.toDateString() === tomorrow.toDateString()
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (isToday) return `Today ${time}`
  if (isTomorrow) return `Tomorrow ${time}`
  const differentYear = d.getFullYear() !== today.getFullYear()
  const dateStr = d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(differentYear ? { year: 'numeric' } : {}),
  })
  return `${dateStr} ${time}`
}

const atPluginKey = new PluginKey('atReminder')

type AtMenuState = {
  open: boolean
  query: string
  position: { top: number; left: number }
  commandProps: unknown
}

type AtCallbacks = {
  onStart: (position: DOMRect | null, query: string, props: unknown) => void
  onUpdate: (position: DOMRect | null, query: string) => void
  onExit: () => void
  onKeyDown: (event: KeyboardEvent) => boolean
}

function makeAtExtension(
  callbacksRef: React.MutableRefObject<AtCallbacks>,
  onReminder: (title: string, date: Date) => void,
  onCustomReminder: (range: { from: number; to: number }, position: { top: number; left: number }, lineText: string) => void,
) {
  return Extension.create({
    name: 'atReminder',
    addProseMirrorPlugins() {
      return [
        Suggestion({
          pluginKey: atPluginKey,
          editor: this.editor,
          char: '@',
          allowSpaces: false,
          items: ({ query }: { query: string }) => {
            const q = query.toLowerCase()
            return AT_OPTIONS.filter((o) => o.label.toLowerCase().startsWith(q) || q === '')
          },
          render: () => ({
            onStart: (props: SuggestionProps<AtOption>) => {
              callbacksRef.current.onStart(props.clientRect?.() ?? null, props.query, props)
            },
            onUpdate: (props: SuggestionProps<AtOption>) => {
              callbacksRef.current.onUpdate(props.clientRect?.() ?? null, props.query)
            },
            onKeyDown: ({ event }: { event: KeyboardEvent }) => callbacksRef.current.onKeyDown(event),
            onExit: () => callbacksRef.current.onExit(),
          }),
          command: ({
            editor,
            range,
            props,
          }: {
            editor: Editor
            range: { from: number; to: number }
            props: AtOption
          }) => {
            if (props.isCustom) {
              // Delete the @text and open the custom date picker
              editor.chain().focus().deleteRange(range).run()
              const coords = editor.view.coordsAtPos(range.from)
              const resolvedPos = editor.state.doc.resolve(range.from)
              const lineText = resolvedPos.node().textContent
              onCustomReminder(
                { from: range.from, to: range.from },
                { top: coords.bottom + 8, left: coords.left },
                lineText,
              )
              return
            }
            const date = props.getDate!()
            const badgeLabel = `@${formatReminderBadge(date)}`
            editor
              .chain()
              .focus()
              .deleteRange(range)
              .insertContent(`<span data-reminder="true" class="reminder-badge" data-date="${date.toISOString()}">${badgeLabel}</span>\u00A0`)
              .run()
            const resolvedPos = editor.state.doc.resolve(range.from)
            const lineText = resolvedPos.node().textContent
            onReminder(lineText || badgeLabel, date)
          },
        }),
      ]
    },
  })
}

/* ── Slash menu React component ────────────────────────────────── */

const SlashMenu = ({ open, position, items, selectedIndex, onSelect, query }: SlashMenuProps) => {
  if (!open || items.length === 0) return null

  const isFiltering = query.length > 0
  const basic = items.filter((i) => !i.advanced)
  const advanced = items.filter((i) => i.advanced)

  const renderItem = (item: SlashCommand, index: number) => (
    <button
      key={item.label}
      type="button"
      className={`slash-menu-item bilo-overlay-item bilo-overlay-item--divided ${index === selectedIndex ? 'selected' : ''}`}
      onMouseDown={(e) => {
        e.preventDefault()
        onSelect(item)
      }}
    >
      <span className="slash-menu-label">{item.label}</span>
      <span className="slash-menu-desc">{item.description}</span>
    </button>
  )

  return (
    <div
      className="slash-menu bilo-overlay"
      style={{ position: 'fixed', top: position.top, left: position.left }}
    >
      {isFiltering
        ? items.map((item, index) => renderItem(item, index))
        : (
          <>
            {basic.map((item) => renderItem(item, items.indexOf(item)))}
            {advanced.length > 0 && (
              <>
                <div className="slash-menu-group-label">Advanced</div>
                {advanced.map((item) => renderItem(item, items.indexOf(item)))}
              </>
            )}
          </>
        )
      }
    </div>
  )
}

type AtMenuProps = {
  state: AtMenuState
  selectedIndex: number
  onSelect: (opt: AtOption) => void
}

const AtMenu = ({ state, selectedIndex, onSelect }: AtMenuProps) => {
  if (!state.open) return null
  const items = AT_OPTIONS.filter(
    (o) => o.label.toLowerCase().startsWith(state.query.toLowerCase()) || state.query === '',
  )
  if (!items.length) return null

  return (
    <div
      className="slash-menu at-menu bilo-overlay"
      style={{ position: 'fixed', top: state.position.top, left: state.position.left }}
    >
      {items.map((opt, index) => (
        <button
          key={opt.label}
          type="button"
          className={`slash-menu-item bilo-overlay-item bilo-overlay-item--divided ${index === selectedIndex ? 'selected' : ''}`}
          onMouseDown={(e) => { e.preventDefault(); onSelect(opt) }}
        >
          <span className="slash-menu-label">{opt.isCustom ? '🗓' : '⏰'} {opt.label}</span>
          {opt.sublabel && <span className="slash-menu-desc">{opt.sublabel}</span>}
        </button>
      ))}
    </div>
  )
}

/* ── Convert plain text ↔ HTML helpers ────────────────────────── */


/** Fired when the `/agent` slash entry is chosen; EditorPane shows the statement. */
export const AGENT_INFO_EVENT = 'bilo:agent-info'
/** The statement agent-native-notes criterion 7.11 requires the `/agent` entry to display. */
export const AGENT_INFO_STATEMENT =
  'The connected Agent performs note organisation and note questioning through the MCP tools.'
import { textToHtml } from './editorUtils'

/* ── Main TiptapEditor component ───────────────────────────────── */

type TiptapEditorProps = {
  content: string
  onChange: (html: string) => void
  disabled?: boolean
  editorRef?: React.MutableRefObject<Editor | null>
}

export const TiptapEditor = ({
  content,
  onChange,
  disabled = false,
  editorRef,
}: TiptapEditorProps) => {
  const [menuState, setMenuState] = useState<{
    open: boolean
    query: string
    position: { top: number; left: number }
    items: SlashCommand[]
    selectedIndex: number
    commandProps: unknown
  }>({
    open: false,
    query: '',
    position: { top: 0, left: 0 },
    items: [],
    selectedIndex: 0,
    commandProps: null,
  })

  const [atMenuState, setAtMenuState] = useState<AtMenuState>({
    open: false,
    query: '',
    position: { top: 0, left: 0 },
    commandProps: null,
  })
  const [atSelectedIndex, setAtSelectedIndex] = useState(0)

  // Stable ref so the paste handler (created once) can call the latest insertJiraNode
  const insertJiraNodeRef = useRef<(url: string, insertPos: number) => void>(() => {})

  // Jira URL input overlay state
  const [jiraInput, setJiraInput] = useState<{
    open: boolean
    position: { top: number; left: number }
    insertPos: number
    value: string
    loading: boolean
    error: string
  }>({ open: false, position: { top: 0, left: 0 }, insertPos: 0, value: '', loading: false, error: '' })
  const jiraInputRef = useRef<HTMLInputElement>(null)

  const handleJiraTrigger = useCallback((insertPos: number, position: { top: number; left: number }) => {
    setJiraInput({ open: true, position, insertPos, value: '', loading: false, error: '' })
    setTimeout(() => jiraInputRef.current?.focus(), 50)
  }, [])

  const commandsRef = useRef(buildCommands(handleJiraTrigger))
  const menuStateRef = useRef(menuState)
  menuStateRef.current = menuState
  const atMenuStateRef = useRef(atMenuState)
  atMenuStateRef.current = atMenuState

  const callbacksRef = useRef<SlashCallbacks>({
    onStart: () => {},
    onUpdate: () => {},
    onExit: () => {},
    onKeyDown: () => false,
  })

  const atCallbacksRef = useRef<AtCallbacks>({
    onStart: () => {},
    onUpdate: () => {},
    onExit: () => {},
    onKeyDown: () => false,
  })

  callbacksRef.current = {
    onStart: (items, rect, query, props) => {
      setMenuState({
        open: true,
        query,
        position: rect ? menuPosition(rect) : { top: 0, left: 0 },
        items,
        selectedIndex: 0,
        commandProps: props,
      })
    },
    onUpdate: (items, rect, query, props) => {
      setMenuState((prev) => ({
        ...prev,
        query,
        items,
        selectedIndex: 0,
        commandProps: props, // keep range in sync as user types
        position: rect ? menuPosition(rect) : prev.position,
      }))
    },
    onExit: () => {
      setMenuState((prev) => ({ ...prev, open: false }))
    },
    onKeyDown: (event) => {
      const state = menuStateRef.current
      if (!state.open) return false

      if (event.key === 'ArrowDown') {
        setMenuState((prev) => ({
          ...prev,
          selectedIndex: Math.min(prev.selectedIndex + 1, prev.items.length - 1),
        }))
        return true
      }
      if (event.key === 'ArrowUp') {
        setMenuState((prev) => ({
          ...prev,
          selectedIndex: Math.max(prev.selectedIndex - 1, 0),
        }))
        return true
      }
      if (event.key === 'Enter') {
        const item = state.items[state.selectedIndex]
        if (item && editor) {
          const props = state.commandProps as { command: (props: SlashCommand) => void }
          props.command(item)
          setMenuState((prev) => ({ ...prev, open: false }))
        }
        return true
      }
      if (event.key === 'Escape') {
        setMenuState((prev) => ({ ...prev, open: false }))
        return true
      }
      return false
    },
  }

  atCallbacksRef.current = {
    onStart: (rect, query, props) => {
      setAtMenuState({
        open: true,
        query,
        position: rect ? menuPosition(rect) : { top: 0, left: 0 },
        commandProps: props,
      })
      setAtSelectedIndex(0)
    },
    onUpdate: (rect, query) => {
      setAtMenuState((prev) => ({
        ...prev,
        query,
        position: rect ? menuPosition(rect) : prev.position,
      }))
      setAtSelectedIndex(0)
    },
    onExit: () => {
      setAtMenuState((prev) => ({ ...prev, open: false }))
    },
    onKeyDown: (event) => {
      const state = atMenuStateRef.current
      if (!state.open) return false
      const visibleItems = AT_OPTIONS.filter(
        (o) => o.label.toLowerCase().startsWith(state.query.toLowerCase()) || state.query === '',
      )
      if (event.key === 'ArrowDown') {
        setAtSelectedIndex((i) => Math.min(i + 1, visibleItems.length - 1))
        return true
      }
      if (event.key === 'ArrowUp') {
        setAtSelectedIndex((i) => Math.max(i - 1, 0))
        return true
      }
      if (event.key === 'Enter') {
        const opt = visibleItems[atSelectedIndex]
        if (opt) {
          const props = state.commandProps as { command: (props: AtOption) => void }
          props.command(opt)
          setAtMenuState((prev) => ({ ...prev, open: false }))
        }
        return true
      }
      if (event.key === 'Escape') {
        setAtMenuState((prev) => ({ ...prev, open: false }))
        return true
      }
      return false
    },
  }

  // Custom date picker state (shown when "Pick date & time…" is chosen)
  const [customReminderState, setCustomReminderState] = useState<{
    open: boolean
    position: { top: number; left: number }
    insertPos: number
    lineText: string
    value: string  // datetime-local value e.g. "2026-06-10T09:00"
  } | null>(null)
  const customDateInputRef = useRef<HTMLInputElement>(null)

  const fireReminder = useCallback((title: string, date: Date) => {
    invoke('create_reminder', {
      title,
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
    }).catch((e) => console.warn('create_reminder failed:', e))
  }, [])

  const handleReminderCreate = useCallback((title: string, date: Date) => {
    fireReminder(title, date)
  }, [fireReminder])

  // Stable ref so atExtension (created once) can always call the latest handler
  const customReminderRef = useRef<(range: { from: number; to: number }, pos: { top: number; left: number }, lineText: string) => void>(() => {})

  const handleCustomReminder = useCallback((
    range: { from: number; to: number },
    position: { top: number; left: number },
    lineText: string,
  ) => {
    // Pre-fill with tomorrow 9am
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(9, 0, 0, 0)
    const pad = (n: number) => String(n).padStart(2, '0')
    const localValue = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}T${pad(tomorrow.getHours())}:${pad(tomorrow.getMinutes())}`
    setCustomReminderState({ open: true, position, insertPos: range.from, lineText, value: localValue })
    setTimeout(() => customDateInputRef.current?.focus(), 50)
  }, [])

  customReminderRef.current = handleCustomReminder

  const slashExtension = useRef(makeSlashExtension(callbacksRef, commandsRef.current))
  const atExtension = useRef(makeAtExtension(atCallbacksRef, handleReminderCreate, (range, pos, line) => customReminderRef.current(range, pos, line)))

  const initialHtml = content.startsWith('<') || !content.trim()
    ? (content || '<p></p>')
    : textToHtml(content)

  const editor = useEditor({
    extensions: [
      // The shared schema (`src/features/document/schema`), minus the node
      // types this editor attaches a NodeView to below — those are swapped
      // for the `.extend()`-ed, NodeView-carrying versions so Tiptap doesn't
      // register the same extension name twice.
      ...documentExtensions.filter(
        (ext) => !['logBlock', 'jiraTicket', 'diagram', 'doodle', 'calculator', 'image', 'pdfAttachment'].includes(ext.name),
      ),
      LogBlock,
      JiraTicketNode,
      JiraChipBackspace,
      DiagramNode,
      DoodleNode,
      CalcNode,
      ImageNode,
      PdfNode,
      slashExtension.current,
      atExtension.current,
    ],
    content: initialHtml,
    editable: !disabled,
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML()
      if (html !== '<p></p>') {
        onChange(html)
      }
    },
    editorProps: {
        handlePaste: (view, event) => {
          // Check for image files in clipboard
          const items = Array.from(event.clipboardData?.items ?? [])
          const imageItem = items.find((i) => i.type.startsWith('image/'))
          if (imageItem) {
            event.preventDefault()
            const file = imageItem.getAsFile()
            if (file) {
              const reader = new FileReader()
              reader.onload = () => {
                const { schema } = view.state
                const node = schema.nodes.image?.create({ src: reader.result, alt: file.name })
                if (node) {
                  const tr = view.state.tr.replaceSelectionWith(node)
                  view.dispatch(tr)
                }
              }
              reader.readAsDataURL(file)
            }
            return true
          }
          // Jira URL paste
          const text = event.clipboardData?.getData('text/plain') ?? ''
          JIRA_URL_RE.lastIndex = 0
          const match = JIRA_URL_RE.exec(text.trim())
          if (!match) return false
          event.preventDefault()
          // A paste replaces the selection, and the `/jira` path deletes its
          // command range before recording the position. Clear the selection
          // here so both paths insert into the same document shape, then hand
          // over to the one insertion path (R1 C3).
          if (!view.state.selection.empty) {
            view.dispatch(view.state.tr.deleteSelection())
          }
          const insertPos = view.state.selection.from
          insertJiraNodeRef.current(text.trim(), insertPos)
          return true
        },
        handleDrop: (view, event) => {
          const files = Array.from(event.dataTransfer?.files ?? [])
          const imageFile = files.find((f) => f.type.startsWith('image/'))
          const pdfFile = files.find((f) => f.type === 'application/pdf')

          if (imageFile) {
            event.preventDefault()
            const reader = new FileReader()
            reader.onload = () => {
              const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
              const pos = coords?.pos ?? view.state.doc.content.size
              const { schema } = view.state
              const node = schema.nodes.image?.create({ src: reader.result, alt: imageFile.name })
              if (node) view.dispatch(view.state.tr.insert(pos, node))
            }
            reader.readAsDataURL(imageFile)
            return true
          }

          if (pdfFile) {
            event.preventDefault()
            const reader = new FileReader()
            reader.onload = () => {
              const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
              const pos = coords?.pos ?? view.state.doc.content.size
              const { schema } = view.state
              const node = schema.nodes.pdfAttachment?.create({
                filename: pdfFile.name,
                dataUrl: reader.result,
                size: pdfFile.size,
              })
              if (node) view.dispatch(view.state.tr.insert(pos, node))
            }
            reader.readAsDataURL(pdfFile)
            return true
          }

          return false
        },
    },
  })

  // insertJiraNode defined here (after useEditor) so `editor` is in scope.
  // The single Jira_Chip insertion path: the `/jira` overlay and the paste
  // handler both land here, so text content and caret offset match (R1 C3).
  const insertJiraNode = useCallback(async (url: string, insertPos: number) => {
    if (!editor) return
    JIRA_URL_RE.lastIndex = 0
    const match = JIRA_URL_RE.exec(url)
    if (!match) {
      setJiraInput((p) => ({ ...p, error: 'Not a valid Jira URL (needs /browse/KEY-123)', loading: false }))
      return
    }
    const key = match[1]
    setJiraInput((p) => ({ ...p, loading: true, error: '' }))
    const chip = await fetchJiraChip(url, key)
    setJiraInput((p) => ({ ...p, open: false, loading: false }))

    // The fetch above is awaited, so resolve the position against the document
    // as it stands now rather than as it stood when the insertion was requested.
    const { doc } = editor.state
    const safePos = Math.min(Math.max(insertPos, 0), doc.content.size)
    const plan = planJiraInsert({
      textAfter: textAfterPos(doc, safePos),
      insertPos: safePos,
      nodeSize: JIRA_NODE_SIZE,
    })

    const content: Record<string, unknown>[] = [
      {
        type: 'jiraTicket',
        attrs: {
          ticketKey: chip.key,
          summary: chip.error ? chip.key : chip.summary,
          status: chip.status,
          statusCategory: chip.statusCategory,
          url,
        },
      },
    ]
    // Exactly one separator, and only when nothing already separates the chip
    // from the character after it (R1 C2).
    if (plan.emitSeparator) content.push({ type: 'text', text: plan.separator })

    editor
      .chain()
      .focus()
      .insertContentAt(safePos, content)
      // Caret immediately after the separator, or after the chip when the
      // following character already was one.
      .setTextSelection(plan.caretPos)
      .run()
  }, [editor])

  // Keep ref current so paste handler (created during useEditor) always calls latest
  insertJiraNodeRef.current = insertJiraNode

  const confirmCustomReminder = useCallback(() => {
    if (!customReminderState || !editor) return
    const { value, insertPos, lineText } = customReminderState
    if (!value) return
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return
    const badgeLabel = `@${formatReminderBadge(date)}`
    editor
      .chain()
      .focus()
      .insertContentAt(insertPos, `<span data-reminder="true" class="reminder-badge" data-date="${date.toISOString()}">${badgeLabel}</span>\u00A0`)
      .run()
    fireReminder(lineText || badgeLabel, date)
    setCustomReminderState(null)
  }, [customReminderState, editor, fireReminder])

  useEffect(() => {
    if (editorRef) editorRef.current = editor ?? null
  }, [editor, editorRef])

  useEffect(() => {
    editor?.setEditable(!disabled)
  }, [disabled, editor])

  const prevContent = useRef(content)
  useEffect(() => {
    if (!editor) return
    if (content === prevContent.current) return
    prevContent.current = content

    const current = editor.getHTML()
    const next = content.startsWith('<') || !content.trim()
      ? (content || '<p></p>')
      : textToHtml(content)

    if (current !== next) {
      // An external write (an agent appending to the open note) replaces the
      // document. Keep the caret where it was when the user is in this note:
      // agent writes append at the end, so earlier positions stay valid.
      const hadFocus = editor.isFocused
      const { from, to } = editor.state.selection
      editor.commands.setContent(next, { emitUpdate: false })
      if (hadFocus) {
        const size = editor.state.doc.content.size
        try {
          editor.commands.setTextSelection({ from: Math.min(from, size), to: Math.min(to, size) })
        } catch {
          // Position no longer resolvable in the new document; leave the default.
        }
      }
    }
  }, [content, editor])

  const handleSelect = useCallback(
    (cmd: SlashCommand) => {
      if (!editor) return
      const props = menuState.commandProps as { command: (props: SlashCommand) => void }
      props.command(cmd)
      setMenuState((prev) => ({ ...prev, open: false }))
    },
    [editor, menuState.commandProps],
  )

  const handleAtSelect = useCallback(
    (opt: AtOption) => {
      if (!editor) return
      const props = atMenuState.commandProps as { command: (props: AtOption) => void }
      props.command(opt)
      setAtMenuState((prev) => ({ ...prev, open: false }))
    },
    [editor, atMenuState.commandProps],
  )

  // Jira link tooltip state
  const [jiraChip, setJiraChip] = useState<JiraChip | null>(null)
  const [chipPos, setChipPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const chipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleEditorClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement
      const anchor = target.closest('a')
      if (!anchor) return
      const href = anchor.getAttribute('href')
      if (!href) return

      e.preventDefault()

      // Detect Jira URL — show chip immediately, fetch in background
      JIRA_URL_RE.lastIndex = 0
      const match = JIRA_URL_RE.exec(href)
      if (match) {
        const key = match[1]
        const rect = anchor.getBoundingClientRect()
        setChipPos({ x: rect.left, y: rect.bottom + 4 })
        // Show a loading chip right away so the user gets instant feedback
        setJiraChip({ key, summary: 'Loading…', status: '', statusCategory: 'todo', url: href, loading: true })
        fetchJiraChip(href, key).then((chip) => setJiraChip(chip))
      }

      // Open in system browser via Tauri bridge
      openUrl(href)
    },
    [],
  )

  const dismissChip = useCallback(() => {
    if (chipTimerRef.current) clearTimeout(chipTimerRef.current)
    chipTimerRef.current = setTimeout(() => setJiraChip(null), 200)
  }, [])

  return (
    <>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: link clicks handled here */}
      <div className="tiptap-editor-wrap" onClick={handleEditorClick}>
        <EditorContent editor={editor} className="tiptap-editor" />
      </div>

      {/* Jira URL input overlay (shown after /jira command) */}
      {jiraInput.open && (
        <div
          className="jira-url-overlay"
          style={{ position: 'fixed', top: jiraInput.position.top, left: jiraInput.position.left }}
        >
          <div className="jira-url-overlay-inner">
            <input
              ref={jiraInputRef}
              className="jira-url-input"
              type="text"
              placeholder="Paste Jira link…"
              value={jiraInput.value}
              onChange={(e) => setJiraInput((p) => ({ ...p, value: e.target.value, error: '' }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  insertJiraNode(jiraInput.value.trim(), jiraInput.insertPos)
                } else if (e.key === 'Escape') {
                  setJiraInput((p) => ({ ...p, open: false }))
                  editor?.commands.focus()
                }
              }}
              disabled={jiraInput.loading}
              autoFocus
            />
            <button
              type="button"
              className="jira-url-go"
              disabled={jiraInput.loading || !jiraInput.value.trim()}
              onMouseDown={(e) => {
                e.preventDefault()
                insertJiraNode(jiraInput.value.trim(), jiraInput.insertPos)
              }}
            >
              {jiraInput.loading ? '…' : '↵'}
            </button>
          </div>
          {jiraInput.error && <div className="jira-url-error">{jiraInput.error}</div>}
        </div>
      )}

      {jiraChip && (
        <div
          className="jira-link-chip"
          style={{ position: 'fixed', left: chipPos.x, top: chipPos.y }}
          onMouseLeave={dismissChip}
        >
          {!jiraChip.loading && !jiraChip.error && (
            <span className={`jira-dot ${jiraChip.statusCategory}`} />
          )}
          <a
            href={jiraChip.url}
            className="jira-chip-key"
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => { e.preventDefault(); openUrl(jiraChip.url) }}
          >
            {jiraChip.key}
          </a>
          {jiraChip.error ? (
            <span className="jira-chip-error">{jiraChip.error}</span>
          ) : (
            <>
              <span className="jira-chip-summary">{jiraChip.summary}</span>
              {jiraChip.status && <span className="jira-chip-status">{jiraChip.status}</span>}
            </>
          )}
          <button type="button" className="jira-chip-close" onClick={() => setJiraChip(null)}>×</button>
        </div>
      )}
      {/* Enhance bubble — single button that opens /ai bar with selection context */}
      <AIBubbleToolbar editor={editor ?? null} />
      <TableToolbar editor={editor ?? null} />

      <SlashMenu
        open={menuState.open}
        query={menuState.query}
        position={menuState.position}
        items={menuState.items}
        selectedIndex={menuState.selectedIndex}
        onSelect={handleSelect}
      />
      <AtMenu
        state={atMenuState}
        selectedIndex={atSelectedIndex}
        onSelect={handleAtSelect}
      />

      {customReminderState?.open && (
        <div
          className="reminder-picker-overlay"
          style={{ position: 'fixed', top: customReminderState.position.top, left: customReminderState.position.left }}
        >
          <div className="reminder-picker-label">Set reminder date &amp; time</div>
          <div className="reminder-picker-row">
            <input
              ref={customDateInputRef}
              type="datetime-local"
              className="reminder-datetime-input"
              value={customReminderState.value}
              onChange={(e) => setCustomReminderState((p) => p ? { ...p, value: e.target.value } : null)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { setCustomReminderState(null); editor?.commands.focus() }
                if (e.key === 'Enter') { e.preventDefault(); confirmCustomReminder() }
              }}
            />
            <button type="button" className="reminder-picker-confirm" onMouseDown={(e) => { e.preventDefault(); confirmCustomReminder() }}>
              Set
            </button>
          </div>
        </div>
      )}
    </>
  )
}
