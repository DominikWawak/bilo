/**
 * Fixtures route — the page the rendered-geometry tier measures.
 *
 * `vite build` emits this as `fixtures.html`; `vite preview` serves it; the
 * Playwright specs under `tests/geometry/` navigate to `/fixtures.html` and
 * assert in rendered CSS pixels.
 *
 * Two things are rendered:
 *
 * 1. one fixture per `CONTROL_INVENTORY` entry `id`, carrying the real class
 *    names recorded in that entry's `cssSelectorPrefixes` inside the real
 *    ancestor markup those rules need, so a measurement here is a measurement
 *    of the shipped stylesheet;
 * 2. a `note-editor` fixture: task lists at nesting depths 1 through 5, a label
 *    long enough to wrap, every prose font size the editor offers, and both
 *    text directions.
 *
 * The markup mirrors the component source rather than importing the components,
 * because the overlay entries only exist in the DOM behind interaction state the
 * geometry tier would otherwise have to drive, and the editor nodes are produced
 * by ProseMirror at runtime. Every fixture is a transcription of the real
 * render output, class for class; the inventory guard test keeps the two honest
 * about the source file each one came from.
 *
 * Missing fixtures are rendered as an explicit `.fixture-missing` marker rather
 * than silently skipped, so the route cannot quietly fall behind the inventory.
 *
 * Requirements: 1.10, 1.20
 */

import { StrictMode, useRef, type CSSProperties, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import '../App.css'
import './fixtures.css'
import { CONTROL_INVENTORY, type ControlEntry } from '../design/controlInventory'
import { LAYOUT_TOKENS } from '../design/spacing'
import { TiptapEditor } from '../features/notes/TiptapEditor'

/* ── Note_Editor fixture ─────────────────────────────────────────── */

/** Every prose font size the Note_Editor offers, inclusive, in px. */
const PROSE_SIZES: readonly number[] = Array.from(
  { length: LAYOUT_TOKENS.proseSizeMax - LAYOUT_TOKENS.proseSizeMin + 1 },
  (_, i) => LAYOUT_TOKENS.proseSizeMin + i,
)

/** Deepest task-item nesting the fixture renders. */
const MAX_TASK_DEPTH = 5

const WRAPPING_LABEL =
  'A task label long enough to wrap onto a second and a third line at every ' +
  'prose size the editor offers, which is what the centering assertion needs.'

/**
 * One task item, as TaskItem renders it: a `label` holding the checkbox and a
 * sibling `div` holding the content, with any nested list inside that `div`.
 */
const TaskItem = ({
  depth,
  checked = false,
  wrapped = false,
  children,
  text,
}: {
  depth: number
  checked?: boolean
  wrapped?: boolean
  text: string
  children?: ReactNode
}) => (
  <li
    data-type="taskItem"
    data-checked={checked ? 'true' : 'false'}
    data-depth={depth}
    data-wrapped={wrapped ? 'true' : 'false'}
  >
    <label>
      <input type="checkbox" checked={checked} readOnly />
      <span />
    </label>
    <div>
      <p>{text}</p>
      {children}
    </div>
  </li>
)

/** A chain of nested task lists from `depth` down to `MAX_TASK_DEPTH`. */
const NestedTaskChain = ({ depth }: { depth: number }) => (
  <ul data-type="taskList">
    <TaskItem depth={depth} text={`Depth ${depth} task`}>
      {depth < MAX_TASK_DEPTH ? <NestedTaskChain depth={depth + 1} /> : null}
    </TaskItem>
  </ul>
)

/** The editor's node tree, as EditorPane wraps TiptapEditor's ProseMirror root. */
const EditorCanvas = ({
  proseSize,
  dir,
  children,
}: {
  proseSize: number
  dir: 'ltr' | 'rtl'
  children: ReactNode
}) => (
  <div
    className="editor-zoom-canvas"
    data-note-editor-canvas=""
    data-prose-size={proseSize}
    data-dir={dir}
    dir={dir}
    style={{ '--prose-size': `${proseSize}px` } as CSSProperties}
  >
    <div className="tiptap-editor-wrap">
      <div className="tiptap-editor">
        <div className="ProseMirror" translate="no">
          {children}
        </div>
      </div>
    </div>
  </div>
)

/** The task-list content every editor canvas carries. */
const TaskListContent = () => (
  <>
    <NestedTaskChain depth={1} />
    <ul data-type="taskList">
      <TaskItem depth={1} wrapped text={WRAPPING_LABEL} />
      <TaskItem depth={1} checked text="A completed task" />
    </ul>
    <p>A paragraph following the list, for vertical rhythm.</p>
  </>
)

/** Fixture id of the Note_Editor fixture, which has no inventory entry. */
const NOTE_EDITOR_FIXTURE_ID = 'note-editor'

const NoteEditorFixture = () => (
  <>
    {(['ltr', 'rtl'] as const).map((dir) =>
      PROSE_SIZES.map((size) => (
        <EditorCanvas key={`${dir}-${size}`} proseSize={size} dir={dir}>
          <TaskListContent />
        </EditorCanvas>
      )),
    )}
  </>
)

/* ── Editor rhythm fixture ───────────────────────────────────────── */

/**
 * Fixture id of the rhythm fixture, which has no Control_Inventory entry.
 *
 * Carries the real node markup/classes from TiptapEditor.tsx's node
 * definitions (plain `p`/`h1`/`h2`/`h3` the way `App.css`'s rhythm rules
 * select them, and the `logBlock` node's real `.log-block` /
 * `.log-block-content` structure from `LogBlockView`) at the editor's default
 * prose size, so `tests/geometry/rhythm.spec.ts` can measure paragraph-to-
 * paragraph, heading-to-paragraph, and logBlock-to-paragraph gaps against the
 * shipped stylesheet rather than invented markup.
 */
const RHYTHM_FIXTURE_ID = 'editor-rhythm'

const RhythmFixture = () => (
  <EditorCanvas proseSize={LAYOUT_TOKENS.proseSizeDefault} dir="ltr">
    <p data-rhythm="p-1">First paragraph.</p>
    <p data-rhythm="p-2">Second paragraph, following the first.</p>
    <h1 data-rhythm="h1">Heading one</h1>
    <p data-rhythm="after-h1">Paragraph after an h1.</p>
    <h2 data-rhythm="h2">Heading two</h2>
    <p data-rhythm="after-h2">Paragraph after an h2.</p>
    <h3 data-rhythm="h3">Heading three</h3>
    <p data-rhythm="after-h3">Paragraph after an h3.</p>
    <div className="log-block" data-log-block="true" data-rhythm="log-block">
      <div className="log-block-header" contentEditable={false}>
        <span className="log-block-icon">◈</span>
        <span className="log-block-label">12 Mar 2025</span>
      </div>
      <div className="log-block-content">
        <p>Log entry text.</p>
      </div>
    </div>
    <p data-rhythm="after-log-block">Paragraph after a logBlock.</p>
  </EditorCanvas>
)

/* ── Jira_Chip gap fixture ───────────────────────────────────────── */

/**
 * The real DOM a Jira_Chip renders, transcribed from `JiraTicketNodeView` and
 * `JiraTicketNode.renderHTML` in TiptapEditor.tsx: a `NodeViewWrapper as="span"`
 * (an unstyled wrapper span) around `span.jira-inline-chip`.
 *
 * No test-only CSS targets this markup — the only class present is the real
 * `jira-inline-chip`/`jira-ic-*` set `src/App.css` already styles, so the
 * measured gap is a property of the shipped stylesheet.
 */
const JiraChipMarkup = ({ ticketKey }: { ticketKey: string }) => (
  <span>
    <span className="jira-inline-chip jira-cat-inProgress" role="link" tabIndex={0}>
      <span className="jira-ic-dot" style={{ background: '#f59e0b' }} />
      <span className="jira-ic-key">{ticketKey}</span>
    </span>
  </span>
)

/** Fixture id of the Jira_Chip gap fixture, which has no inventory entry. */
const JIRA_CHIP_GAP_FIXTURE_ID = 'jira-chip-gap'

/**
 * Static markup for the two gap cases criterion 1.1 names: a chip immediately
 * followed by the `\u00A0` separator the insertion planner emits and then a
 * non-whitespace character, and a chip immediately followed by another chip's
 * separator and chip (chip-followed-by-chip never collapses the separator,
 * because an inline atom is not whitespace — see `isExistingSeparator` in
 * `jiraInsert.ts`). Both are exactly what `insertJiraNode` produces, so the
 * rendered gap here is the gap a real insertion leaves behind.
 */
const JiraChipGapFixture = () => (
  <EditorCanvas proseSize={LAYOUT_TOKENS.proseSizeDefault} dir="ltr">
    <p data-gap-case="chip-then-letter">
      <JiraChipMarkup ticketKey="LM-4030" />
      {'\u00A0'}
      next word
    </p>
    <p data-gap-case="chip-then-punctuation">
      <JiraChipMarkup ticketKey="LM-4031" />
      {'\u00A0'}
      {'.'}
    </p>
    <p data-gap-case="chip-then-chip">
      <JiraChipMarkup ticketKey="LM-4032" />
      {'\u00A0'}
      <JiraChipMarkup ticketKey="LM-4033" />
    </p>
  </EditorCanvas>
)

/* ── Live Jira_Chip Backspace fixture ────────────────────────────── */

/**
 * Fixture id of the live-editor Backspace fixture, which has no inventory
 * entry.
 *
 * Criteria 1.13 and 1.14 are decisions made inside a real ProseMirror
 * transaction (`JiraChipBackspace`'s keymap, reading `editor.state` through
 * `jiraBackspaceContextAt`) — not something a static markup fixture can stand
 * in for. `jiraInsert.property.test.ts` already covers the pure decision
 * (`planJiraBackspace`) across generated inputs; what that tier cannot cover
 * is whether the real keymap is wired up and actually fires a real
 * `deleteRange` + `setTextSelection` against a real document. This fixture
 * mounts the real exported `TiptapEditor` — same extensions, same
 * `JiraChipBackspace` keymap, same `jiraTicket` node and node view — so
 * Playwright can drive real keyboard input (click to place the caret,
 * press Backspace) against real rendered/interactive state.
 *
 * Trade-off: `TiptapEditor` calls `invoke()` from `@tauri-apps/api/core` for
 * opening a ticket URL and firing reminders. Neither path runs on caret
 * placement or Backspace, so no Tauri runtime is needed here; the fixture
 * never clicks the chip itself or triggers a reminder.
 */
const JIRA_CHIP_BACKSPACE_FIXTURE_ID = 'jira-chip-backspace'

/** Content seeded into the live editor: paragraph text, a chip, the real
 * `\u00A0` separator `insertJiraNode` emits, then more text — exactly the
 * shape criteria 1.13 and 1.14 describe. */
// Tiptap's default attribute parsing (no per-attribute `parseHTML` override on
// `jiraTicket`) reads each attribute by its declared camelCase name via
// `element.getAttribute(name)` — not a `data-*` form — so the seed HTML must
// carry `ticketKey`/`summary`/`status`/`statusCategory`/`url` verbatim.
const BACKSPACE_FIXTURE_HTML =
  '<p>Before ' +
  '<span data-jira-ticket="true" class="jira-inline-chip" ' +
  'ticketKey="LM-4040" summary="" status="" ' +
  'statusCategory="inProgress" url="https://example.atlassian.net/browse/LM-4040">' +
  '</span>' +
  '\u00A0after</p>'

const JiraChipBackspaceFixture = () => {
  const htmlRef = useRef(BACKSPACE_FIXTURE_HTML)
  return (
    <div data-dir="ltr">
      <TiptapEditor content={htmlRef.current} onChange={() => {}} />
    </div>
  )
}

/* ── Control_Inventory fixtures ──────────────────────────────────── */

const FIXTURES: Readonly<Record<string, () => ReactNode>> = {
  /* Select_Controls */
  'sp-select': () => (
    <div className="settings-page">
      <div className="sp-fields">
        <div className="sp-field sp-field-row">
          <label className="sp-label" htmlFor="fx-sync-interval">
            Auto-sync
          </label>
          <select id="fx-sync-interval" className="bilo-select sp-select" defaultValue="manual">
            <option value="manual">Manual only</option>
            <option value="5">Every 5 min</option>
            <option value="15">Every 15 min</option>
            <option value="60">Every hour</option>
          </select>
        </div>
      </div>
    </div>
  ),

  'automation-history-select': () => (
    <section className="panel">
      <div className="history-controls">
        <select className="bilo-select" defaultValue="all" aria-label="History filter">
          <option value="all">All runs</option>
          <option value="success">Success only</option>
          <option value="failed">Failed only</option>
        </select>
        <button type="button">Clear history</button>
      </div>
    </section>
  ),

  /* Buttons */
  'sp-btn': () => (
    <div className="settings-page">
      <div className="sp-actions">
        <button type="button" className="sp-btn sp-btn-primary">
          Save
        </button>
        <button type="button" className="sp-btn">
          ↑ Push
        </button>
        <button type="button" className="sp-btn" disabled>
          ↓ Pull
        </button>
      </div>
    </div>
  ),

  'settings-page-back': () => (
    <div className="settings-page">
      <div className="settings-page-header">
        <span className="settings-page-title">Settings</span>
        <div className="sp-header-right">
          <button type="button" className="settings-page-back" title="Back (Esc)">
            ← Back
          </button>
        </div>
      </div>
    </div>
  ),

  'automation-history-btn': () => (
    <section className="panel">
      <div className="history-controls">
        <select className="bilo-select" defaultValue="all" aria-label="History filter">
          <option value="all">All runs</option>
        </select>
        <button type="button">Clear history</button>
      </div>
    </section>
  ),

  'sidebar-tab': () => (
    <section className="notes-sidebar-section">
      <div className="sidebar-topbar">
        <div className="sidebar-view-tabs">
          <button type="button" className="sidebar-tab active">
            Notes
          </button>
          <button type="button" className="sidebar-tab ">
            Calendar
          </button>
        </div>
      </div>
    </section>
  ),

  'sidebar-icon-btn': () => (
    <section className="notes-sidebar-section">
      <div className="sidebar-topbar">
        <div className="sidebar-topbar-actions">
          <button type="button" className="sidebar-search-btn" title="Search (⌘K)" aria-label="Search">
            ⌕
          </button>
          <button
            type="button"
            className="sidebar-icon-btn sidebar-pin-btn"
            title="Pin sidebar open"
            aria-label="Pin sidebar"
          >
            ▤
          </button>
          <button type="button" className="new-note-btn">
            +
          </button>
        </div>
      </div>
    </section>
  ),

  'note-row-action-btn': () => (
    <section className="notes-sidebar-section">
      <div className="section-group">
        <div className="section-group-header">
          <button type="button" className="section-name-btn">
            <span className="section-chevron">▼</span>
            Work
          </button>
          <div className="section-header-actions">
            <button type="button" className="section-action-btn section-menu-btn" title="Section options">
              •••
            </button>
          </div>
        </div>
        <ul className="notes-list">
          <li>
            <button type="button" className="note-select-btn">
              <strong>Standup notes</strong>
              <span>12 Mar</span>
            </button>
            <div className="note-item-actions">
              <button type="button" className="note-action-btn" aria-label="Move to section" title="Move">
                ⇄
              </button>
              <button type="button" className="note-action-btn danger" aria-label="Delete note" title="Delete">
                ×
              </button>
            </div>
          </li>
        </ul>
      </div>
    </section>
  ),

  'calendar-view-pill': () => (
    <section className="panel">
      <div className="pill-row">
        <button type="button" className="">
          Day
        </button>
        <button type="button" className="active">
          Week
        </button>
        <button type="button" className="">
          Month
        </button>
      </div>
    </section>
  ),

  'jira-panel-btn': () => (
    <div className="jira-panel">
      <div className="jira-search-row">
        <input
          className="jira-search-input"
          type="text"
          placeholder="JQL or ticket e.g. LM-4030"
          defaultValue=""
          spellCheck={false}
        />
        <button type="button" className="jira-search-btn">
          →
        </button>
      </div>
      <ul className="jira-results">
        <li className="jira-result-item">
          <div className="jira-result-header">
            <span className="jira-dot progress" />
            <span className="jira-key">LM-4030</span>
            <span className="jira-type">Task</span>
            <button type="button" className="jira-add-btn" title="Add as note">
              +
            </button>
          </div>
          <p className="jira-summary">Relay writes land in the open editor</p>
          <span className="jira-meta">In Progress · 2d ago</span>
        </li>
      </ul>
    </div>
  ),

  'search-palette-btn': () => (
    <div className="search-palette" role="dialog" aria-label="Search notes">
      <div className="search-input-row">
        <span className="search-icon" aria-hidden="true">
          ⌕
        </span>
        <input className="search-input" type="text" placeholder="Search notes…" defaultValue="relay" />
        <button type="button" className="search-clear" aria-label="Clear">
          ×
        </button>
        <button type="button" className="search-esc">
          esc
        </button>
      </div>
    </div>
  ),

  'editor-bubble-btn': () => (
    <>
      <div className="bubble-toolbar">
        <button type="button" className="bubble-btn" title="Bold (⌘B)">
          <b>B</b>
        </button>
        <button type="button" className="bubble-btn" title="Italic (⌘I)">
          <i>I</i>
        </button>
        <button type="button" className="bubble-btn" title="Strikethrough">
          <s>S</s>
        </button>
        <button type="button" className="bubble-btn" title="Inline code">
          <code>`</code>
        </button>
        <button type="button" className="bubble-btn bubble-btn-mark" title="Highlight">
          ▲
        </button>
        <div className="bubble-divider" />
        <button type="button" className="bubble-btn bubble-btn-enhance" title="Enhance with AI">
          ✦ AI
        </button>
      </div>
      <div className="tbl-toolbar">
        <span className="tbl-group-label">Col</span>
        <button type="button" className="tbl-btn" title="Add column">
          +
        </button>
        <div className="tbl-divider" />
        <button type="button" className="tbl-btn tbl-btn-danger" title="Delete table">
          ×
        </button>
      </div>
    </>
  ),

  /* Text inputs */
  'sp-input': () => (
    <div className="settings-page">
      <div className="sp-fields">
        <div className="sp-field">
          <label className="sp-label" htmlFor="fx-jira-url">
            Base URL
          </label>
          <input
            id="fx-jira-url"
            type="text"
            className="sp-input"
            defaultValue=""
            placeholder="https://yourorg.atlassian.net"
          />
          <p className="sp-hint">Paste any Jira link in a note — it becomes a clickable ticket card.</p>
        </div>
      </div>
    </div>
  ),

  'sp-search': () => (
    <div className="settings-page">
      <div className="settings-page-header">
        <div className="sp-header-right">
          <input
            className="sp-search"
            type="search"
            placeholder="Search…"
            defaultValue=""
            spellCheck={false}
            aria-label="Search settings"
          />
        </div>
      </div>
    </div>
  ),

  'section-name-input': () => (
    <section className="notes-sidebar-section">
      <div className="section-group">
        <div className="section-group-header">
          <input className="section-name-input" defaultValue="Work" aria-label="Section name" />
          <div className="section-header-actions">
            <button type="button" className="section-action-btn section-menu-btn" title="Section options">
              •••
            </button>
          </div>
        </div>
      </div>
    </section>
  ),

  'search-input': () => (
    <div className="search-palette" role="dialog" aria-label="Search notes">
      <div className="search-input-row">
        <span className="search-icon" aria-hidden="true">
          ⌕
        </span>
        <input className="search-input" type="text" placeholder="Search notes…" defaultValue="" />
        <button type="button" className="search-esc">
          esc
        </button>
      </div>
    </div>
  ),

  'jira-search-input': () => (
    <div className="jira-panel">
      <div className="jira-search-row">
        <input
          className="jira-search-input"
          type="text"
          placeholder="JQL or ticket e.g. LM-4030"
          defaultValue=""
          spellCheck={false}
        />
        <button type="button" className="jira-search-btn">
          →
        </button>
      </div>
    </div>
  ),

  'calendar-date-input': () => (
    <section className="panel">
      <h2>Calendar</h2>
      <p>Wednesday 12 March</p>
      <input type="date" defaultValue="2025-03-12" aria-label="Selected date" />
    </section>
  ),

  /* Textareas */
  'sp-textarea': () => (
    <div className="settings-page">
      <div className="sp-fields">
        <div className="sp-field">
          <label className="sp-label" htmlFor="fx-personal-ctx">
            About me
          </label>
          <textarea
            id="fx-personal-ctx"
            className="sp-input sp-textarea"
            defaultValue=""
            placeholder="Senior engineer working on contact-list-service…"
            rows={3}
          />
          <p className="sp-hint">Context given to the AI on every query.</p>
        </div>
      </div>
    </div>
  ),

  /* Checkboxes */
  'task-checkbox': () => (
    <EditorCanvas proseSize={LAYOUT_TOKENS.proseSizeDefault} dir="ltr">
      <ul data-type="taskList">
        <TaskItem depth={1} text="An unchecked task" />
        <TaskItem depth={1} checked text="A completed task" />
      </ul>
    </EditorCanvas>
  ),

  'sp-toggle-check': () => (
    <div className="settings-page">
      <div className="sp-toggle-row">
        <label className="sp-toggle-label">
          <input type="checkbox" className="sp-toggle-check" defaultChecked={false} />
          <span>Import Cursor chat history</span>
        </label>
        <p className="sp-hint">Summarise past Cursor AI sessions into organised notes.</p>
      </div>
    </div>
  ),

  'automation-field-checkbox': () => (
    <section className="panel">
      <label className="field-checkbox">
        <input type="checkbox" defaultChecked={false} />
        <span>Enable daily summary automation</span>
      </label>
    </section>
  ),

  /* Overlay_Surfaces */
  'move-popover': () => (
    <section className="notes-sidebar-section">
      <ul className="notes-list">
        <li>
          <button type="button" className="note-select-btn">
            <strong>Standup notes</strong>
            <span>12 Mar</span>
          </button>
          <div className="move-popover">
            <button type="button" className="active">
              Unsorted
            </button>
            <button type="button" className="">
              Work
            </button>
            <button type="button" className="">
              Personal
            </button>
          </div>
        </li>
      </ul>
    </section>
  ),

  'section-menu': () => (
    <section className="notes-sidebar-section">
      <div className="section-group">
        <div className="section-group-header">
          <button type="button" className="section-name-btn">
            <span className="section-chevron">▼</span>
            Work
          </button>
          <div className="section-header-actions">
            <button type="button" className="section-action-btn section-menu-btn" title="Section options">
              •••
            </button>
          </div>
          <div className="section-menu">
            <button type="button">+ New note</button>
            <button type="button">Rename</button>
            <button type="button" className="section-cal-btn">
              ◈ Show on calendar
            </button>
            <div className="section-menu-divider" />
            <button type="button" className="section-menu-delete">
              Delete section
            </button>
          </div>
        </div>
      </div>
    </section>
  ),

  'search-results': () => (
    <div className="search-palette" role="dialog" aria-label="Search notes">
      <div className="search-results" role="listbox">
        {[
          { title: 'Relay protocol notes', section: 'Work', date: 'Today' },
          { title: 'Spacing scale rewrite', section: 'Work', date: 'Yesterday' },
          { title: 'Weekend reading', section: null, date: '3d ago' },
        ].map((row, i) => (
          <div
            key={row.title}
            className={`search-result-row${i === 0 ? ' selected' : ''}`}
            data-idx={i}
            role="option"
            aria-selected={i === 0}
          >
            <div className="search-result-top">
              <span className="search-result-title">{row.title}</span>
              <span className="search-result-right">
                {row.section ? <span className="search-result-section">{row.section}</span> : null}
                <span className="search-result-date">{row.date}</span>
              </span>
            </div>
            <div className="search-result-snippet">…the relay is the sole writer of the note store…</div>
          </div>
        ))}
      </div>
    </div>
  ),

  'slash-menu': () => (
    <div className="slash-menu">
      {[
        { label: 'Heading 1', description: 'Big section heading' },
        { label: 'Task', description: 'Task / checklist' },
        { label: 'Table', description: 'Insert a table' },
      ].map((item, i) => (
        <button key={item.label} type="button" className={`slash-menu-item ${i === 0 ? 'selected' : ''}`}>
          <span className="slash-menu-label">{item.label}</span>
          <span className="slash-menu-desc">{item.description}</span>
        </button>
      ))}
      <div className="slash-menu-group-label">Advanced</div>
      <button type="button" className="slash-menu-item ">
        <span className="slash-menu-label">Diagram</span>
        <span className="slash-menu-desc">Mermaid diagram</span>
      </button>
    </div>
  ),

  /* Icon_Label_Pairs */
  'sidebar-footer-btn': () => (
    <section className="notes-sidebar-section">
      <div className="sidebar-footer">
        <button type="button" className="sidebar-footer-btn" title="New section">
          + Section
        </button>
        <button type="button" className="sidebar-footer-btn settings-gear" title="Settings">
          ⚙
        </button>
      </div>
    </section>
  ),

  'section-group-header': () => (
    <section className="notes-sidebar-section">
      <div className="section-group">
        <div className="section-group-header">
          <button type="button" className="section-name-btn">
            <span className="section-chevron">▼</span>
            Work
          </button>
          <div className="section-header-actions">
            <button type="button" className="section-action-btn section-menu-btn" title="Section options">
              •••
            </button>
          </div>
        </div>
      </div>
    </section>
  ),

  'note-select-btn': () => (
    <section className="notes-sidebar-section">
      <ul className="notes-list">
        <li>
          <button type="button" className="note-select-btn">
            <strong>Standup notes</strong>
            <span>12 Mar</span>
          </button>
        </li>
        <li className="active">
          <button type="button" className="note-select-btn">
            <strong>Relay protocol notes</strong>
            <span>11 Mar</span>
          </button>
        </li>
      </ul>
    </section>
  ),

  'sp-toggle-label': () => (
    <div className="settings-page">
      <div className="sp-toggle-row">
        <label className="sp-toggle-label">
          <input type="checkbox" className="sp-toggle-check" defaultChecked={false} />
          <span>Import Cursor chat history</span>
        </label>
      </div>
    </div>
  ),

  'automation-field-label': () => (
    <section className="panel">
      <label className="field-label">
        <span>Schedule time</span>
        <input type="time" defaultValue="18:00" />
      </label>
      <label className="field-label">
        <span>Output dir</span>
        <input type="text" defaultValue="~/worklogs" />
      </label>
    </section>
  ),

  'search-input-row': () => (
    <div className="search-palette" role="dialog" aria-label="Search notes">
      <div className="search-input-row">
        <span className="search-icon" aria-hidden="true">
          ⌕
        </span>
        <input className="search-input" type="text" placeholder="Search notes…" defaultValue="relay" />
        <button type="button" className="search-clear" aria-label="Clear">
          ×
        </button>
        <button type="button" className="search-esc">
          esc
        </button>
      </div>
    </div>
  ),

  'search-result-row': () => (
    <div className="search-palette" role="dialog" aria-label="Search notes">
      <div className="search-results" role="listbox">
        <div className="search-result-row selected" data-idx={0} role="option" aria-selected="true">
          <div className="search-result-top">
            <span className="search-result-title">Relay protocol notes</span>
            <span className="search-result-right">
              <span className="search-result-section">Work</span>
              <span className="search-result-date">Today</span>
            </span>
          </div>
          <div className="search-result-snippet">…the relay is the sole writer of the note store…</div>
        </div>
      </div>
    </div>
  ),

  'jira-result-header': () => (
    <div className="jira-panel">
      <ul className="jira-results">
        <li className="jira-result-item">
          <div className="jira-result-header">
            <span className="jira-dot done" />
            <span className="jira-key">LM-4030</span>
            <span className="jira-type">Task</span>
            <button type="button" className="jira-add-btn" title="Add as note">
              +
            </button>
          </div>
          <p className="jira-summary">Relay writes land in the open editor</p>
          <span className="jira-meta">Done · 2d ago</span>
        </li>
      </ul>
    </div>
  ),

  [NOTE_EDITOR_FIXTURE_ID]: () => <NoteEditorFixture />,
  [RHYTHM_FIXTURE_ID]: () => <RhythmFixture />,
  [JIRA_CHIP_GAP_FIXTURE_ID]: () => <JiraChipGapFixture />,
  [JIRA_CHIP_BACKSPACE_FIXTURE_ID]: () => <JiraChipBackspaceFixture />,
}

/* ── Route ───────────────────────────────────────────────────────── */

const Fixture = ({ id, kind, children }: { id: string; kind: string; children: ReactNode }) => (
  <div className="fixture" data-fixture-id={id} data-control-kind={kind}>
    <p className="fixture-label">
      {id} · {kind}
    </p>
    <div className="fixture-stage">{children}</div>
  </div>
)

const MissingFixture = ({ entry }: { entry: ControlEntry }) => (
  <div className="fixture fixture-missing" data-fixture-id={entry.id} data-control-kind={entry.kind}>
    <p className="fixture-label">
      MISSING FIXTURE: {entry.id} ({entry.sourceFile})
    </p>
  </div>
)

const FixturesRoute = () => (
  <main className="fixtures-root" data-fixtures-ready="true">
    <h1 className="fixtures-heading">Bilo rendering fixtures</h1>

    {CONTROL_INVENTORY.map((entry) => {
      const render = FIXTURES[entry.id]
      return render ? (
        <Fixture key={entry.id} id={entry.id} kind={entry.kind}>
          {render()}
        </Fixture>
      ) : (
        <MissingFixture key={entry.id} entry={entry} />
      )
    })}

    <Fixture id={NOTE_EDITOR_FIXTURE_ID} kind="noteEditor">
      {FIXTURES[NOTE_EDITOR_FIXTURE_ID]!()}
    </Fixture>

    <Fixture id={RHYTHM_FIXTURE_ID} kind="noteEditor">
      {FIXTURES[RHYTHM_FIXTURE_ID]!()}
    </Fixture>

    <Fixture id={JIRA_CHIP_GAP_FIXTURE_ID} kind="noteEditor">
      {FIXTURES[JIRA_CHIP_GAP_FIXTURE_ID]!()}
    </Fixture>

    <Fixture id={JIRA_CHIP_BACKSPACE_FIXTURE_ID} kind="noteEditor">
      {FIXTURES[JIRA_CHIP_BACKSPACE_FIXTURE_ID]!()}
    </Fixture>
  </main>
)

document.body.classList.add('fixtures-body')

createRoot(document.getElementById('fixtures-root')!).render(
  <StrictMode>
    <FixturesRoute />
  </StrictMode>,
)
