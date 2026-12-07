import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { fcConfig } from '../../../__tests__/arbitraries'
import { stepCursor, type CalView } from '../calendarNav'

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day)
const ymd = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]

describe('stepCursor (app-polish 7.5)', () => {
  it('clamps month steps to the target month length', () => {
    expect(ymd(stepCursor(d(2025, 1, 31), 'month', 1))).toEqual([2025, 2, 28])
    expect(ymd(stepCursor(d(2024, 1, 31), 'month', 1))).toEqual([2024, 2, 29])
    expect(ymd(stepCursor(stepCursor(d(2025, 1, 31), 'month', 1), 'month', 1))).toEqual([2025, 3, 28])
    expect(ymd(stepCursor(d(2025, 3, 31), 'month', -1))).toEqual([2025, 2, 28])
    expect(ymd(stepCursor(d(2025, 12, 31), 'month', 1))).toEqual([2026, 1, 31])
  })

  it('clamps year steps from 29 February', () => {
    expect(ymd(stepCursor(d(2024, 2, 29), 'year', 1))).toEqual([2025, 2, 28])
  })

  it('steps weeks and days across month and year boundaries', () => {
    expect(ymd(stepCursor(d(2025, 12, 29), 'week', 1))).toEqual([2026, 1, 5])
    expect(ymd(stepCursor(d(2026, 1, 1), 'day', -1))).toEqual([2025, 12, 31])
  })

  const date = fc
    .record({ y: fc.integer({ min: 2000, max: 2099 }), m: fc.integer({ min: 0, max: 11 }), day: fc.integer({ min: 1, max: 31 }) })
    .map(({ y, m, day }) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())))
  const view = fc.constantFrom<CalView>('year', 'month', 'week', 'day')

  it('moves exactly one period and keeps the day where the target month has it', () => {
    fc.assert(
      fc.property(date, view, fc.constantFrom<-1 | 1>(-1, 1), (cursor, v, dir) => {
        const next = stepCursor(cursor, v, dir)
        expect(next.getHours()).toBe(0)
        if (v === 'day' || v === 'week') {
          const span = v === 'day' ? 1 : 7
          const diffDays = Math.round(
            (Date.UTC(next.getFullYear(), next.getMonth(), next.getDate()) -
              Date.UTC(cursor.getFullYear(), cursor.getMonth(), cursor.getDate())) / 86_400_000,
          )
          expect(diffDays).toBe(span * dir)
        } else {
          const months = (v === 'year' ? 12 : 1) * dir
          const monthIndex = (dt: Date) => dt.getFullYear() * 12 + dt.getMonth()
          expect(monthIndex(next) - monthIndex(cursor)).toBe(months)
          const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()
          expect(next.getDate()).toBe(Math.min(cursor.getDate(), lastDay))
        }
      }),
      fcConfig,
    )
  })

  it('previous undoes next for day and week steps', () => {
    fc.assert(
      fc.property(date, fc.constantFrom<CalView>('day', 'week'), (cursor, v) => {
        expect(ymd(stepCursor(stepCursor(cursor, v, 1), v, -1))).toEqual(ymd(cursor))
      }),
      fcConfig,
    )
  })
})
