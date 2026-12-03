// The numbers behind Spindle Wrapped (pages/Wrapped.tsx): everything computeStats
// gives, plus the story's extra beats. Pure functions of the play history, so
// they're tested in tests/wrapped.test.ts. Anything built on thin data (genres,
// the era of your music) is left out rather than shown wrong.
import { computeStats, leadArtist, PERIODS, type Period, type Play, type Stats } from './history'
import type { Track } from './types'

const DAY = 86400000
/** Genres and eras are only shown when they describe at least this much of the listening. */
export const MIN_COVERAGE = 0.6

export function periodStart(period: Period, now = Date.now()) {
  const days = PERIODS.find((p) => p.id === period)!.days
  if (period === 'year') return new Date(new Date(now).getFullYear(), 0, 1).getTime()
  return days === Infinity ? 0 : now - days * DAY
}

export interface Personality {
  id: 'repeat' | 'devotee' | 'digger' | 'night' | 'traveller' | 'fresh' | 'allrounder'
  name: string
  line: string
  colors: [string, string]
}

export interface ArtistCard {
  name: string
  art: string
  minutes: number
  plays: number
  /** First time this artist was ever played on Spindle. */
  firstPlayed: number
  topTrack?: Track
  /** Share of all listening in the period, 0–1. */
  share: number
  tier: { name: 'Rising' | 'Fan' | 'Superfan' | 'Legend'; color: string }
}

export interface WrappedData extends Stats {
  since: number
  firstSong?: { track: Track; at: number }
  biggestDay?: { at: number; minutes: number; songs: Track[] }
  /** Minutes per month, for periods of two months or more. */
  months?: { label: string; minutes: number }[]
  artistCard?: ArtistCard
  personality: Personality
  /** The era your music is from: the middle release year, weighted by listening. */
  era?: { year: number; decade: string; age: number; coverage: number }
  genres?: { name: string; share: number }[]
  /** Artists played for the first time ever in this period. */
  newArtists: number
  /** Up to four of the top songs, in a fixed shuffled order, for "guess your number one". */
  quiz: Track[]
}

export const TIERS: ArtistCard['tier'][] = [
  { name: 'Legend', color: '#f5c542' },
  { name: 'Superfan', color: '#b69cff' },
  { name: 'Fan', color: '#5cc8ff' },
  { name: 'Rising', color: '#3ddc97' },
]
export const tierFor = (minutes: number) => (minutes >= 600 ? TIERS[0] : minutes >= 240 ? TIERS[1] : minutes >= 60 ? TIERS[2] : TIERS[3])

const PERSONALITIES: Record<Personality['id'], Omit<Personality, 'line'>> = {
  repeat: { id: 'repeat', name: 'On Repeat', colors: ['#2b0a1a', '#ff3b5c'] },
  devotee: { id: 'devotee', name: 'The Devotee', colors: ['#2a1606', '#f59e0b'] },
  digger: { id: 'digger', name: 'Crate Digger', colors: ['#06232a', '#14b8a6'] },
  night: { id: 'night', name: 'Night Shift', colors: ['#0a0f2e', '#6e56ff'] },
  traveller: { id: 'traveller', name: 'Time Traveller', colors: ['#24120a', '#ff8a4c'] },
  fresh: { id: 'fresh', name: 'Fresh Ears', colors: ['#0a2416', '#3ddc97'] },
  allrounder: { id: 'allrounder', name: 'All-Rounder', colors: ['#1a0b2e', '#ec4899'] },
}

/** A stable order that still looks shuffled (same every time for the same songs). */
function seededShuffle<T>(xs: T[], seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const rand = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296
  const out = [...xs]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const year = (iso?: string) => {
  const y = iso ? Number(iso.slice(0, 4)) : NaN
  return y > 1900 && y <= new Date().getFullYear() + 1 ? y : NaN
}

export function computeWrapped(all: Play[], tracks: Record<string, Track>, period: Period, now = Date.now()): WrappedData {
  const stats = computeStats(all, tracks, period)
  const since = periodStart(period, now)
  const plays = all.filter((p) => p.at >= since && tracks[p.id]).sort((a, b) => a.at - b.at)
  const totalSecs = plays.reduce((n, p) => n + p.secs, 0) || 1

  // Where it started.
  const first = plays[0]
  const firstSong = first ? { track: tracks[first.id], at: first.at } : undefined

  // Biggest day.
  const days = new Map<string, { at: number; secs: number; songs: Map<string, number> }>()
  for (const p of plays) {
    const d = new Date(p.at)
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    const e = days.get(key) ?? { at: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), secs: 0, songs: new Map() }
    e.secs += p.secs
    e.songs.set(p.id, (e.songs.get(p.id) ?? 0) + p.secs)
    days.set(key, e)
  }
  const big = [...days.values()].sort((a, b) => b.secs - a.secs)[0]
  const biggestDay = big && big.secs >= 60 ? { at: big.at, minutes: Math.round(big.secs / 60), songs: [...big.songs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => tracks[id]) } : undefined

  // Months, for periods of two months or more that actually span them.
  let months: WrappedData['months']
  const spanStart = Math.max(since, first?.at ?? now)
  if (now - spanStart >= 60 * DAY) {
    const bucket = new Map<string, number>()
    const start = new Date(spanStart)
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1)
    const order: string[] = []
    while (cursor.getTime() <= now) {
      order.push(`${cursor.getFullYear()}-${cursor.getMonth()}`)
      cursor.setMonth(cursor.getMonth() + 1)
    }
    if (order.length > 12) order.splice(0, order.length - 12)
    for (const p of plays) {
      const d = new Date(p.at)
      const key = `${d.getFullYear()}-${d.getMonth()}`
      if (order.includes(key)) bucket.set(key, (bucket.get(key) ?? 0) + p.secs)
    }
    months = order.map((key) => {
      const [y, m] = key.split('-').map(Number)
      return { label: new Date(y, m, 1).toLocaleDateString([], { month: 'short' }), minutes: Math.round((bucket.get(key) ?? 0) / 60) }
    })
  }

  // The top artist, as a collectible card.
  let artistCard: ArtistCard | undefined
  const topArtist = stats.topArtists[0]
  if (topArtist) {
    const key = topArtist.name.toLowerCase()
    const byTrack = new Map<string, number>()
    let firstPlayed = Infinity
    for (const p of all) {
      const t = tracks[p.id]
      if (!t || leadArtist(t.artist).toLowerCase() !== key) continue
      firstPlayed = Math.min(firstPlayed, p.at)
      if (p.at >= since) byTrack.set(p.id, (byTrack.get(p.id) ?? 0) + 1)
    }
    const topId = [...byTrack.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    artistCard = {
      name: topArtist.name,
      art: topArtist.art,
      minutes: topArtist.minutes,
      plays: topArtist.count,
      firstPlayed: Number.isFinite(firstPlayed) ? firstPlayed : since,
      topTrack: topId ? tracks[topId] : undefined,
      share: (topArtist.minutes * 60) / totalSecs,
      tier: tierFor(topArtist.minutes),
    }
  }

  // Era and genres, weighted by listening, only when enough of it is known.
  const years: { y: number; secs: number }[] = []
  const genreSecs = new Map<string, number>()
  let yearSecs = 0
  let genreKnown = 0
  for (const p of plays) {
    const t = tracks[p.id]
    const y = year(t.releaseDate)
    if (!Number.isNaN(y)) {
      years.push({ y, secs: p.secs })
      yearSecs += p.secs
    }
    if (t.genre) {
      genreSecs.set(t.genre, (genreSecs.get(t.genre) ?? 0) + p.secs)
      genreKnown += p.secs
    }
  }
  let era: WrappedData['era']
  if (yearSecs / totalSecs >= MIN_COVERAGE && years.length) {
    years.sort((a, b) => a.y - b.y)
    let acc = 0
    const mid = years.find((e) => (acc += e.secs) >= yearSecs / 2)!.y
    const thisYear = new Date(now).getFullYear()
    era = { year: mid, decade: `${Math.floor(mid / 10) * 10}s`, age: Math.max(0, thisYear - mid), coverage: yearSecs / totalSecs }
  }
  const genres =
    genreKnown / totalSecs >= MIN_COVERAGE
      ? [...genreSecs.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([name, s]) => ({ name, share: s / genreKnown }))
      : undefined

  // Artists heard for the first time in this period.
  const firstSeen = new Map<string, number>()
  for (const p of all) {
    const t = tracks[p.id]
    if (!t) continue
    const k = leadArtist(t.artist).toLowerCase()
    firstSeen.set(k, Math.min(firstSeen.get(k) ?? Infinity, p.at))
  }
  const periodArtists = new Set(plays.map((p) => leadArtist(tracks[p.id].artist).toLowerCase()))
  const newArtists = [...periodArtists].filter((k) => (firstSeen.get(k) ?? 0) >= since).length

  const personality = pickPersonality({ stats, plays, totalSecs, newArtists, periodArtists: periodArtists.size, era, artistShare: artistCard?.share ?? 0 })

  const quiz = seededShuffle(
    stats.topSongs.slice(0, 4).map((s) => s.track),
    stats.topSongs[0]?.track.id ?? '',
  )

  return { ...stats, since, firstSong, biggestDay, months, artistCard, personality, era, genres, newArtists, quiz }
}

/** Which of the six listening types fits best, each measured against its own bar. */
export function pickPersonality(x: {
  stats: Stats
  plays: Play[]
  totalSecs: number
  newArtists: number
  periodArtists: number
  era?: WrappedData['era']
  artistShare: number
}): Personality {
  const { stats, plays } = x
  if (plays.length < 5) return { ...PERSONALITIES.allrounder, line: 'Play a bit more and your listening type will show itself.' }
  const top = stats.topSongs[0]
  const repeatShare = top ? top.count / plays.length : 0
  const night = plays.filter((p) => {
    const h = new Date(p.at).getHours()
    return h >= 22 || h < 4
  }).length / plays.length
  const variety = x.periodArtists / plays.length
  const discovery = x.periodArtists ? x.newArtists / x.periodArtists : 0
  const thisYear = new Date().getFullYear()
  const scores: [Personality['id'], number, string][] = [
    ['repeat', repeatShare / 0.15, top ? `“${top.track.title}” got ${top.count} plays. When you love a song, you really love it.` : ''],
    ['devotee', x.artistShare / 0.35, `${stats.topArtists[0]?.name ?? 'One artist'} made up ${Math.round(x.artistShare * 100)}% of everything you played.`],
    ['digger', Math.min(variety / 0.5, discovery / 0.5), `${x.periodArtists} artists, ${x.newArtists} of them new to you. You never stop digging.`],
    ['night', night / 0.4, `${Math.round(night * 100)}% of your listening happened between 10 pm and 4 am.`],
    ['traveller', x.era ? (thisYear - x.era.year) / 20 : 0, x.era ? `Your music lives in the ${x.era.decade}, ${thisYear - x.era.year} years back on average.` : ''],
    ['fresh', x.era ? (x.era.year >= thisYear - 1 ? 1.1 : 0) : 0, 'You live for what’s new: most of your music came out in the last year or so.'],
  ]
  const [id, score, line] = scores.sort((a, b) => b[1] - a[1])[0]
  if (score < 1) return { ...PERSONALITIES.allrounder, line: 'A bit of everything: no single habit runs your listening.' }
  return { ...PERSONALITIES[id], line }
}

/** A fun way to picture the minutes. */
export function minutesLike(minutes: number) {
  const films = minutes / 150
  if (minutes >= 60 * 24 * 2) return `That’s ${Math.round(minutes / 60 / 24)} whole days of music.`
  if (films >= 2) return `As long as watching ${Math.round(films)} full-length films back to back.`
  if (minutes >= 90) return `That’s a ${Math.round(minutes / 60)}-hour road trip’s worth of music.`
  return 'Every minute counts.'
}
