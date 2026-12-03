// Stage: kinetic-typography lyrics, the way lyric videos are made by hand. Each line
// becomes a block where small linking words are thin and stacked, the key word is
// huge, and maybe one word is drawn as an outline. The blocks are laid out across a
// big canvas at different angles, and a camera flies from one to the next as the
// song is sung (components/Stage.tsx draws it). Everything here is plain functions
// so it can be tested and shared with the pop-out window (stage.html).
import type { LyricLine } from '../api/lyrics'

export type WordSize = 's' | 'm' | 'b' | 'o'

export interface StageWord {
  text: string
  size: WordSize
  /** Index of the word in the line (matches the timing from wordsOf). */
  k: number
}

export interface StageRow {
  size: WordSize
  words: StageWord[]
}

/** Little words that link the big ones, in English and Hinglish. */
const SMALL = new Set(
  `a an the and or but so if of to in on at by for from with into onto up as is am are was were be been being it its it's i i'm i'll i've i'd me my mine you you're your yours we us our he him his she her they them their this that these those there here what when where who why how not no do does did don't can can't will won't just oh ooh ah yeah hey la na
  hai hain ho hoon hun tha thi the ka ki ke ko se me mein main mai tu tum tera teri tere mera meri mere hum ham ye yeh woh wo jo bhi to toh na nahi nahin hi aur par pe kya kyun kaise jab tab ab sab koi kuch ek ik de di do le li ja ke`
    .split(/\s+/)
    .filter(Boolean),
)

const clean = (w: string) =>
  w
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}']/gu, '')

export const isSmall = (w: string) => SMALL.has(clean(w))

/** Sizes for each word of a line: one huge key word, maybe an outlined one, small linking words. */
export function styleLine(text: string): StageWord[] {
  const parts = text.split(/\s+/).filter(Boolean)
  const words: StageWord[] = parts.map((p, k) => ({ text: p, size: isSmall(p) ? 's' : 'm', k }))
  const content = words.filter((w) => w.size === 'm')
  if (!content.length) {
    // All linking words ("oh oh oh", "na na na"): make the last one the big one.
    if (words.length) words[words.length - 1].size = 'b'
    return words
  }
  // The key word: the longest, with a nudge towards the end of the line, where the stress usually lands.
  const score = (w: StageWord) => [...clean(w.text)].length + (w.k / Math.max(1, words.length - 1)) * 2.5
  const key = content.reduce((a, b) => (score(b) >= score(a) ? b : a))
  key.size = 'b'
  // A second strong word on longer lines gets the outline style.
  const rest = content.filter((w) => w !== key)
  if (words.length >= 5 && rest.length) {
    const second = rest.reduce((a, b) => (score(b) >= score(a) ? b : a))
    if ([...clean(second.text)].length >= 4) second.size = 'o'
  }
  return words
}

/**
 * Group a styled line into rows, as a lyric video would set it: big and outlined
 * words get a row each, and the words between them share rows of a few words.
 */
export function rowsOf(words: StageWord[]): StageRow[] {
  const rows: StageRow[] = []
  const len = (r: StageRow) => r.words.reduce((n, w) => n + [...w.text].length + 1, 0)
  for (const w of words) {
    const last = rows.at(-1)
    const alone = w.size === 'b' || w.size === 'o'
    const fits = last && last.size !== 'b' && last.size !== 'o' && !alone && last.words.length < 4 && len(last) + [...w.text].length <= 16
    if (fits) {
      last.words.push(w)
      if (w.size === 'm') last.size = 'm'
    } else rows.push({ size: w.size, words: [w] })
  }
  return rows
}

// ---------- icons ----------

/** Words that get a little drawing next to them, like the doodles in lyric videos. */
export const ICON_WORDS: Record<string, string[]> = {
  heart: ['love', 'lover', 'loving', 'heart', 'pyaar', 'pyar', 'ishq', 'dil', 'mohabbat', 'prem', 'jaan', 'sanam'],
  heartCrack: ['heartbreak', 'broken', 'break', 'toota', 'tuta', 'tooti', 'judaai', 'bewafa'],
  moon: ['night', 'tonight', 'moon', 'raat', 'chand', 'chaand', 'raatein', 'midnight'],
  sun: ['sun', 'sunshine', 'morning', 'suraj', 'subah', 'din', 'dhoop'],
  star: ['star', 'stars', 'sitare', 'sitaare', 'taare', 'tare', 'shine', 'shining'],
  rain: ['rain', 'raining', 'baarish', 'barish', 'barsaat', 'sawan', 'saawan', 'storm'],
  flame: ['fire', 'burn', 'burning', 'flame', 'aag', 'jalta', 'jale', 'jalna'],
  phone: ['call', 'phone', 'calling'],
  car: ['car', 'drive', 'driving', 'road', 'ride', 'safar', 'gaadi', 'gaddi', 'highway'],
  music: ['song', 'songs', 'music', 'dance', 'dancing', 'sing', 'singing', 'gaana', 'gana', 'naach', 'nache', 'nachle', 'beat', 'rhythm', 'melody'],
  map: ['map', 'maps', 'raah', 'raasta', 'rasta', 'manzil', 'path'],
  home: ['home', 'house', 'ghar'],
  clock: ['time', 'waqt', 'clock', 'forever', 'hamesha', 'lamha'],
  cloud: ['sky', 'skies', 'cloud', 'clouds', 'aasmaan', 'asmaan', 'fly', 'flying', 'udd', 'baadal', 'badal'],
  eye: ['eyes', 'eye', 'aankhen', 'aankhein', 'ankhiyan', 'nazar', 'nazrein'],
  drop: ['tears', 'cry', 'crying', 'aansu', 'aansoo', 'rona', 'roye'],
  message: ['talk', 'talking', 'conversation', 'words', 'baat', 'baatein', 'baaten'],
  waves: ['ocean', 'sea', 'waves', 'samundar', 'samandar', 'dariya', 'river', 'nadi'],
  crown: ['king', 'queen', 'crown', 'raja', 'rani', 'boss'],
  globe: ['world', 'duniya', 'jahan', 'zamana', 'earth'],
  zap: ['power', 'electric', 'energy', 'wild', 'crazy', 'pagal', 'deewana', 'diwana', 'deewani'],
  gem: ['money', 'paisa', 'gold', 'diamond', 'rich', 'sona'],
}

const ICON_BY_WORD = new Map(Object.entries(ICON_WORDS).flatMap(([icon, ws]) => ws.map((w) => [w, icon] as const)))

/** The first word in the line that has a drawing (big words first), and which drawing. */
export function iconFor(words: StageWord[]): { k: number; icon: string } | null {
  const order = [...words].sort((a, b) => rank(a.size) - rank(b.size))
  for (const w of order) {
    const icon = ICON_BY_WORD.get(clean(w.text))
    if (icon) return { k: w.k, icon }
  }
  return null
}
const rank = (s: WordSize) => (s === 'b' ? 0 : s === 'o' ? 1 : s === 'm' ? 2 : 3)

// ---------- energy ----------

/**
 * How energetic a song is, 0 (calm) to 1 (hype), from how fast the words come and
 * the genre. YouTube doesn't share its audio with the page, so this can't hear the
 * beat; the lyrics' own timing is a good stand-in.
 */
export function energyOf(lines: LyricLine[], genre = '', title = ''): number {
  let words = 0
  let secs = 0
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l.time == null || !l.text.trim()) continue
    const next = lines.slice(i + 1).find((x) => x.time != null)?.time
    if (next == null) continue
    const gap = next - l.time
    if (gap <= 0 || gap > 12) continue // long instrumental gaps aren't pace
    words += l.text.split(/\s+/).filter(Boolean).length
    secs += gap
  }
  const wps = secs > 20 ? words / secs : 1.8
  let e = (wps - 1.3) / 2
  if (/hip.?hop|rap|dance|electro|edm|house|techno|punjabi|bhangra|rock|metal|reggaeton|trap|drill|party/i.test(genre)) e += 0.25
  if (/ballad|classical|ambient|acoustic|lo.?fi|devotional|ghazal|sufi|jazz|soundtrack|instrumental|new age/i.test(genre)) e -= 0.15
  if (/\b(lo.?fi|slowed|unplugged|acoustic|reprise)\b/i.test(title)) e -= 0.2
  if (/\b(remix|mashup|club|bass ?boost(ed)?)\b/i.test(title)) e += 0.2
  return Math.min(1, Math.max(0, Math.round(e * 100) / 100))
}

// ---------- layout ----------

export interface Box {
  /** Centre of the block on the canvas. */
  x: number
  y: number
  /** Turn of the block, degrees. */
  rot: number
  w: number
  h: number
}

/** A small seeded random number source, so a song always gets the same layout. */
export function seeded(seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
  }
}

/** The space a turned block takes up (its axis-aligned bounding box), half-sizes. */
function extent(b: { w: number; h: number; rot: number }) {
  const r = (b.rot * Math.PI) / 180
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  return { hw: (b.w * c + b.h * s) / 2, hh: (b.w * s + b.h * c) / 2 }
}

function overlaps(a: Box, b: Box, gap: number) {
  const ea = extent(a)
  const eb = extent(b)
  return Math.abs(a.x - b.x) < ea.hw + eb.hw + gap && Math.abs(a.y - b.y) < ea.hh + eb.hh + gap
}

const TURNS = [0, 0, 0, 0, -90, 90, -8, 8, -4, 5]
const DIRS: [number, number][] = [
  [0, 1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, 1],
  [-1, 1],
  [0, -1],
  [1, -1],
]

/**
 * Place each block (given its unturned size) next to the one before, at a turn and
 * in a direction picked by the song's seed, never on top of the last few blocks.
 */
export function layout(sizes: { w: number; h: number }[], seed: string, gap = 70): Box[] {
  const rnd = seeded(seed)
  const out: Box[] = []
  for (let i = 0; i < sizes.length; i++) {
    const { w, h } = sizes[i]
    if (!i) {
      out.push({ x: 0, y: 0, rot: 0, w, h })
      continue
    }
    const prev = out[i - 1]
    // Sideways blocks only for short lines, or they become very tall towers.
    let rot = TURNS[Math.floor(rnd() * TURNS.length)]
    if (Math.abs(rot) === 90 && w > 900) rot = 0
    if (Math.abs(rot) === 90 && Math.abs(prev.rot) === 90) rot = 0
    const start = Math.floor(rnd() * DIRS.length)
    let placed: Box | null = null
    for (let tries = 0; tries < DIRS.length * 2 && !placed; tries++) {
      const [dx, dy] = DIRS[(start + tries) % DIRS.length]
      const ep = extent(prev)
      const ec = extent({ w, h, rot })
      const len = Math.hypot(dx, dy)
      const ux = dx / len
      const uy = dy / len
      // Far enough along the direction that the two boxes just clear each other.
      const reach = Math.min(ux ? (ep.hw + ec.hw + gap) / Math.abs(ux) : Infinity, uy ? (ep.hh + ec.hh + gap) / Math.abs(uy) : Infinity)
      const cand: Box = { x: Math.round(prev.x + ux * reach), y: Math.round(prev.y + uy * reach), rot, w, h }
      if (!out.slice(-8).some((b) => overlaps(b, cand, gap * 0.6))) placed = cand
    }
    // Boxed in on every side: go well below everything nearby.
    if (!placed) {
      const low = Math.max(...out.slice(-8).map((b) => b.y + extent(b).hh))
      placed = { x: prev.x, y: Math.round(low + gap + extent({ w, h, rot }).hh), rot, w, h }
    }
    out.push(placed)
  }
  return out
}

/** How far to zoom so a block fills a good part of the screen without spilling over. */
export function zoomFor(b: { w: number; h: number }, view: { w: number; h: number }) {
  const z = Math.min((view.w * 0.78) / b.w, (view.h * 0.62) / b.h)
  return Math.min(1.8, Math.max(0.35, z))
}
