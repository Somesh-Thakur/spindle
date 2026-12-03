import { describe, expect, it } from 'vitest'
import { computeWrapped, minutesLike, tierFor } from '../src/lib/wrapped'
import type { Play } from '../src/lib/history'
import type { Track } from '../src/lib/types'

const DAY = 86400000
const NOW = new Date(2026, 11, 3, 15).getTime()
const t = (id: string, artist: string, extra: Partial<Track> = {}): Track => ({ id, source: 'itunes', title: `Song ${id}`, artist, art: '', duration: 200, streamUrl: '', preview: true, ...extra })

function history(spec: [string, number, number?][]) {
  // [track id, days ago, seconds] → plays
  return spec.map(([id, ago, secs]) => ({ id, at: NOW - ago * DAY, secs: secs ?? 180 }) as Play)
}

describe('Spindle Wrapped numbers', () => {
  it('copes with a tiny history', () => {
    const tracks = { a: t('a', 'Arijit Singh') }
    const w = computeWrapped(history([['a', 1], ['a', 2], ['a', 3]]), tracks, 'all', NOW)
    expect(w.plays).toBe(3)
    expect(w.firstSong?.track.id).toBe('a')
    expect(w.personality.id).toBe('allrounder') // too few plays to judge
    expect(w.quiz.map((x) => x.id)).toEqual(['a'])
    expect(w.era).toBeUndefined()
    expect(w.genres).toBeUndefined()
  })

  it('finds the first song, the biggest day and the top artist card', () => {
    const tracks = { a: t('a', 'Arijit Singh'), b: t('b', 'Arijit Singh & Shreya Ghoshal'), c: t('c', 'Pritam') }
    const plays = history([['c', 20], ['a', 5, 600], ['a', 5, 600], ['b', 5, 300], ['a', 2], ['c', 1]])
    const w = computeWrapped(plays, tracks, 'all', NOW)
    expect(w.firstSong?.track.id).toBe('c')
    expect(w.biggestDay?.minutes).toBe(25)
    expect(w.biggestDay?.songs[0].id).toBe('a')
    expect(w.artistCard?.name).toBe('Arijit Singh')
    expect(w.artistCard?.topTrack?.id).toBe('a')
    expect(w.artistCard?.firstPlayed).toBe(NOW - 5 * DAY)
  })

  it('keeps the quiz to the top four, with number one among them', () => {
    const tracks = Object.fromEntries('abcdef'.split('').map((id) => [id, t(id, `Artist ${id}`)]))
    const spec: [string, number][] = []
    'abcdef'.split('').forEach((id, i) => {
      for (let n = 0; n < 6 - i; n++) spec.push([id, n + 1])
    })
    const w = computeWrapped(history(spec), tracks, 'all', NOW)
    expect(w.quiz).toHaveLength(4)
    expect(w.quiz.map((x) => x.id).sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('only shows the era and genres when most listening has them', () => {
    const known = t('k', 'A', { releaseDate: '1995-05-01', genre: 'Bollywood' })
    const unknown = t('u', 'B', { source: 'youtube' })
    const mostlyUnknown = computeWrapped(history([['k', 1], ['u', 2], ['u', 3], ['u', 4]]), { k: known, u: unknown }, 'all', NOW)
    expect(mostlyUnknown.era).toBeUndefined()
    expect(mostlyUnknown.genres).toBeUndefined()
    const mostlyKnown = computeWrapped(history([['k', 1], ['k', 2], ['k', 3], ['u', 4]]), { k: known, u: unknown }, 'all', NOW)
    expect(mostlyKnown.era?.decade).toBe('1990s')
    expect(mostlyKnown.genres?.[0].name).toBe('Bollywood')
  })

  it('calls a heavy repeat listener On Repeat', () => {
    const tracks = Object.fromEntries('abcdefgh'.split('').map((id) => [id, t(id, `Artist ${id}`)]))
    const spec: [string, number][] = [...Array(12)].map((_, i) => ['a', i + 1] as [string, number])
    'bcdefgh'.split('').forEach((id, i) => spec.push([id, i + 1]))
    expect(computeWrapped(history(spec), tracks, 'all', NOW).personality.id).toBe('repeat')
  })

  it('shows months only for long periods, at most the last twelve', () => {
    const tracks = { a: t('a', 'A') }
    expect(computeWrapped(history([['a', 3], ['a', 10]]), tracks, '4w', NOW).months).toBeUndefined()
    const long = computeWrapped(history([['a', 500], ['a', 100], ['a', 2]]), tracks, 'all', NOW)
    expect(long.months).toHaveLength(12)
    expect(long.months?.at(-1)?.minutes).toBe(3)
  })

  it('tiers and pictures minutes', () => {
    expect(tierFor(700).name).toBe('Legend')
    expect(tierFor(30).name).toBe('Rising')
    expect(minutesLike(10)).toBe('Every minute counts.')
    expect(minutesLike(60 * 24 * 3)).toContain('3 whole days')
  })
})
