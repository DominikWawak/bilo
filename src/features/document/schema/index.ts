import type { AnyExtension } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import { Table } from '@tiptap/extension-table'
import { TableRow } from '@tiptap/extension-table-row'
import { TableCell } from '@tiptap/extension-table-cell'
import { TableHeader } from '@tiptap/extension-table-header'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Highlight from '@tiptap/extension-highlight'

import { LogBlock } from './logBlock'
import { JiraTicketNode } from './jiraTicket'
import { DiagramNode } from './diagram'
import { DoodleNode } from './doodle'
import { CalcNode } from './calculator'
import { ImageNode } from './image'
import { PdfNode } from './pdfAttachment'
import { ReminderMark } from './reminderBadge'
import { BlockId } from './blockId'

/**
 * The single shared Tiptap extension array, imported by both the editor
 * (`src/features/notes/TiptapEditor.tsx`, which attaches NodeViews via
 * `.extend()`) and the pure Document_API codecs (`src/features/document/codec.ts`).
 * A parse in Node and a parse in the webview must agree on this schema
 * (design AD-4) — there is exactly one definition of it, here.
 *
 * Node set: the requirements enumerate 16 node types
 * (`paragraph`, `heading`, `bulletList`, `orderedList`, `listItem`,
 * `taskList`, `taskItem`, `table`, `codeBlock`, `blockquote`, `logBlock`,
 * `diagram`, `doodle`, `calculator`, `image`, `jiraTicket`). This array is a
 * deliberate superset — it also configures `pdfAttachment` plus the
 * `link` / `highlight` / `reminderBadge` marks, because dropping any of them
 * on parse would destroy content already present in existing note bodies
 * (design Deviation D-1).
 */
export const documentExtensions: AnyExtension[] = [
  StarterKit,
  Link.configure({
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' },
  }),
  Table.configure({ resizable: false }),
  TableRow,
  TableCell,
  TableHeader,
  TaskList,
  TaskItem.configure({ nested: true }),
  Highlight.configure({ multicolor: false }),
  ReminderMark,
  LogBlock,
  JiraTicketNode,
  DiagramNode,
  DoodleNode,
  CalcNode,
  ImageNode,
  PdfNode,
  BlockId,
]
