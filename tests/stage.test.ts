// Stage: how lines are styled, which words get drawings, how energetic a song reads,
// and that the layout never stacks a line on top of the ones just before it.
import { describe, expect, it } from 'vitest'
import { energyOf, iconFor, layout, rowsOf, styleLine, zoomFor, type Box } from '../src/lib/stage'

const sizes = (w: string) => styleLine(w).map((x) => `${x.text}:${x.size}`)

describe('stage', () => {
  it('makes one big key word and keeps linking words small', () => {
    expect(sizes('I miss the conversation')).toEqual(['I:s', 'miss:m', 'the:s', 'conversation:b'])
    expect(sizes('tum hi ho')).toEqual(['tum:s', 'hi:s', 'ho:b'])
    // Longer lines also get an outlined word.
    expect(styleLine('I am searching for a song tonight').filter((w) => w.size === 'o')).toHaveLength(1)
  })

  it('stacks small words in rows and gives big words their own', () => {
    const rows = rowsOf(styleLine('I miss the conversation'))
    expect(rows.map((r) => r.words.map((w) => w.text).join(' '))).toEqual(['I miss the', 'conversation'])
    expect(rowsOf(styleLine('I am searching for a song tonight')).length).toBeGreaterThan(2)
  })

  it('finds a drawing for words like love, night and rain, in Hindi too', () => {
    expect(iconFor(styleLine('all my love tonight'))?.icon).toMatch(/heart|moon/)
    expect(iconFor(styleLine('teri baarish mein'))?.icon).toBe('rain')
    expect(iconFor(styleLine('nothing to see'))).toBeNull()
  })

  it('reads fast, dancey songs as more energetic than slow ones', () => {
    const lines = (gap: number, words: string) => Array.from({ length: 30 }, (_, i) => ({ time: i * gap, text: words }))
    const slow = energyOf(lines(5, 'slowly falling'), 'Soundtrack')
    const fast = energyOf(lines(2, 'jump up jump up get down now'), 'Hip-Hop/Rap')
    expect(fast).toBeGreaterThan(0.6)
    expect(slow).toBeLessThan(0.3)
  })

  it('lays blocks out the same way every time, never overlapping the last few', () => {
    const s = Array.from({ length: 40 }, (_, i) => ({ w: 300 + ((i * 137) % 700), h: 120 + ((i * 53) % 260) }))
    const a = layout(s, 'song-1')
    expect(layout(s, 'song-1')).toEqual(a)
    const ext = (b: Box) => {
      const r = (b.rot * Math.PI) / 180
      return { hw: (b.w * Math.abs(Math.cos(r)) + b.h * Math.abs(Math.sin(r))) / 2, hh: (b.w * Math.abs(Math.sin(r)) + b.h * Math.abs(Math.cos(r))) / 2 }
    }
    for (let i = 1; i < a.length; i++)
      for (let j = Math.max(0, i - 8); j < i; j++) {
        const p = ext(a[i])
        const q = ext(a[j])
        const apart = Math.abs(a[i].x - a[j].x) >= p.hw + q.hw || Math.abs(a[i].y - a[j].y) >= p.hh + q.hh
        expect(apart, `block ${i} overlaps ${j}`).toBe(true)
      }
  })

  it('zooms so a block fits the screen', () => {
    expect(zoomFor({ w: 2000, h: 200 }, { w: 1000, h: 800 })).toBeCloseTo(0.39, 2)
    expect(zoomFor({ w: 100, h: 50 }, { w: 1000, h: 800 })).toBe(1.8)
  })
})
