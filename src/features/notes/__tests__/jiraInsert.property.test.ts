/**
 * Property 1: Jira chip insertion round-trip.
 *
 * Validates: Requirements 1.4
 *
 * Criterion 1.4 (requirements.md, Requirement 1): for all insertion positions
 * within a non-empty paragraph — including positions immediately before a
 * letter, immediately before a punctuation mark, immediately before existing
 * whitespace, and at the end of the paragraph — inserting a Jira_Chip and then
 * reading the resulting document text back SHALL yield either:
 *
 *   - exactly one whitespace character (space or non-breaking space) between
 *     the chip's text and the next non-whitespace character, or
 *   - the chip's text followed by exactly one whitespace character at the end
 *     of the paragraph.
 *
 * `planJiraInsert` / `planJiraInsertInText` never touch the document — they
 * only decide whether a separator is due and where the caret lands. This test
 * simulates applying that plan to plain text (chip text + optional separator
 * spliced in at the insertion position) and then reads the surrounding text
 * back, exactly as criterion 1.4 phrases the property: insert, then read.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { fcConfig, textValue } from '../../../__tests__/arbitraries'
import { JIRA_SEPARATOR, planJiraInsertInText } from '../jiraInsert'

/** Stand-in for the chip's own text content, as it would read back from the document. */
const CHIP_TEXT = '[JIRA-123]'

/** A single whitespace character that is not the planner's own `\u00A0` separator. */
const OTHER_WHITESPACE_SAMPLES = [' ', '\t', '\n', '\u2003', '\u2028'] as const

/** A non-whitespace "next character" class: a letter. */
const letterChar = (): fc.Arbitrary<string> => fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCXYZ")

/** A non-whitespace "next character" class: punctuation. */
const punctuationChar = (): fc.Arbitrary<string> => fc.constantFrom('.', ',', '!', '?', ';', ':', ')', '"')

/** A whitespace "next character" class: space or the planner's own separator, or other whitespace. */
const whitespaceChar = (): fc.Arbitrary<string> =>
  fc.constantFrom(' ', JIRA_SEPARATOR, ...OTHER_WHITESPACE_SAMPLES)

/**
 * One generated scenario: a paragraph's plain text, an offset to insert the
 * chip at, and which "next character" class that offset was constructed to
 * exercise (for readability of counterexamples only — the property itself
 * does not branch on it).
 */
type Scenario = {
  readonly before: string
  readonly after: string
  readonly offset: number
  readonly kind: 'letter' | 'punctuation' | 'whitespace' | 'paragraph-end'
}

const scenario = (): fc.Arbitrary<Scenario> => {
  const prefix = textValue({ maxChars: 30 })
  return fc.oneof(
    // Insertion position immediately before a letter.
    fc.tuple(prefix, letterChar(), textValue({ maxChars: 20 })).map(
      ([before, ch, rest]): Scenario => ({
        before,
        after: ch + rest,
        offset: before.length,
        kind: 'letter',
      }),
    ),
    // Insertion position immediately before a punctuation mark.
    fc.tuple(prefix, punctuationChar(), textValue({ maxChars: 20 })).map(
      ([before, ch, rest]): Scenario => ({
        before,
        after: ch + rest,
        offset: before.length,
        kind: 'punctuation',
      }),
    ),
    // Insertion position immediately before existing whitespace. `rest`
    // starts with a non-whitespace character (or is empty) so the single
    // whitespace character introduced by `ch` is the only one the planner has
    // to reason about at the insertion boundary — pre-existing runs of
    // whitespace further into the paragraph are a document-content detail
    // the planner never inspects.
    fc.tuple(prefix, whitespaceChar(), fc.option(fc.tuple(letterChar(), textValue({ maxChars: 19 })), { nil: undefined })).map(
      ([before, ch, rest]): Scenario => ({
        before,
        after: ch + (rest ? rest[0] + rest[1] : ''),
        offset: before.length,
        kind: 'whitespace',
      }),
    ),
    // Insertion position at the end of the paragraph.
    prefix.map((before): Scenario => ({ before, after: '', offset: before.length, kind: 'paragraph-end' })),
  )
}

/**
 * Apply a plan the way the editor does: splice the chip text, plus the
 * separator the plan calls for, into the paragraph text at the insertion
 * position. This is the "insert" half of the round-trip; `textValue()`'s own
 * output (which may itself contain whitespace or chip-separator-looking
 * characters before/after the splice point) stands in for the rest of the
 * document, exactly as the planner only ever looks at the character
 * immediately following the insertion point.
 */
const applyPlan = (scenarioValue: Scenario): string => {
  const { before, after, offset } = scenarioValue
  const text = before + after
  const plan = planJiraInsertInText(text, offset)
  return before + CHIP_TEXT + plan.separator + after
}

describe('Property 1: Jira chip insertion round-trip (Requirement 1.4)', () => {
  it('leaves exactly one whitespace character between the chip and the next non-whitespace character, for insertion before a letter, punctuation, existing whitespace, and at paragraph end', () => {
    fc.assert(
      fc.property(scenario(), (scenarioValue) => {
        const resulting = applyPlan(scenarioValue)

        const chipIndex = resulting.indexOf(CHIP_TEXT, scenarioValue.before.length)
        expect(chipIndex).toBe(scenarioValue.before.length)

        const afterChip = resulting.slice(chipIndex + CHIP_TEXT.length)

        if (afterChip.length === 0) {
          // Chip text is the entire remainder: only possible when the
          // insertion was at the true end of the document, which this
          // generator never produces (there is always a paragraph, even if
          // empty). Guard kept for robustness.
          return
        }

        // Exactly one whitespace character must separate the chip from the
        // next non-whitespace content, OR — at the paragraph end case, where
        // there is no following content at all — the chip is followed by
        // exactly one whitespace character and nothing else.
        const firstChar = afterChip[0]
        expect(/\s/u.test(firstChar)).toBe(true)

        const secondChar = afterChip.length > 1 ? afterChip[1] : null
        if (scenarioValue.kind === 'paragraph-end') {
          // Criterion 1.4: chip's text followed by exactly one whitespace
          // character at the end of the paragraph.
          expect(afterChip.length).toBe(1)
        } else {
          // Criterion 1.4: exactly one whitespace character between the
          // chip's text and the next non-whitespace character — the second
          // character, if any, must not itself be whitespace that the planner
          // introduced as a redundant separator.
          if (secondChar !== null) {
            expect(/\s/u.test(secondChar)).toBe(false)
          }
        }
      }),
      fcConfig,
    )
  })

  it('never emits a separator when the following character is already whitespace, for any insertion position', () => {
    fc.assert(
      fc.property(scenario(), (scenarioValue) => {
        const text = scenarioValue.before + scenarioValue.after
        const plan = planJiraInsertInText(text, scenarioValue.offset)
        const followingChar = scenarioValue.after.length > 0 ? scenarioValue.after[0] : null

        if (followingChar !== null && /\s/u.test(followingChar)) {
          expect(plan.emitSeparator).toBe(false)
          expect(plan.separator).toBe('')
        } else {
          expect(plan.emitSeparator).toBe(true)
          expect(plan.separator).toBe(JIRA_SEPARATOR)
        }
      }),
      fcConfig,
    )
  })
})
