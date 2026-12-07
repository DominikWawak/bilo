/**
 * Document helpers for the agent tools that go beyond the six core
 * Document_Operations: Markdown append, checklist toggling, and the task and
 * log-entry readers the stand-up brief needs.
 *
 * Same rules as `operations.ts`: pure (no clock, randomness, storage, or
 * network), never mutates its input, and never splices caller text into
 * HTML. Markdown is tokenised with `marked`'s lexer and each token becomes a
 * Tiptap JSON node, so raw HTML in the Markdown can only ever end up as
 * dropped input, never as markup. Serialisation goes through the codec, i.e.
 * the schema's own `renderHTML`, which escapes text and attribute values.
 */

import { marked, type Token, type Tokens } from 'marked'

import type { HtmlCodec, TiptapDoc } from './codec'
import type { Result } from './errors'
import { BODY_MAX_CHARS, TEXT_MAX_CHARS } from './errors'

type Mark = { readonly type: string; readonly attrs?: Record<string, unknown> }

export type JsonNode = {
  readonly type: string
  readonly attrs?: Record<string, unknown>
  readonly content?: readonly JsonNode[]
  readonly text?: string
  readonly marks?: readonly Mark[]
}

type JsonDoc = { readonly type: 'doc'; readonly content: readonly JsonNode[] }

/** Node types the BlockId extension stamps `data-bilo-id` / `data-bilo-op` on. */
const STAMPABLE = new Set(['logBlock', 'table', 'diagram', 'doodle', 'heading', 'paragraph', 'taskList'])

const SAFE_LINK = /^(https?:|mailto:)/i

const decodeEntities = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, '\u00A0')
    .replace(/&amp;/g, '&')

const textNode = (text: string, marks: readonly Mark[]): JsonNode =>
  marks.length > 0 ? { type: 'text', text, marks } : { type: 'text', text }

const paragraph = (content: readonly JsonNode[]): JsonNode =>
  content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' }

/* ── Markdown → Tiptap JSON ─────────────────────────────────────────── */

const inlineNodes = (tokens: readonly Token[] | undefined, marks: readonly Mark[] = []): JsonNode[] => {
  const out: JsonNode[] = []
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text
        if (t.tokens && t.tokens.length > 0) out.push(...inlineNodes(t.tokens, marks))
        else if (t.text) out.push(textNode(decodeEntities(t.text), marks))
        break
      }
      case 'escape':
        out.push(textNode((token as Tokens.Escape).text, marks))
        break
      case 'strong':
        out.push(...inlineNodes((token as Tokens.Strong).tokens, [...marks, { type: 'bold' }]))
        break
      case 'em':
        out.push(...inlineNodes((token as Tokens.Em).tokens, [...marks, { type: 'italic' }]))
        break
      case 'del':
        out.push(...inlineNodes((token as Tokens.Del).tokens, [...marks, { type: 'strike' }]))
        break
      case 'codespan': {
        const text = (token as Tokens.Codespan).text
        if (text) out.push(textNode(text, [...marks.filter((m) => m.type === 'link'), { type: 'code' }]))
        break
      }
      case 'link': {
        const link = token as Tokens.Link
        const linkMarks = SAFE_LINK.test(link.href) ? [...marks, { type: 'link', attrs: { href: link.href } }] : marks
        out.push(...inlineNodes(link.tokens, linkMarks))
        break
      }
      case 'image': {
        const image = token as Tokens.Image
        const label = image.text || image.href
        if (label) out.push(textNode(label, marks))
        break
      }
      case 'br':
        out.push({ type: 'hardBreak' })
        break
      case 'html':
        // Raw HTML is dropped: it is neither rendered nor kept as markup.
        break
      default: {
        const generic = token as { tokens?: Token[]; text?: string }
        if (generic.tokens) out.push(...inlineNodes(generic.tokens, marks))
        else if (generic.text) out.push(textNode(decodeEntities(generic.text), marks))
      }
    }
  }
  return out.filter((n) => n.type !== 'text' || (n.text ?? '').length > 0)
}

/** A list item's content must start with a paragraph. */
const listItemContent = (tokens: readonly Token[]): JsonNode[] => {
  const nodes = blockNodes(tokens.filter((t) => t.type !== 'checkbox'))
  if (nodes.length === 0 || nodes[0].type !== 'paragraph') return [paragraph([]), ...nodes]
  return nodes
}

const blockNodes = (tokens: readonly Token[]): JsonNode[] => {
  const out: JsonNode[] = []
  for (const token of tokens) {
    switch (token.type) {
      case 'heading': {
        const h = token as Tokens.Heading
        out.push({ type: 'heading', attrs: { level: Math.min(Math.max(h.depth, 1), 6) }, content: inlineNodes(h.tokens) })
        break
      }
      case 'paragraph':
        out.push(paragraph(inlineNodes((token as Tokens.Paragraph).tokens)))
        break
      case 'text': {
        const t = token as Tokens.Text
        out.push(paragraph(t.tokens ? inlineNodes(t.tokens) : t.text ? [textNode(decodeEntities(t.text), [])] : []))
        break
      }
      case 'list': {
        const list = token as Tokens.List
        if (list.items.some((item) => item.task)) {
          out.push({
            type: 'taskList',
            content: list.items.map((item) => ({
              type: 'taskItem',
              attrs: { checked: item.checked === true },
              content: listItemContent(item.tokens),
            })),
          })
        } else {
          const start = typeof list.start === 'number' ? list.start : 1
          out.push({
            type: list.ordered ? 'orderedList' : 'bulletList',
            ...(list.ordered && start !== 1 ? { attrs: { start } } : {}),
            content: list.items.map((item) => ({ type: 'listItem', content: listItemContent(item.tokens) })),
          })
        }
        break
      }
      case 'code': {
        const code = token as Tokens.Code
        if ((code.lang ?? '').trim().toLowerCase() === 'mermaid') {
          out.push({ type: 'diagram', attrs: { code: code.text, title: '' } })
        } else {
          out.push({
            type: 'codeBlock',
            attrs: { language: code.lang?.trim() || null },
            ...(code.text ? { content: [{ type: 'text', text: code.text }] } : {}),
          })
        }
        break
      }
      case 'blockquote': {
        const inner = blockNodes((token as Tokens.Blockquote).tokens)
        out.push({ type: 'blockquote', content: inner.length > 0 ? inner : [paragraph([])] })
        break
      }
      case 'hr':
        out.push({ type: 'horizontalRule' })
        break
      case 'table': {
        const table = token as Tokens.Table
        const cell = (type: 'tableHeader' | 'tableCell', c: Tokens.TableCell): JsonNode => ({
          type,
          content: [paragraph(inlineNodes(c.tokens))],
        })
        out.push({
          type: 'table',
          content: [
            { type: 'tableRow', content: table.header.map((c) => cell('tableHeader', c)) },
            ...table.rows.map((row) => ({ type: 'tableRow', content: row.map((c) => cell('tableCell', c)) })),
          ],
        })
        break
      }
      default:
        // space, html, def, and anything unknown: dropped.
        break
    }
  }
  return out
}

/** Converts Markdown into top-level Tiptap JSON nodes. Pure. */
export const markdownToNodes = (markdown: string): JsonNode[] => blockNodes(marked.lexer(markdown))

/* ── Shared parse/serialise helpers ─────────────────────────────────── */

const parseDoc = (body: string, codec: HtmlCodec): Result<JsonDoc> => {
  if (body.length > BODY_MAX_CHARS) {
    return { ok: false, error: { code: 'body_too_large', limit: BODY_MAX_CHARS, actual: body.length } }
  }
  try {
    const parsed = codec.parse(body || '<p></p>') as { type: string; content?: JsonNode[] }
    const content = Array.isArray(parsed.content) ? parsed.content : []
    // An empty body parses to one empty paragraph; drop it so appends do not
    // leave a blank first line.
    const isBlank = content.length === 1 && content[0].type === 'paragraph' && !content[0].content?.length
    return { ok: true, value: { type: 'doc', content: isBlank ? [] : content } }
  } catch (err) {
    return { ok: false, error: { code: 'unparseable_body', charPosition: 0, detail: err instanceof Error ? err.message : String(err) } }
  }
}

const serializeDoc = (doc: JsonDoc, codec: HtmlCodec): Result<string> => {
  try {
    return { ok: true, value: codec.serialize(doc as unknown as TiptapDoc) }
  } catch (err) {
    return { ok: false, error: { code: 'unparseable_body', charPosition: 0, detail: err instanceof Error ? err.message : String(err) } }
  }
}

const nodeText = (node: JsonNode): string => {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  if (node.type === 'jiraTicket') return String(node.attrs?.ticketKey ?? '')
  return (node.content ?? []).map(nodeText).join('')
}

/* ── append_markdown ────────────────────────────────────────────────── */

/**
 * Appends Markdown to the end of `body`. Every top-level node it creates is
 * stamped with `opId` (and a derived block id) so it can be found again.
 */
export const appendMarkdown = (
  body: string,
  markdown: string,
  opId: string,
  codec: HtmlCodec,
): Result<{ body: string; nodesAdded: number }> => {
  if (markdown.length === 0 || markdown.length > TEXT_MAX_CHARS) {
    return { ok: false, error: { code: 'schema_violation', field: 'markdown', bound: `1..${TEXT_MAX_CHARS} chars`, actual: String(markdown.length) } }
  }
  const parsed = parseDoc(body, codec)
  if (!parsed.ok) return parsed
  const added = markdownToNodes(markdown).map((node, index): JsonNode =>
    STAMPABLE.has(node.type) ? { ...node, attrs: { ...(node.attrs ?? {}), blockId: `${opId}-${index}`, opId } } : node,
  )
  if (added.length === 0) {
    return { ok: false, error: { code: 'schema_violation', field: 'markdown', bound: 'must contain text', actual: 'no content' } }
  }
  const serialized = serializeDoc({ type: 'doc', content: [...parsed.value.content, ...added] }, codec)
  if (!serialized.ok) return serialized
  return { ok: true, value: { body: serialized.value, nodesAdded: added.length } }
}

/* ── Checklist items ────────────────────────────────────────────────── */

export type TaskRef = { readonly text: string; readonly checked: boolean }

const taskLabel = (item: JsonNode): string => {
  const first = item.content?.[0]
  return first ? nodeText(first).trim() : ''
}

const collectTasks = (nodes: readonly JsonNode[], out: TaskRef[]): void => {
  for (const node of nodes) {
    if (node.type === 'taskItem') out.push({ text: taskLabel(node), checked: node.attrs?.checked === true })
    if (node.content) collectTasks(node.content, out)
  }
}

/** Every checklist item in `body`, in document order, nested ones included. */
export const listTasks = (body: string, codec: HtmlCodec): TaskRef[] => {
  if (!body.includes('taskItem') && !body.includes('taskList')) return []
  const parsed = parseDoc(body, codec)
  if (!parsed.ok) return []
  const out: TaskRef[] = []
  collectTasks(parsed.value.content, out)
  return out.filter((t) => t.text.length > 0)
}

/**
 * Sets `checked` on the first checklist item whose label equals `taskText`
 * (trimmed), falling back to the first case-insensitive substring match.
 */
export const setTaskChecked = (
  body: string,
  taskText: string,
  checked: boolean,
  codec: HtmlCodec,
): Result<{ body: string; matched: string | null; changed: boolean }> => {
  const parsed = parseDoc(body, codec)
  if (!parsed.ok) return parsed

  const wanted = taskText.trim()
  const tasks: TaskRef[] = []
  collectTasks(parsed.value.content, tasks)
  const exact = tasks.find((t) => t.text === wanted)
  const loose = exact ?? tasks.find((t) => t.text.toLowerCase().includes(wanted.toLowerCase()))
  if (!loose) return { ok: true, value: { body, matched: null, changed: false } }

  let done = false
  const visit = (nodes: readonly JsonNode[]): JsonNode[] =>
    nodes.map((node) => {
      if (!done && node.type === 'taskItem' && taskLabel(node) === loose.text) {
        done = true
        return { ...node, attrs: { ...(node.attrs ?? {}), checked } }
      }
      return node.content ? { ...node, content: visit(node.content) } : node
    })

  if (loose.checked === checked) return { ok: true, value: { body, matched: loose.text, changed: false } }
  const serialized = serializeDoc({ type: 'doc', content: visit(parsed.value.content) }, codec)
  if (!serialized.ok) return serialized
  return { ok: true, value: { body: serialized.value, matched: loose.text, changed: true } }
}

/* ── Log entries ────────────────────────────────────────────────────── */

export type LogEntryRef = { readonly date: string; readonly text: string }

/** Every `logBlock` in `body` with its date and flattened text. */
export const listLogEntries = (body: string, codec: HtmlCodec): LogEntryRef[] => {
  if (!body.includes('data-log-block')) return []
  const parsed = parseDoc(body, codec)
  if (!parsed.ok) return []
  const out: LogEntryRef[] = []
  const visit = (nodes: readonly JsonNode[]) => {
    for (const node of nodes) {
      if (node.type === 'logBlock' && typeof node.attrs?.date === 'string') {
        const text = (node.content ?? []).map(nodeText).filter((t) => t.trim()).join('\n').trim()
        if (text) out.push({ date: node.attrs.date, text })
      } else if (node.content) {
        visit(node.content)
      }
    }
  }
  visit(parsed.value.content)
  return out
}

/** Plain text of a body, one line per block. */
export const bodyToPlainText = (body: string, codec: HtmlCodec): string => {
  const parsed = parseDoc(body, codec)
  if (!parsed.ok) return ''
  return parsed.value.content.map(nodeText).filter((t) => t.trim()).join('\n')
}

/* ── Body → Markdown (what agents read back) ────────────────────────── */

const inlineMarkdown = (nodes: readonly JsonNode[] | undefined): string =>
  (nodes ?? [])
    .map((node) => {
      if (node.type === 'hardBreak') return '\n'
      if (node.type === 'jiraTicket') {
        const key = String(node.attrs?.ticketKey ?? '')
        const url = String(node.attrs?.url ?? '')
        return url ? `[${key}](${url})` : key
      }
      if (node.type !== 'text') return inlineMarkdown(node.content)
      let text = node.text ?? ''
      const marks = node.marks ?? []
      if (marks.some((m) => m.type === 'code')) text = `\`${text}\``
      if (marks.some((m) => m.type === 'bold')) text = `**${text}**`
      if (marks.some((m) => m.type === 'italic')) text = `*${text}*`
      if (marks.some((m) => m.type === 'strike')) text = `~~${text}~~`
      const link = marks.find((m) => m.type === 'link')
      if (link && typeof link.attrs?.href === 'string') text = `[${text}](${link.attrs.href})`
      return text
    })
    .join('')

const indent = (text: string, prefix: string): string =>
  text
    .split('\n')
    .map((line, i) => (i === 0 ? line : `${prefix}${line}`))
    .join('\n')

const blockMarkdown = (node: JsonNode): string => {
  switch (node.type) {
    case 'paragraph':
      return inlineMarkdown(node.content)
    case 'heading':
      return `${'#'.repeat(Number(node.attrs?.level ?? 1))} ${inlineMarkdown(node.content)}`
    case 'bulletList':
      return (node.content ?? []).map((item) => `- ${indent(blocksMarkdown(item.content ?? []), '  ')}`).join('\n')
    case 'orderedList': {
      const start = Number(node.attrs?.start ?? 1)
      return (node.content ?? []).map((item, i) => `${start + i}. ${indent(blocksMarkdown(item.content ?? []), '   ')}`).join('\n')
    }
    case 'taskList':
      return (node.content ?? [])
        .map((item) => `- [${item.attrs?.checked === true ? 'x' : ' '}] ${indent(blocksMarkdown(item.content ?? []), '  ')}`)
        .join('\n')
    case 'codeBlock':
      return `\`\`\`${node.attrs?.language ?? ''}\n${nodeText(node)}\n\`\`\``
    case 'blockquote':
      return blocksMarkdown(node.content ?? [])
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')
    case 'horizontalRule':
      return '---'
    case 'logBlock':
      return `**Log ${String(node.attrs?.date ?? '')}**\n${blocksMarkdown(node.content ?? [])}`
    case 'diagram':
      return `\`\`\`mermaid\n${String(node.attrs?.code ?? '')}\n\`\`\``
    case 'table': {
      const rows = (node.content ?? []).map((row) =>
        (row.content ?? []).map((cell) => blocksMarkdown(cell.content ?? []).replace(/\n/g, ' ').replace(/\|/g, '\\|')),
      )
      if (rows.length === 0) return ''
      const width = Math.max(...rows.map((r) => r.length))
      const pad = (r: string[]) => [...r, ...Array(width - r.length).fill('')]
      const [head, ...rest] = rows
      return [`| ${pad(head).join(' | ')} |`, `| ${Array(width).fill('---').join(' | ')} |`, ...rest.map((r) => `| ${pad(r).join(' | ')} |`)].join('\n')
    }
    case 'image':
      return `[image: ${String(node.attrs?.alt ?? '')}]`
    case 'doodle':
      return '[sketch]'
    case 'pdfAttachment':
      return `[pdf: ${String(node.attrs?.filename ?? '')}]`
    case 'calculator':
      return '[calculator]'
    default:
      return node.content ? blocksMarkdown(node.content) : nodeText(node)
  }
}

const blocksMarkdown = (nodes: readonly JsonNode[]): string =>
  nodes
    .map(blockMarkdown)
    .filter((t) => t.length > 0)
    .join('\n\n')

/** A Markdown rendering of a note body, for agents to read. */
export const bodyToMarkdown = (body: string, codec: HtmlCodec): string => {
  const parsed = parseDoc(body, codec)
  if (!parsed.ok) return ''
  return blocksMarkdown(parsed.value.content)
}
