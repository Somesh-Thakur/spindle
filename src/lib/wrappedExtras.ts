// Spindle Wrapped's extras:
// - Filling in songs. Most listening is YouTube-matched songs, which have no genre,
//   release year or preview clip. Wrapped looks the top ones up on iTunes (once,
//   remembered on this device) so genres, the era and the soundtrack work.
// - The soundtrack: 30-second previews of your own songs behind the story, on its
//   own <audio> (the app's player stays untouched and is resumed afterwards).
import { search } from '../api/itunes'
import { leadArtist } from './history'
import type { Track } from './types'
import { usePlayer } from '../store/player'

interface Found {
  preview?: string
  genre?: string
  releaseDate?: string
}

const KEY = 'spindle:wrapped-lookups'
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^\p{L}\p{N}]+/gu, '')

function loadCache(): Record<string, Found | null> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    return {}
  }
}

const isPreview = (url?: string) => !!url && /^https:\/\/audio-ssl\.itunes\.apple\.com\//.test(url)

/** The preview clip for a song, if it has (or was given) one. */
export const previewOf = (t?: Track) => (t && isPreview(t.streamUrl) ? t.streamUrl : undefined)

/**
 * The songs, with genre, release date and a preview filled in from iTunes where
 * they were missing. Looks up at most `limit` songs (the most played first).
 */
export async function fillIn(tracks: Record<string, Track>, mostPlayed: string[], country: string, limit = 40): Promise<Record<string, Track>> {
  const cache = loadCache()
  const out = { ...tracks }
  const merge = (id: string, f: Found | null) => {
    if (!f || !out[id]) return
    const t = out[id]
    out[id] = {
      ...t,
      genre: t.genre ?? f.genre,
      releaseDate: t.releaseDate ?? f.releaseDate,
      streamUrl: isPreview(t.streamUrl) ? t.streamUrl : f.preview ?? t.streamUrl,
    }
  }
  const todo = mostPlayed.filter((id) => {
    const t = tracks[id]
    if (!t) return false
    if (id in cache) {
      merge(id, cache[id])
      return false
    }
    return !t.genre || !t.releaseDate || !isPreview(t.streamUrl)
  }).slice(0, limit)

  let next = 0
  const worker = async () => {
    while (next < todo.length) {
      const id = todo[next++]
      const t = tracks[id]
      const artist = norm(leadArtist(t.artist))
      const title = norm(t.title)
      try {
        const { songs } = await search(`${t.title.replace(/\(.*?\)|\[.*?\]/g, '')} ${leadArtist(t.artist)}`, country)
        const hit =
          songs.find((s) => norm(s.title).startsWith(title.slice(0, 12)) && norm(s.artist).includes(artist.slice(0, 8))) ??
          songs.find((s) => norm(s.title).startsWith(title.slice(0, 12)))
        cache[id] = hit ? { preview: isPreview(hit.streamUrl) ? hit.streamUrl : undefined, genre: hit.genre, releaseDate: hit.releaseDate } : null
      } catch {
        continue // offline or rate-limited: try again next time
      }
      merge(id, cache[id])
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    /* full: looked up again next time */
  }
  return out
}

// ---------- Soundtrack ----------

const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

/** Background music for the story: one song at a time, crossfaded, mutable, pausable. */
export class Soundtrack {
  private el = new Audio()
  private url = ''
  private fade = 0
  private target = 0.85
  muted = false
  private resumeMain = false

  constructor() {
    this.el.loop = true
    this.el.preload = 'auto'
    this.el.volume = 0
  }

  /** Call from a tap: phones only let sound start from one. Also pauses the app's player. */
  unlock() {
    const s = usePlayer.getState()
    this.resumeMain = s.isPlaying
    if (s.isPlaying) s.setPlaying(false)
    this.el.src = SILENCE
    void this.el.play().catch(() => {})
  }

  private ramp(to: number, ms: number, then?: () => void) {
    cancelAnimationFrame(this.fade)
    const from = this.el.volume
    const start = performance.now()
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms)
      this.el.volume = Math.max(0, Math.min(1, from + (to - from) * k))
      if (k < 1) this.fade = requestAnimationFrame(step)
      else then?.()
    }
    this.fade = requestAnimationFrame(step)
  }

  /** Play this clip (keeps the current one when there's none, or it's the same). */
  play(url?: string) {
    if (!url || url === this.url) return
    this.url = url
    const go = () => {
      this.el.src = url
      // Start a little into the clip, where previews usually get going.
      this.el.currentTime = 0
      void this.el.play().then(
        () => this.ramp(this.muted ? 0 : this.target, 700),
        () => {},
      )
    }
    if (this.el.paused || this.el.volume < 0.05) go()
    else this.ramp(0, 350, go)
  }

  setMuted(m: boolean) {
    this.muted = m
    this.ramp(m ? 0 : this.target, 300)
  }

  hold(on: boolean) {
    if (on) this.el.pause()
    else if (this.url) void this.el.play().catch(() => {})
  }

  /** Fade out and hand back to the app's player if it was playing before. */
  stop() {
    this.ramp(0, 400, () => {
      this.el.pause()
      this.el.removeAttribute('src')
      this.url = ''
    })
    if (this.resumeMain) usePlayer.getState().setPlaying(true)
    this.resumeMain = false
  }
}
