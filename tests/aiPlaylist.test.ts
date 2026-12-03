// The AI playlist maker's client side: rounds until the asked-for length, made-up
// songs dropped, no repeats. The AI and song matching are stand-ins here.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../src/lib/types'

const invoke = vi.fn()
vi.mock('../src/lib/supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }))
// Matching: songs whose title starts with "Fake" don't exist; the rest are 5 minutes long.
vi.mock('../src/lib/importer', () => ({
  resolveAll: async (result: { items: { title: string; artist: string }[] }, _c: string, onItem: (i: number, r: unknown) => void) => {
    result.items.forEach((it, i) => {
      const track: Track = { id: `yt:${it.title}`, source: 'youtube', title: it.title, artist: it.artist, art: '', duration: 300, streamUrl: '', preview: false }
      onItem(i, it.title.startsWith('Fake') ? { track, status: 'later' } : { track, status: 'matched' })
    })
  },
}))

const { makePlaylist, longEnough, stillNeeded, lengthFromPrompt } = await import('../src/lib/aiPlaylist')

const songs = (from: number, n: number, prefix = 'Song') => Array.from({ length: n }, (_, i) => ({ title: `${prefix} ${from + i}`, artist: 'Kishore Kumar' }))

beforeEach(() => {
  invoke.mockReset()
})

describe('AI playlist maker', () => {
  it('keeps asking until a 4 hour playlist is 4 hours long', async () => {
    let next = 0
    invoke.mockImplementation(async (_fn: string, { body }: { body: { action?: string; need?: number; have?: string[] } }) => {
      if (!body.action) {
        next = 30
        return { data: { by: 'gemini', name: 'Road Trip', description: 'x', minutes: 240, count: null, songs: songs(0, 30) } }
      }
      const out = songs(next, body.need!)
      next += body.need!
      return { data: { by: 'gemini', songs: out } }
    })
    const p = await makePlaylist('4 hour road trip, 80s and 90s Bollywood', 'IN', () => {}, { cancelled: false })
    expect(p.tracks.length).toBe(48) // 48 × 5 min = 4 h
    expect(longEnough(p)).toBe(true)
    expect(invoke.mock.calls.length).toBe(2)
    // The second round was told what's already there.
    expect(invoke.mock.calls[1][1].body.have).toHaveLength(30)
  })

  it('drops songs that can’t be found and repeats', async () => {
    invoke.mockResolvedValueOnce({
      data: { by: 'groq', name: 'Mix', description: '', minutes: null, count: 4, songs: [...songs(0, 2), ...songs(0, 2, 'Fake'), songs(0, 1)[0], ...songs(2, 2)] },
    })
    const p = await makePlaylist('a short mix', 'IN', () => {}, { cancelled: false })
    expect(p.tracks.map((t) => t.title)).toEqual(['Song 0', 'Song 1', 'Song 2', 'Song 3'])
    expect(p.missed).toBe(2)
  })

  it('stops when the AI runs dry', async () => {
    invoke.mockResolvedValueOnce({ data: { by: 'gemini', name: 'Big', description: '', minutes: null, count: 200, songs: songs(0, 50) } })
    invoke.mockResolvedValue({ data: { by: 'gemini', songs: songs(0, 50) } }) // only repeats
    const p = await makePlaylist('lots', 'IN', () => {}, { cancelled: false })
    expect(p.tracks.length).toBe(50)
    expect(invoke.mock.calls.length).toBe(3)
  })

  it('passes on the server’s message when it refuses', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { context: new Response(JSON.stringify({ error: 'try again tomorrow' }), { status: 429 }) } })
    await expect(makePlaylist('x x x', 'IN', () => {}, { cancelled: false })).rejects.toThrow('try again tomorrow')
  })

  it('asks for a few spare songs, within one reply', () => {
    const t = (n: number) => Array.from({ length: n }, (_, i) => ({ duration: 300, id: String(i) }) as Track)
    expect(stillNeeded({ minutes: 240, count: null, tracks: t(0) })).toBe(60)
    expect(stillNeeded({ minutes: 240, count: null, tracks: t(40) })).toBe(10)
    expect(stillNeeded({ minutes: null, count: 40, tracks: t(38) })).toBe(5)
  })

  it('reads the length from the request when the AI leaves it out', async () => {
    let next = 0
    invoke.mockImplementation(async (_fn: string, { body }: { body: { action?: string; need?: number } }) => {
      if (!body.action) {
        next = 8
        return { data: { by: 'gemini', name: 'Road Trip', description: 'x', minutes: null, count: 8, songs: songs(0, 8) } }
      }
      const out = songs(next, body.need!)
      next += body.need!
      return { data: { by: 'gemini', songs: out } }
    })
    const p = await makePlaylist('4 hour road trip, 80s and 90s Bollywood', 'IN', () => {}, { cancelled: false })
    expect(p.minutes).toBe(240)
    expect(p.tracks.length).toBe(48)
  })

  it('understands the ways people write a length', () => {
    expect(lengthFromPrompt('4 hour road trip, 80s and 90s Bollywood')).toEqual({ minutes: 240, count: null })
    expect(lengthFromPrompt('two hours of focus')).toEqual({ minutes: 120, count: null })
    expect(lengthFromPrompt('1.5 hrs gym')).toEqual({ minutes: 90, count: null })
    expect(lengthFromPrompt('an hour and 30 minutes')).toEqual({ minutes: 90, count: null })
    expect(lengthFromPrompt('45 min run')).toEqual({ minutes: 45, count: null })
    expect(lengthFromPrompt('Wedding sangeet dance floor, 50 songs')).toEqual({ minutes: null, count: 50 })
    expect(lengthFromPrompt('rainy evening, 80s and 90s, top 10 hits')).toEqual({ minutes: null, count: null })
  })
})
