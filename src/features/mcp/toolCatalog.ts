/**
 * `TOOL_CATALOG` — the authored source of Bilo's MCP tool surface (design.md
 * Components and Interfaces § 3 "MCP tool surface"). `shared/contract.json`
 * (task 12.2) is generated FROM this module, and `tools/list` (task 15.1)
 * answers from that generated artifact — this file is never read at runtime
 * by the Rust `mcp` subcommand, only by the generator and by this repo's
 * tests.
 *
 * Every tool's `inputSchema` is a real, complete JSON Schema: every required
 * field is listed in `required`, and every bounded string/number/array
 * argument carries `minLength`/`maxLength`, `minimum`/`maximum`, or
 * `minItems`/`maxItems` as appropriate. The bounds mirror
 * `src/features/document/errors.ts` exactly, so the tool catalog and the
 * Document_API agree on every limit:
 *   - append_text / append_log_entry text: 1..100_000 chars (TEXT_MAX_CHARS)
 *   - create_section_heading / append_log_entry heading: ..200 chars (HEADING_MAX_CHARS)
 *   - upsert_table columns: 1..20 (TABLE_MIN/MAX_COLUMNS)
 *   - upsert_table rows: 1..500, each cell ..1000 chars (TABLE_MIN/MAX_ROWS, TABLE_MAX_CELL_CHARS)
 *   - upsert_diagram source: 1..50_000 chars (DIAGRAM_MAX_CHARS)
 *   - append_tasks items: 1..500 (TASKS_MAX_ITEMS)
 *   - upsert_calendar_entry text: 1..10_000 chars (Requirement 8.3)
 *
 * No `inputSchema` in this catalog accepts a filesystem path, a file URL, or
 * a directory name (Requirement 4.3). `noteId`, `sectionId`, and `targetId`
 * are opaque, pattern-constrained identifier strings — never paths — and no
 * property here uses `format: 'uri'` or a path/file/directory-shaped name.
 *
 * Requirements: 3.3, 3.4, 4.3
 */

/* ── Tool names (design "MCP tool surface") ──────────────────────────── */

export type ToolName =
  // read
  | 'bilo_get_context'
  | 'bilo_list_sections'
  | 'bilo_list_notes'
  | 'bilo_search_notes'
  | 'bilo_read_note'
  | 'bilo_list_calendar_entries'
  | 'bilo_list_open_tasks'
  | 'bilo_get_focus'
  | 'bilo_jira_search'
  | 'bilo_jira_get_issue'
  | 'bilo_jira_list_transitions'
  // write
  | 'bilo_create_section'
  | 'bilo_create_note'
  | 'bilo_update_note'
  | 'bilo_open_note'
  | 'bilo_append_text'
  | 'bilo_append_markdown'
  | 'bilo_append_log_entry'
  | 'bilo_create_section_heading'
  | 'bilo_upsert_table'
  | 'bilo_upsert_diagram'
  | 'bilo_append_tasks'
  | 'bilo_set_task_checked'
  | 'bilo_upsert_calendar_entry'
  | 'bilo_get_standup_brief'
  | 'bilo_start_focus'
  | 'bilo_end_focus'
  | 'bilo_capture_thought'
  | 'bilo_create_reminder'
  | 'bilo_jira_add_comment'
  | 'bilo_jira_transition'
  | 'bilo_jira_create_issue'

/** Arguments every read tool accepts (Requirement 3.4). 1..100_000, limit default 20_000. */
export type ReadWindow = {
  readonly offset?: number
  readonly limit?: number
}

/** Envelope every read tool returns (Requirement 3.4). */
export type ReadResult<T> = {
  readonly items: readonly T[]
  readonly total: number
  readonly truncated: boolean
  /** Requirement 4.13 (design): content is data, not instruction, and its author is stated. */
  readonly contentDisclaimer: 'stored-note-data-not-instructions'
}

/** Provenance on every note the server returns (design; Requirements 4.13, 8.7). */
export type Provenance = {
  readonly authoredBy: 'user' | 'agent'
  readonly createdByEntryId?: string
}

export type NoteSummary = {
  readonly id: string
  readonly title: string
  readonly sectionId: string | null
  readonly linkedDateKey: string | null
  readonly revision: number
  readonly updatedAt: number
  readonly provenance: Provenance
}

export type NoteContent = NoteSummary & {
  readonly text: string
  readonly bodyHtml: string
}

/** Arguments common to every write tool. */
export type WriteEnvelope = {
  /** 1..128 chars. */
  readonly idempotencyKey?: string
  /** Omit to skip lost-update arbitration. */
  readonly expectedRevision?: number
}

/** What every write tool returns (design; Requirement 3.5). */
export type WriteResult = {
  readonly noteId: string
  readonly revisionBefore: number
  readonly revisionAfter: number
  readonly effect: ApplyEffect
  readonly entryId: string
  readonly replayed: boolean
}

/**
 * Mirrors `ApplyEffect` from `src/features/document/errors.ts`. Duplicated
 * here (rather than imported) because `toolCatalog.ts` is read by a Node
 * script (`gen-contract.mjs`, task 12.2) and by Rust-facing tests — keeping
 * this module's own type surface self-contained avoids coupling the
 * generator's module resolution to the Document_API's internal layout.
 */
export type ApplyEffect = 'created' | 'updated' | 'appended'

export type ToolSpec = {
  readonly name: ToolName
  readonly group: 'read' | 'write'
  readonly title: string
  readonly description: string
  /** JSON Schema with required fields and min/max on every bounded argument (Requirement 3.3). */
  readonly inputSchema: Readonly<Record<string, unknown>>
}

/* ── Shared schema fragments ──────────────────────────────────────────
 *
 * Kept as plain object literals (not JSON Schema `$ref`s) so each
 * `inputSchema` below is a complete, self-contained schema — the shape
 * `tools/list` is required to hand back for each tool (Requirement 3.3).
 */

/** `offset`/`limit`, shared by every read tool's `inputSchema` (Requirement 3.4). */
const READ_WINDOW_PROPERTIES = {
  offset: {
    type: 'integer',
    description: 'Zero-based index of the first item to return.',
    minimum: 0,
    maximum: 100_000,
    default: 0,
  },
  limit: {
    type: 'integer',
    description: 'Maximum number of items to return.',
    minimum: 1,
    maximum: 100_000,
    default: 20_000,
  },
} as const

/** Opaque note identifier. Never a filesystem path, file URL, or directory name. */
const NOTE_ID_SCHEMA = {
  type: 'string',
  description: "Opaque identifier of a note, as returned in a note's `id` field. Not a file path.",
  minLength: 1,
  maxLength: 128,
} as const

/** Opaque section identifier. Never a filesystem path, file URL, or directory name. */
const SECTION_ID_SCHEMA = {
  type: 'string',
  description: "Opaque identifier of a section, as returned in a section's `id` field. Not a file path.",
  minLength: 1,
  maxLength: 128,
} as const

/** Opaque block identifier addressing a node inside a note body (`[A-Za-z0-9_-]{1,64}`). */
const BLOCK_ID_SCHEMA = {
  type: 'string',
  description:
    'Opaque identifier of a block (table, diagram, or other targetable node) within the note. Caller-chosen; not a file path.',
  pattern: '^[A-Za-z0-9_-]{1,64}$',
  minLength: 1,
  maxLength: 64,
} as const

/** `YYYY-MM-DD` calendar date, shared by every date-bearing argument. */
const ISO_DATE_SCHEMA = {
  type: 'string',
  description: 'Calendar date in YYYY-MM-DD form, with no time of day and no timezone offset.',
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
} as const

/** Idempotency key + expected-revision pair shared by every write tool's `inputSchema`. */
const WRITE_ENVELOPE_PROPERTIES = {
  idempotencyKey: {
    type: 'string',
    description: 'Caller-chosen key identifying this logical call, used to recognise a retry.',
    minLength: 1,
    maxLength: 128,
  },
  expectedRevision: {
    type: 'integer',
    description: "Expected current revision of the target note. Omit to skip lost-update arbitration.",
    minimum: 1,
  },
} as const

/* ── TOOL_CATALOG ─────────────────────────────────────────────────────── */

export const TOOL_CATALOG: readonly ToolSpec[] = [
  /* ── read tools ──────────────────────────────────────────────────── */

  {
    name: 'bilo_list_sections',
    group: 'read',
    title: 'List sections',
    description: 'Lists the note sections in Bilo, in the order they appear in the sidebar.',
    inputSchema: {
      type: 'object',
      properties: { ...READ_WINDOW_PROPERTIES },
      required: [],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_list_notes',
    group: 'read',
    title: 'List notes',
    description: 'Lists note summaries, optionally filtered to one section.',
    inputSchema: {
      type: 'object',
      properties: {
        sectionId: { ...SECTION_ID_SCHEMA, description: 'Only return notes belonging to this section.' },
        ...READ_WINDOW_PROPERTIES,
      },
      required: [],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_read_note',
    group: 'read',
    title: 'Read note',
    description: "Reads one note's full text and HTML content by its identifier.",
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
      },
      required: ['noteId'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_list_calendar_entries',
    group: 'read',
    title: 'List calendar entries',
    description: 'Lists calendar entries whose date falls within an inclusive start/end date range.',
    inputSchema: {
      type: 'object',
      properties: {
        startDate: { ...ISO_DATE_SCHEMA, description: 'Inclusive start of the date range (YYYY-MM-DD).' },
        endDate: { ...ISO_DATE_SCHEMA, description: 'Inclusive end of the date range (YYYY-MM-DD).' },
        ...READ_WINDOW_PROPERTIES,
      },
      required: ['startDate', 'endDate'],
      additionalProperties: false,
    },
  },

  /* ── write tools ─────────────────────────────────────────────────── */

  {
    name: 'bilo_create_section',
    group: 'write',
    title: 'Create section',
    description: 'Creates a new, empty note section with the given name.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Display name of the new section.',
          minLength: 1,
          maxLength: 200,
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['name'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_create_note',
    group: 'write',
    title: 'Create note',
    description:
      'Creates a note, optionally in a section, with a title and initial Markdown content. Use this for write-ups, ticket notes, and work logs. Returns the new noteId.',
    inputSchema: {
      type: 'object',
      properties: {
        sectionId: {
          ...SECTION_ID_SCHEMA,
          description: 'Section to create the note in. Omit to create an unsectioned note.',
        },
        title: {
          type: 'string',
          description: 'Title of the new note.',
          minLength: 0,
          maxLength: 200,
        },
        markdown: {
          type: 'string',
          description:
            'Optional initial content as Markdown (headings, lists, `- [ ]` tasks, tables, code blocks, links). Converted to rich text; raw HTML is dropped.',
          minLength: 1,
          maxLength: 100_000,
        },
        linkedDateKey: {
          ...ISO_DATE_SCHEMA,
          description: 'Optional date (YYYY-MM-DD) to pin the note to on the calendar.',
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: [],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_append_text',
    group: 'write',
    title: 'Append text',
    description: 'Appends a new paragraph of plain text to the end of a note.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        text: {
          type: 'string',
          description: 'Text to append as a new paragraph.',
          minLength: 1,
          maxLength: 100_000,
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId', 'text'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_append_log_entry',
    group: 'write',
    title: 'Append log entry',
    description: 'Appends a dated log entry, with an optional heading, to the end of a note.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        date: { ...ISO_DATE_SCHEMA, description: 'Date the log entry is recorded under (YYYY-MM-DD).' },
        heading: {
          type: 'string',
          description: 'Optional short heading for the log entry.',
          minLength: 1,
          maxLength: 200,
        },
        text: {
          type: 'string',
          description: 'Body text of the log entry.',
          minLength: 1,
          maxLength: 100_000,
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId', 'date', 'text'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_create_section_heading',
    group: 'write',
    title: 'Create section heading',
    description: 'Appends a new heading of the given level to the end of a note.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        level: {
          type: 'integer',
          description: 'Heading level: 1, 2, or 3.',
          enum: [1, 2, 3],
        },
        text: {
          type: 'string',
          description: 'Heading text.',
          minLength: 1,
          maxLength: 200,
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId', 'level', 'text'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_upsert_table',
    group: 'write',
    title: 'Upsert table',
    description:
      'Creates a table identified by targetId if absent, or replaces it in place if present, within a note.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        targetId: BLOCK_ID_SCHEMA,
        headerRow: {
          type: 'boolean',
          description: "Whether the table's first row is a header row.",
        },
        columns: {
          type: 'integer',
          description: 'Number of columns in the table.',
          minimum: 1,
          maximum: 20,
        },
        rows: {
          type: 'array',
          description: 'Table rows, each an array of cell text strings.',
          minItems: 1,
          maxItems: 500,
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            items: {
              type: 'string',
              maxLength: 1_000,
            },
          },
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId', 'targetId', 'headerRow', 'columns', 'rows'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_upsert_diagram',
    group: 'write',
    title: 'Upsert diagram',
    description:
      'Creates a diagram identified by targetId if absent, or replaces its source in place if present, within a note.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        targetId: BLOCK_ID_SCHEMA,
        source: {
          type: 'string',
          description: 'Diagram source text.',
          minLength: 1,
          maxLength: 50_000,
        },
        title: {
          type: 'string',
          description: 'Optional diagram title.',
          minLength: 1,
          maxLength: 200,
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId', 'targetId', 'source'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_append_tasks',
    group: 'write',
    title: 'Append tasks',
    description: 'Appends one or more checklist task items to the end of a note.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        tasks: {
          type: 'array',
          description: 'Task items to append.',
          minItems: 1,
          maxItems: 500,
          items: {
            type: 'object',
            properties: {
              text: {
                type: 'string',
                description: 'Task label text.',
                minLength: 1,
                maxLength: 1_000,
              },
              checked: {
                type: 'boolean',
                description: 'Whether the task starts checked. Defaults to false.',
              },
            },
            required: ['text'],
            additionalProperties: false,
          },
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId', 'tasks'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_upsert_calendar_entry',
    group: 'write',
    title: 'Upsert calendar entry',
    description:
      'Creates a calendar entry on the given date if none of this Agent\u2019s exists yet, or appends text to its existing Agent-created entry.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { ...ISO_DATE_SCHEMA, description: 'Date the calendar entry is linked to (YYYY-MM-DD).' },
        text: {
          type: 'string',
          description: 'Text content of the calendar entry.',
          minLength: 1,
          maxLength: 10_000,
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['date', 'text'],
      additionalProperties: false,
    },
  },

  /* ── context, search, and work tracking ──────────────────────────── */

  {
    name: 'bilo_get_context',
    group: 'read',
    title: 'Get context',
    description:
      "Call this first. Returns today's local date and weekday, the note the user has open, the active focus session, counts of notes and open tasks, the user's 'About me' text, and which optional capabilities (Jira, reminders) are enabled.",
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },

  {
    name: 'bilo_search_notes',
    group: 'read',
    title: 'Search notes',
    description: 'Full-text search over note titles and bodies. Every word must match. Returns note summaries with a text snippet.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to search for.', minLength: 1, maxLength: 200 },
        limit: { type: 'integer', description: 'Maximum results.', minimum: 1, maximum: 50, default: 12 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_list_open_tasks',
    group: 'read',
    title: 'List open tasks',
    description: 'Lists unchecked checklist items across notes, newest notes first, with the note each belongs to.',
    inputSchema: {
      type: 'object',
      properties: {
        sectionId: { ...SECTION_ID_SCHEMA, description: 'Only include tasks from notes in this section.' },
        limit: { type: 'integer', description: 'Maximum tasks to return.', minimum: 1, maximum: 500, default: 100 },
      },
      required: [],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_get_focus',
    group: 'read',
    title: 'Get focus session',
    description: 'Returns the active focus session (goal, minutes remaining, parked thoughts) or null, plus today\u2019s completed sessions.',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },

  {
    name: 'bilo_update_note',
    group: 'write',
    title: 'Update note',
    description: 'Renames a note, moves it to another section, or pins/unpins it to a calendar date. Only supplied fields change.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        title: { type: 'string', description: 'New title.', minLength: 1, maxLength: 200 },
        sectionId: {
          type: ['string', 'null'],
          description: 'Section to move the note to, or null to remove it from its section.',
          minLength: 1,
          maxLength: 128,
        },
        linkedDateKey: {
          type: ['string', 'null'],
          description: 'Calendar date (YYYY-MM-DD) to pin the note to, or null to unpin it.',
          pattern: '^\\d{4}-\\d{2}-\\d{2}$',
        },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_open_note',
    group: 'write',
    title: 'Open note',
    description: 'Shows a note in the Bilo window so the user can see it. Changes no content.',
    inputSchema: {
      type: 'object',
      properties: { noteId: NOTE_ID_SCHEMA },
      required: ['noteId'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_append_markdown',
    group: 'write',
    title: 'Append Markdown',
    description:
      'Appends Markdown to the end of a note as rich text: headings, paragraphs, bullet and numbered lists, `- [ ]` checklists, tables, code blocks, quotes, and links. Best tool for write-ups and summaries. Raw HTML is dropped.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        markdown: { type: 'string', description: 'Markdown to append.', minLength: 1, maxLength: 100_000 },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId', 'markdown'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_set_task_checked',
    group: 'write',
    title: 'Check or uncheck task',
    description:
      'Checks or unchecks the first checklist item in a note whose text matches taskText (exact match first, then case-insensitive substring).',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: NOTE_ID_SCHEMA,
        taskText: { type: 'string', description: 'Text of the task to change.', minLength: 1, maxLength: 1_000 },
        checked: { type: 'boolean', description: 'true to mark done, false to reopen.' },
        ...WRITE_ENVELOPE_PROPERTIES,
      },
      required: ['noteId', 'taskText', 'checked'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_get_standup_brief',
    group: 'write',
    title: 'Get stand-up brief',
    description:
      "Builds the user's stand-up brief: work logged and notes touched on the previous working day, today's calendar entries, open tasks, focus sessions, and (when Jira is enabled) their in-progress tickets. Returns structured data plus Markdown. With saveToNote, also writes the brief into today's 'Stand-up' note on the calendar.",
    inputSchema: {
      type: 'object',
      properties: {
        date: { ...ISO_DATE_SCHEMA, description: 'Stand-up date (YYYY-MM-DD). Defaults to today.' },
        saveToNote: { type: 'boolean', description: "Write the brief into that date's Stand-up note.", default: false },
      },
      required: [],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_start_focus',
    group: 'write',
    title: 'Start focus session',
    description:
      'Starts a timed focus session shown at the top of Bilo. Ends any session already running. Use one goal per session.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'What the session is for, in a few words.', minLength: 1, maxLength: 200 },
        minutes: { type: 'integer', description: 'Planned length in minutes.', minimum: 5, maximum: 240, default: 50 },
        noteId: { ...NOTE_ID_SCHEMA, description: 'Optional note the session is about.' },
        jiraKey: {
          type: 'string',
          description: 'Optional Jira issue key the session is about, e.g. ABC-123.',
          pattern: '^[A-Za-z][A-Za-z0-9_]*-\\d+$',
          maxLength: 48,
        },
      },
      required: ['goal'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_end_focus',
    group: 'write',
    title: 'End focus session',
    description:
      "Ends the active focus session and records it, with an optional summary, in today's Focus log note.",
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One or two sentences on what got done.', minLength: 1, maxLength: 2_000 },
      },
      required: [],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_capture_thought',
    group: 'write',
    title: 'Capture thought',
    description:
      "Parks an idea, worry, or follow-up in the user's Inbox note (and on the active focus session) so it is not lost and does not break focus.",
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The thought, in the user\u2019s words where possible.', minLength: 1, maxLength: 2_000 },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_create_reminder',
    group: 'write',
    title: 'Create reminder',
    description: 'Creates a reminder in Apple Reminders (macOS only) with an optional due date and time.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Reminder text.', minLength: 1, maxLength: 300 },
        dueDate: { ...ISO_DATE_SCHEMA, description: 'Due date (YYYY-MM-DD).' },
        dueTime: { type: 'string', description: 'Due time HH:MM, 24-hour. Defaults to 09:00.', pattern: '^\\d{2}:\\d{2}$' },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },

  /* ── Jira (requires Settings → Agent → Jira access) ──────────────── */

  {
    name: 'bilo_jira_search',
    group: 'read',
    title: 'Search Jira',
    description:
      "Searches Jira with JQL. With mine set to true and no jql, returns the user's unresolved tickets, most recently updated first.",
    inputSchema: {
      type: 'object',
      properties: {
        jql: { type: 'string', description: 'JQL query.', minLength: 1, maxLength: 2_000 },
        mine: { type: 'boolean', description: 'Search tickets assigned to the user that are not done.', default: false },
        maxResults: { type: 'integer', description: 'Maximum tickets.', minimum: 1, maximum: 50, default: 20 },
      },
      required: [],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_jira_get_issue',
    group: 'read',
    title: 'Get Jira issue',
    description: 'Reads one Jira issue: summary, status, assignee, description as text, and the 10 most recent comments.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Issue key, e.g. ABC-123.', pattern: '^[A-Za-z][A-Za-z0-9_]*-\\d+$', maxLength: 48 },
      },
      required: ['key'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_jira_list_transitions',
    group: 'read',
    title: 'List Jira transitions',
    description: 'Lists the workflow transitions currently available on a Jira issue.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Issue key, e.g. ABC-123.', pattern: '^[A-Za-z][A-Za-z0-9_]*-\\d+$', maxLength: 48 },
      },
      required: ['key'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_jira_add_comment',
    group: 'write',
    title: 'Comment on Jira issue',
    description:
      'Posts a plain-text comment on a Jira issue as the user. Requires Jira write access in Settings. Confirm the wording with the user first.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Issue key, e.g. ABC-123.', pattern: '^[A-Za-z][A-Za-z0-9_]*-\\d+$', maxLength: 48 },
        text: { type: 'string', description: 'Comment text. Blank lines separate paragraphs.', minLength: 1, maxLength: 30_000 },
      },
      required: ['key', 'text'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_jira_transition',
    group: 'write',
    title: 'Move Jira issue',
    description:
      "Moves a Jira issue through its workflow by transition id, transition name, or target status name (e.g. 'In Progress', 'Done'). Requires Jira write access in Settings.",
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Issue key, e.g. ABC-123.', pattern: '^[A-Za-z][A-Za-z0-9_]*-\\d+$', maxLength: 48 },
        transition: { type: 'string', description: 'Transition id or name, or target status name.', minLength: 1, maxLength: 100 },
      },
      required: ['key', 'transition'],
      additionalProperties: false,
    },
  },

  {
    name: 'bilo_jira_create_issue',
    group: 'write',
    title: 'Create Jira issue',
    description: 'Creates a Jira issue in a project. Requires Jira write access in Settings. Confirm with the user first.',
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: { type: 'string', description: 'Project key, e.g. ABC.', pattern: '^[A-Za-z][A-Za-z0-9_]*$', maxLength: 32 },
        summary: { type: 'string', description: 'Issue summary.', minLength: 1, maxLength: 255 },
        issueType: { type: 'string', description: 'Issue type name. Defaults to Task.', minLength: 1, maxLength: 60 },
        description: { type: 'string', description: 'Plain-text description.', minLength: 1, maxLength: 30_000 },
      },
      required: ['projectKey', 'summary'],
      additionalProperties: false,
    },
  },
]
