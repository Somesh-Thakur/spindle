// The AI playlist maker (supabase/functions/ai-playlist writes the song list).
// Every suggested song is matched like an import; anything that can't be found
// is dropped, so made-up songs never make it in. Long playlists ("4 hours of
// road-trip songs") are built in rounds until they reach the asked-for length.
import { computeStats, leadArtist, useHistory } from './history'
import { resolveAll } from './importer'
import { supabase } from './supabase'
import type { Track } from './types'

export interface AiSong {
  title: string
  artist: string
}

interface FirstReply {
  by: string
  name: string
  description: string
  minutes: number | null
  count: number | null
  /** The era asked for, which later rounds stick to. */
  years?: { from: number; to: number } | null
  songs: AiSong[]
}

/** Songs a default playlist aims for when the request gives no length. */
const DEFAULT_COUNT = 30
/** A safety stop: about 30 hours of music. */
export const MAX_SONGS = 500
const AVG_SECS = 270
/** Ask for a few extra, since some suggestions can't be found. */
const SPARE = 1.2

/** Local development without a server: a fixed answer, so the page can be worked on. */
const DEV_SONGS: AiSong[] = [
  ['Pehla Nasha', 'Udit Narayan'],
  ['Tujhe Dekha To', 'Kumar Sanu'],
  ['Chaiyya Chaiyya', 'Sukhwinder Singh'],
  ['Agar Tum Saath Ho', 'Alka Yagnik, Arijit Singh'],
  ['Ek Ladki Ko Dekha', 'Kumar Sanu'],
  ['Kuch Kuch Hota Hai', 'Udit Narayan'],
  ['Made Up Song That Does Not Exist', 'Nobody Real'],
  ['Tip Tip Barsa Paani', 'Alka Yagnik'],
].map(([title, artist]) => ({ title, artist }))

async function call<T>(body: object): Promise<T> {
  if (!supabase && import.meta.env.DEV) {
    await new Promise((r) => setTimeout(r, 900))
    const first = !(body as { action?: string }).action
    return (first ? { by: 'dev', name: '90s Highway Hits', description: 'Bollywood classics for the open road.', minutes: null, count: 7, songs: DEV_SONGS } : { by: 'dev', songs: [] }) as T
  }
  if (!supabase) throw new Error('Spindle’s server isn’t set up here.')
  const { data, error } = await supabase.functions.invoke('ai-playlist', {
    body,
  })
  if (error) {
    const res = (error as { context?: Response }).context
    const msg = res
      ? await res
          .json()
          .then((j) => j?.error as string | undefined)
          .catch(() => undefined)
      : undefined
    throw new Error(msg || 'Couldn’t reach the playlist maker. Check your connection and try again.')
  }
  return data as T
}

/** The listener's favourite artists, so a vague request still sounds like them. */
export function tasteArtists(n = 8): string[] {
  const { plays, tracks } = useHistory.getState()
  if (!plays.length) return []
  return computeStats(plays, tracks, '6m')
    .topArtists.slice(0, n)
    .map((a) => a.name)
}

/** The same song, however it's written: "Tum Hi Ho (From Aashiqui 2)" by "Arijit Singh, Mithoon". */
const songKey = (s: { title: string; artist: string }) =>
  `${s.title
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')}|${leadArtist(s.artist).toLowerCase()}`

export interface Progress {
  name: string
  description: string
  /** Play time asked for, in minutes, when the request gave one. */
  minutes: number | null
  /** Songs asked for (or chosen by the AI). */
  count: number | null
  tracks: Track[]
  /** Suggestions being matched right now. */
  pending: AiSong[]
  /** Suggestions that couldn't be found. */
  missed: number
  round: number
  done: boolean
}

/**
 * The length written in the request itself ("4 hour road trip", "90 minutes",
 * "2.5 hrs", "50 songs"), as a backstop for when the AI leaves it out.
 */
export function lengthFromPrompt(prompt: string): { minutes: number | null; count: number | null } {
  const s = prompt.toLowerCase().replace(/(\d),(\d)/g, '$1.$2')
  const words: Record<string, number> = { an: 1, a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5 }
  const n = '(\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|half)'
  const val = (x: string) => words[x] ?? parseFloat(x)
  let minutes = 0
  const h = s.match(new RegExp(`\\b${n}[\\s-]*(?:hours?|hrs?|h)\\b`))
  if (h) minutes += val(h[1]) * 60
  const m = s.match(new RegExp(`\\b${n}[\\s-]*(?:minutes?|mins?|m)\\b`))
  if (m) minutes += val(m[1])
  if (/\bhalf (?:an )?hour\b/.test(s)) minutes = Math.max(minutes, 30)
  const c = s.match(/\b(\d+)\s*(?:songs?|tracks?|tunes)\b/)
  return {
    minutes: minutes >= 5 ? Math.min(1200, Math.round(minutes)) : null,
    count: c ? Math.min(MAX_SONGS, parseInt(c[1], 10)) : null,
  }
}

export const playSeconds =(tracks: Track[]) => tracks.reduce((s, t) => s + (t.duration || AVG_SECS), 0)

/** Whether the playlist is as long as asked. */
export function longEnough(p: Pick<Progress, 'minutes' | 'count' | 'tracks'>) {
  if (p.tracks.length >= MAX_SONGS) return true
  if (p.minutes) return playSeconds(p.tracks) >= p.minutes * 60 - 150
  return p.tracks.length >= (p.count ?? DEFAULT_COUNT)
}

/** How many more songs to ask for. */
export function stillNeeded(p: Pick<Progress, 'minutes' | 'count' | 'tracks'>) {
  let need: number
  if (p.minutes) {
    const avg = p.tracks.length ? playSeconds(p.tracks) / p.tracks.length : AVG_SECS
    need = Math.ceil((p.minutes * 60 - playSeconds(p.tracks)) / avg)
  } else need = (p.count ?? DEFAULT_COUNT) - p.tracks.length
  return Math.max(5, Math.min(60, Math.ceil(need * SPARE)))
}

/**
 * Make a playlist from a description. `onUpdate` gets the playlist as it grows;
 * stop early with `signal.cancelled`.
 */
export async function makePlaylist(prompt: string, country: string, onUpdate: (p: Progress) => void, signal: { cancelled: boolean }): Promise<Progress> {
  const first = await call<FirstReply>({ prompt, taste: tasteArtists() })
  // What the listener wrote wins over the AI's guess: "4 hours" means 4 hours.
  const said = lengthFromPrompt(prompt)
  const minutes = said.minutes ?? (said.count ? null : first.minutes)
  const p: Progress = {
    name: first.name,
    description: first.description,
    minutes,
    count: minutes ? null : (said.count ?? first.count),
    tracks: [],
    pending: [],
    missed: 0,
    round: 1,
    done: false,
  }
  const asked: AiSong[] = []
  const seenIds = new Set<string>()
  const seenSongs = new Set<string>()

  const take = async (songs: AiSong[]) => {
    const fresh = songs.filter((s) => {
      const k = songKey(s)
      if (asked.some((a) => songKey(a) === k)) return false
      asked.push(s)
      return true
    })
    p.pending = fresh
    onUpdate({ ...p })
    let added = 0
    const result = {
      source: 'youtube' as const,
      kind: 'playlist' as const,
      name: p.name,
      items: fresh.map((s) => ({ ...s, loose: true })),
    }
    // Keep the AI's order: collect, then add in order as each finishes.
    const slots: (Track | null | undefined)[] = new Array(fresh.length)
    let flushed = 0
    await resolveAll(
      result,
      country,
      (i, r) => {
        const t = r.status === 'matched' ? r.track : null
        slots[i] = t && !seenIds.has(t.id) && !seenSongs.has(songKey(t)) ? t : null
        if (t && slots[i]) {
          seenIds.add(t.id)
          seenSongs.add(songKey(t))
        }
        while (flushed < slots.length && slots[flushed] !== undefined) {
          const s = slots[flushed++]
          if (s && p.tracks.length < MAX_SONGS && !longEnough(p)) {
            p.tracks = [...p.tracks, s]
            added++
          } else if (!s) p.missed++
        }
        p.pending = fresh.filter((_, k) => slots[k] === undefined)
        onUpdate({ ...p })
      },
      signal,
    )
    p.pending = []
    return added
  }

  await take(first.songs)
  // Keep asking until it's long enough, the AI runs dry, or the listener stops.
  const maxRounds = Math.min(16, 3 + Math.ceil(((p.minutes ? (p.minutes * 60) / AVG_SECS : (p.count ?? DEFAULT_COUNT)) * SPARE) / 50))
  let dry = 0
  while (!signal.cancelled && !longEnough(p) && p.round < maxRounds) {
    p.round++
    onUpdate({ ...p })
    const { songs } = await call<{ songs: AiSong[] }>({
      action: 'more',
      prompt,
      need: stillNeeded(p),
      years: first.years ?? null,
      have: asked.map((s) => `${s.title} — ${s.artist}`),
    })
    // Two rounds in a row with almost nothing new: the AI has run dry.
    if ((await take(songs)) < 2 && ++dry >= 2) break
  }
  p.done = true
  onUpdate({ ...p })
  return p
}
