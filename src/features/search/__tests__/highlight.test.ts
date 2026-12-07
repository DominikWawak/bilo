import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { fcConfig } from '../../../__tests__/arbitraries'
import { highlightMatches } from '../searchEngine'

const unescape = (html: string) =>
  html
    .replace(/<\/?mark>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')

describe('highlightMatches', () => {
  it('escapes markup in a note title instead of rendering it', () => {
    const out = highlightMatches('<img src=x onerror=alert(1)> plan', ['plan'])
    expect(out).toBe('&lt;img src=x onerror=alert(1)&gt; <mark>plan</mark>')
  })

  it('does not match inside entities produced by escaping', () => {
    expect(highlightMatches('a & b', ['amp'])).toBe('a &amp; b')
  })

  it('marks every case-insensitive occurrence', () => {
    expect(highlightMatches('Plan the PLAN', ['plan'])).toBe('<mark>Plan</mark> the <mark>PLAN</mark>')
  })

  it('never emits a tag other than <mark>, and round-trips the original text', () => {
    fc.assert(
      fc.property(fc.string(), fc.array(fc.string({ maxLength: 4 }), { maxLength: 3 }), (text, tokens) => {
        const out = highlightMatches(text, tokens)
        expect(out.replace(/<\/?mark>/g, '')).not.toMatch(/[<>]/)
        expect(unescape(out)).toBe(text)
      }),
      fcConfig,
    )
  })
})
