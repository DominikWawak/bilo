import { describe, expect, it } from 'vitest'
import {
  JIRA_SEPARATOR,
  isExistingSeparator,
  planJiraBackspace,
  planJiraInsert,
  planJiraInsertInText,
  type JiraBackspaceContext,
} from './jiraInsert'

describe('planJiraInsert', () => {
  it('emits one separator at the end of a paragraph', () => {
    const plan = planJiraInsert({ textAfter: '', insertPos: 10 })
    expect(plan.emitSeparator).toBe(true)
    expect(plan.separator).toBe(JIRA_SEPARATOR)
    expect(plan.separatorPos).toBe(11)
    expect(plan.caretPos).toBe(12)
    expect(plan.followingChar).toBeNull()
  })

  it('emits one separator between two existing characters', () => {
    const plan = planJiraInsert({ textAfter: 'and more', insertPos: 4 })
    expect(plan.emitSeparator).toBe(true)
    expect(plan.caretPos).toBe(6)
    expect(plan.followingChar).toBe('a')
  })

  it('emits one separator before punctuation', () => {
    expect(planJiraInsert({ textAfter: '.', insertPos: 1 }).emitSeparator).toBe(true)
  })

  it('emits no separator when a space already follows', () => {
    const plan = planJiraInsert({ textAfter: ' tail', insertPos: 3 })
    expect(plan.emitSeparator).toBe(false)
    expect(plan.separator).toBe('')
    expect(plan.separatorPos).toBeNull()
    expect(plan.caretPos).toBe(4)
  })

  it('emits no separator when a non-breaking space already follows', () => {
    const plan = planJiraInsert({ textAfter: `${JIRA_SEPARATOR}tail`, insertPos: 3 })
    expect(plan.emitSeparator).toBe(false)
    expect(plan.caretPos).toBe(4)
  })

  it('accounts for a node wider than one position', () => {
    const plan = planJiraInsert({ textAfter: 'x', insertPos: 5, nodeSize: 3 })
    expect(plan.separatorPos).toBe(8)
    expect(plan.caretPos).toBe(9)
  })
})

describe('planJiraInsertInText', () => {
  it('reads the following character from the block text', () => {
    const plan = planJiraInsertInText('hello world', 5)
    expect(plan.emitSeparator).toBe(false)
    expect(plan.followingChar).toBe(' ')
    expect(plan.caretPos).toBe(6)
  })

  it('treats the end of the text as nothing following', () => {
    const plan = planJiraInsertInText('hello', 5)
    expect(plan.emitSeparator).toBe(true)
    expect(plan.caretPos).toBe(7)
  })

  it('clamps out-of-range offsets', () => {
    expect(planJiraInsertInText('abc', -4).followingChar).toBe('a')
    expect(planJiraInsertInText('abc', 99).followingChar).toBeNull()
  })

  it('keeps the document position independent of the text offset', () => {
    const plan = planJiraInsertInText('abc', 1, { insertPos: 42 })
    expect(plan.separatorPos).toBe(43)
    expect(plan.caretPos).toBe(44)
  })
})

describe('isExistingSeparator', () => {
  it('accepts space and non-breaking space', () => {
    expect(isExistingSeparator(' ')).toBe(true)
    expect(isExistingSeparator(JIRA_SEPARATOR)).toBe(true)
  })

  it('rejects content characters and nothing', () => {
    expect(isExistingSeparator('a')).toBe(false)
    expect(isExistingSeparator('.')).toBe(false)
    expect(isExistingSeparator('')).toBe(false)
    expect(isExistingSeparator(null)).toBe(false)
  })
})
describe('planJiraBackspace', () => {
  const at = (overrides: Partial<JiraBackspaceContext> = {}): JiraBackspaceContext => ({
    caretPos: 10,
    selectionEmpty: true,
    charBefore: null,
    chipBeforeCaret: false,
    chipBeforeChar: false,
    ...overrides,
  })

  it('deletes only the separator when the caret follows a chip separator', () => {
    const plan = planJiraBackspace(at({ charBefore: JIRA_SEPARATOR, chipBeforeChar: true }))
    expect(plan.action).toBe('delete-separator')
    expect(plan.from).toBe(9)
    expect(plan.to).toBe(10)
    // Caret immediately after the chip, which the deletion leaves in place.
    expect(plan.caretPos).toBe(9)
  })

  it('deletes the whole chip when the caret follows it directly', () => {
    const plan = planJiraBackspace(at({ chipBeforeCaret: true }))
    expect(plan.action).toBe('delete-node')
    expect(plan.from).toBe(9)
    expect(plan.to).toBe(10)
    expect(plan.caretPos).toBe(9)
  })

  it('deletes a chip wider than one position whole', () => {
    const plan = planJiraBackspace(at({ chipBeforeCaret: true, chipSize: 3 }))
    expect(plan.from).toBe(7)
    expect(plan.to).toBe(10)
  })

  it('leaves a separator that does not belong to a chip alone', () => {
    const plan = planJiraBackspace(at({ charBefore: JIRA_SEPARATOR, chipBeforeChar: false }))
    expect(plan.action).toBe('none')
    expect(plan.from).toBeNull()
  })

  it('leaves an ordinary space after a chip to default handling', () => {
    expect(planJiraBackspace(at({ charBefore: ' ', chipBeforeChar: true })).action).toBe('none')
  })

  it('leaves ordinary text alone', () => {
    expect(planJiraBackspace(at({ charBefore: 'a' })).action).toBe('none')
    expect(planJiraBackspace(at({ charBefore: 'a', chipBeforeChar: true })).action).toBe('none')
  })

  it('leaves a non-chip inline node behind the caret alone', () => {
    expect(planJiraBackspace(at({ chipBeforeCaret: false })).action).toBe('none')
  })

  it('claims nothing when the selection is a range', () => {
    expect(planJiraBackspace(at({ selectionEmpty: false, chipBeforeCaret: true })).action).toBe('none')
    expect(
      planJiraBackspace(
        at({ selectionEmpty: false, charBefore: JIRA_SEPARATOR, chipBeforeChar: true }),
      ).action,
    ).toBe('none')
  })

  it('never plans a deletion that starts before the document', () => {
    expect(planJiraBackspace(at({ caretPos: 0, chipBeforeCaret: true })).action).toBe('none')
    expect(
      planJiraBackspace(at({ caretPos: 0, charBefore: JIRA_SEPARATOR, chipBeforeChar: true })).action,
    ).toBe('none')
  })
})
