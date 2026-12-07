/**
 * Control_Inventory — the single documented location enumerating every
 * Interactive_Control type Bilo renders, together with the real source file it
 * is implemented in.
 *
 * The inventory is the contract between three consumers:
 *
 * 1. the Spacing_Scale static CSS audit, which scopes stylesheet rules by
 *    `cssSelectorPrefixes`;
 * 2. the fixtures route, which renders one fixture per `id`;
 * 3. the rendered-geometry test, which asserts per `kind`.
 *
 * Because criteria 16 through 20 of Requirement 1 apply to exactly the types
 * named here, this list bounds the set of controls those rules cover. A guard
 * test asserts every `sourceFile` exists on disk and every `id` is unique, so
 * the inventory cannot silently rot.
 *
 * Paths recorded here are the real ones. Note that `SearchPalette.tsx` lives in
 * `src/features/search/`, not `src/features/notes/` as the requirements
 * glossary states; recording the real path is what makes that correction
 * mechanically enforced rather than prose.
 *
 * Requirements: 1.15
 */

/** The shape of visual treatment a control receives, and how it is asserted. */
export type ControlKind =
  | 'button'
  | 'select'
  | 'textInput'
  | 'textarea'
  | 'checkbox'
  | 'overlay'
  | 'iconLabel'

export type ControlEntry = {
  /** Stable id, also the fixture id rendered by the harness route. */
  readonly id: string
  readonly kind: ControlKind
  /** Real source file the type is implemented in, repository-relative. */
  readonly sourceFile: string
  /**
   * Selector fragments the CSS audit treats as in scope for this entry. Each is
   * matched against the selectors of the committed stylesheets, so the fragment
   * must appear verbatim in at least one real rule.
   */
  readonly cssSelectorPrefixes: readonly string[]
  /** Overlay entries declare their item selector so item height/gap can be measured. */
  readonly overlayItemSelector?: string
}

export const CONTROL_INVENTORY: readonly ControlEntry[] = [
  // ── Select_Controls ───────────────────────────────────────────────────────
  {
    id: 'sp-select',
    kind: 'select',
    sourceFile: 'src/features/settings/SettingsPanel.tsx',
    cssSelectorPrefixes: ['.sp-select'],
  },
  {
    id: 'automation-history-select',
    kind: 'select',
    sourceFile: 'src/features/automation/AutomationSummaryCard.tsx',
    cssSelectorPrefixes: ['.history-controls select'],
  },

  // ── Buttons ───────────────────────────────────────────────────────────────
  {
    id: 'sp-btn',
    kind: 'button',
    sourceFile: 'src/features/settings/SettingsPanel.tsx',
    cssSelectorPrefixes: ['.sp-btn'],
  },
  {
    id: 'settings-page-back',
    kind: 'button',
    sourceFile: 'src/features/settings/SettingsPanel.tsx',
    cssSelectorPrefixes: ['.settings-page-back'],
  },
  {
    id: 'automation-history-btn',
    kind: 'button',
    sourceFile: 'src/features/automation/AutomationSummaryCard.tsx',
    cssSelectorPrefixes: ['.history-controls button'],
  },
  {
    id: 'sidebar-tab',
    kind: 'button',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.sidebar-tab'],
  },
  {
    id: 'sidebar-icon-btn',
    kind: 'button',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.sidebar-icon-btn', '.sidebar-search-btn', '.new-note-btn'],
  },
  {
    id: 'note-row-action-btn',
    kind: 'button',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.note-action-btn', '.section-action-btn', '.note-item-actions'],
  },
  {
    id: 'calendar-view-pill',
    kind: 'button',
    sourceFile: 'src/features/calendar/CalendarViewSwitcher.tsx',
    cssSelectorPrefixes: ['.pill-row button', '.pill-row'],
  },
  {
    id: 'jira-panel-btn',
    kind: 'button',
    sourceFile: 'src/features/jira/JiraPanel.tsx',
    cssSelectorPrefixes: ['.jira-search-btn', '.jira-add-btn'],
  },
  {
    id: 'search-palette-btn',
    kind: 'button',
    sourceFile: 'src/features/search/SearchPalette.tsx',
    cssSelectorPrefixes: ['.search-esc', '.search-clear'],
  },
  {
    id: 'editor-bubble-btn',
    kind: 'button',
    sourceFile: 'src/features/notes/TiptapEditor.tsx',
    cssSelectorPrefixes: ['.bubble-btn', '.tbl-btn'],
  },

  // ── Text inputs ───────────────────────────────────────────────────────────
  {
    id: 'sp-input',
    kind: 'textInput',
    sourceFile: 'src/features/settings/SettingsPanel.tsx',
    cssSelectorPrefixes: ['.sp-input'],
  },
  {
    id: 'sp-search',
    kind: 'textInput',
    sourceFile: 'src/features/settings/SettingsPanel.tsx',
    cssSelectorPrefixes: ['.sp-search'],
  },
  {
    id: 'section-name-input',
    kind: 'textInput',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.section-name-input'],
  },
  {
    id: 'search-input',
    kind: 'textInput',
    sourceFile: 'src/features/search/SearchPalette.tsx',
    cssSelectorPrefixes: ['.search-input'],
  },
  {
    id: 'jira-search-input',
    kind: 'textInput',
    sourceFile: 'src/features/jira/JiraPanel.tsx',
    cssSelectorPrefixes: ['.jira-search-input'],
  },
  {
    id: 'calendar-date-input',
    kind: 'textInput',
    sourceFile: 'src/features/calendar/CalendarViewSwitcher.tsx',
    cssSelectorPrefixes: [".panel input[type='date']"],
  },

  // ── Textareas ─────────────────────────────────────────────────────────────
  {
    id: 'sp-textarea',
    kind: 'textarea',
    sourceFile: 'src/features/settings/SettingsPanel.tsx',
    cssSelectorPrefixes: ['.sp-textarea'],
  },

  // ── Checkboxes ────────────────────────────────────────────────────────────
  {
    id: 'task-checkbox',
    kind: 'checkbox',
    sourceFile: 'src/features/notes/TiptapEditor.tsx',
    cssSelectorPrefixes: ["ul[data-type='taskList'] li input[type='checkbox']"],
  },
  {
    id: 'sp-toggle-check',
    kind: 'checkbox',
    sourceFile: 'src/features/settings/SettingsPanel.tsx',
    cssSelectorPrefixes: ['.sp-toggle-check'],
  },
  {
    id: 'automation-field-checkbox',
    kind: 'checkbox',
    sourceFile: 'src/features/automation/AutomationSummaryCard.tsx',
    cssSelectorPrefixes: ['.field-checkbox'],
  },

  // ── Overlay_Surfaces ──────────────────────────────────────────────────────
  {
    id: 'move-popover',
    kind: 'overlay',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.move-popover'],
    overlayItemSelector: '.move-popover button',
  },
  {
    id: 'section-menu',
    kind: 'overlay',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.section-menu'],
    overlayItemSelector: '.section-menu button',
  },
  {
    id: 'search-results',
    kind: 'overlay',
    sourceFile: 'src/features/search/SearchPalette.tsx',
    cssSelectorPrefixes: ['.search-results'],
    overlayItemSelector: '.search-result-row',
  },
  {
    id: 'slash-menu',
    kind: 'overlay',
    sourceFile: 'src/features/notes/TiptapEditor.tsx',
    cssSelectorPrefixes: ['.slash-menu'],
    overlayItemSelector: '.slash-menu-item',
  },

  // ── Icon_Label_Pairs ──────────────────────────────────────────────────────
  {
    id: 'sidebar-footer-btn',
    kind: 'iconLabel',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.sidebar-footer-btn'],
  },
  {
    id: 'section-group-header',
    kind: 'iconLabel',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.section-group-header', '.section-name-btn', '.section-chevron'],
  },
  {
    id: 'note-select-btn',
    kind: 'iconLabel',
    sourceFile: 'src/features/notes/NotesSidebar.tsx',
    cssSelectorPrefixes: ['.note-select-btn'],
  },
  {
    id: 'sp-toggle-label',
    kind: 'iconLabel',
    sourceFile: 'src/features/settings/SettingsPanel.tsx',
    cssSelectorPrefixes: ['.sp-toggle-label'],
  },
  {
    id: 'automation-field-label',
    kind: 'iconLabel',
    sourceFile: 'src/features/automation/AutomationSummaryCard.tsx',
    cssSelectorPrefixes: ['.field-label'],
  },
  {
    id: 'search-input-row',
    kind: 'iconLabel',
    sourceFile: 'src/features/search/SearchPalette.tsx',
    cssSelectorPrefixes: ['.search-input-row', '.search-icon'],
  },
  {
    id: 'search-result-row',
    kind: 'iconLabel',
    sourceFile: 'src/features/search/SearchPalette.tsx',
    cssSelectorPrefixes: ['.search-result-top', '.search-result-title'],
  },
  {
    id: 'jira-result-header',
    kind: 'iconLabel',
    sourceFile: 'src/features/jira/JiraPanel.tsx',
    cssSelectorPrefixes: ['.jira-result-header', '.jira-key'],
  },
]
