// The dev log: well-formed entries, and DEVLOG.md on GitHub kept in step with them.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: a plain .mjs script without types
import { renderMarkdown } from '../.github/scripts/devlog.mjs'
import { DEVLOG } from '../src/lib/devlog'

describe('dev log', () => {
  it('has unique ids, known tags and newest first', () => {
    expect(new Set(DEVLOG.map((e) => e.id)).size).toBe(DEVLOG.length)
    for (const e of DEVLOG) {
      expect(['feature', 'fix', 'behind']).toContain(e.tag)
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(e.title && e.summary).toBeTruthy()
    }
    const dates = DEVLOG.map((e) => e.date)
    expect([...dates].sort().reverse()).toEqual(dates)
  })

  it('DEVLOG.md matches devlog.json (run npm run devlog after editing it)', () => {
    expect(readFileSync('DEVLOG.md', 'utf8').replace(/\r\n/g, '\n')).toBe(renderMarkdown(DEVLOG))
  })
})
