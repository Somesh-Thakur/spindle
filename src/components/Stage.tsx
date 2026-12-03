// Stage: kinetic-typography lyrics for a second screen. The song's lines are laid out
// across a big canvas (lib/stage.ts) and a camera flies to each one as it is sung,
// with the words popping in on time. This component only draws: the app passes in
// the lyrics and a clock (StageOverlay), and so does the pop-out window (stage.html),
// which gets them from the main window.
import {
  Cloud,
  Clock,
  CloudRain,
  Crown,
  Droplet,
  Eye,
  Flame,
  Gem,
  Globe,
  Heart,
  HeartCrack,
  Home,
  Map,
  MessageCircle,
  Moon,
  Music,
  Phone,
  Car,
  Star,
  Sun,
  Waves,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { wordsOf, type LyricLine } from '../api/lyrics'
import { energyOf, iconFor, layout, rowsOf, seeded, styleLine, zoomFor, type Box } from '../lib/stage'
import '../styles/stage.css'

const ICONS: Record<string, LucideIcon> = {
  heart: Heart,
  heartCrack: HeartCrack,
  moon: Moon,
  sun: Sun,
  star: Star,
  rain: CloudRain,
  flame: Flame,
  phone: Phone,
  car: Car,
  music: Music,
  map: Map,
  home: Home,
  clock: Clock,
  cloud: Cloud,
  eye: Eye,
  drop: Droplet,
  message: MessageCircle,
  waves: Waves,
  crown: Crown,
  globe: Globe,
  zap: Zap,
  gem: Gem,
}

export interface StageSong {
  id: string
  title: string
  artist: string
  genre?: string
}

export interface StagePalette {
  base: string
  accent: string
  glow: string
}

interface Props {
  song: StageSong | null
  lines: LyricLine[]
  synced: boolean
  loading?: boolean
  palette: StagePalette
  /** The song position in seconds, lyric offset included. */
  now: () => number
  /** Buttons for the top bar (close, full screen, pop out…). */
  tools?: ReactNode
  /** Shown when there's nothing to draw. */
  empty?: ReactNode
}

export function Stage({ song, lines, synced, loading, palette, now, tools, empty }: Props) {
  const view = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const blockEls = useRef<(HTMLDivElement | null)[]>([])
  const [boxes, setBoxes] = useState<Box[] | null>(null)
  const [active, setActive] = useState(-1)
  const [overview, setOverview] = useState(false)
  // The row of the current line being sung, so the camera can follow a tall line down.
  const [row, setRow] = useState(0)
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight })
  const [idle, setIdle] = useState(false)

  // The sung lines, each styled and remembering its place in `lines` for word timing.
  const blocks = useMemo(() => {
    if (!synced) return []
    return lines.flatMap((l, i) => {
      if (l.time == null || !l.text.trim()) return []
      const words = styleLine(l.text)
      return [{ i, time: l.time, words, rows: rowsOf(words), icon: iconFor(words), timing: wordsOf(lines, i) }]
    })
  }, [lines, synced])

  const energy = useMemo(() => energyOf(lines, song?.genre, song?.title), [lines, song])
  const seed = `${song?.id ?? ''}:${blocks.length}`

  // Measure every block, then lay them out on the canvas.
  useLayoutEffect(() => {
    setBoxes(null)
    setActive(-1)
    if (!blocks.length) return
    let alive = true
    const measure = () => {
      if (!alive) return
      const sizes = blocks.map((_, n) => {
        const el = blockEls.current[n]
        return { w: el?.offsetWidth ?? 400, h: el?.offsetHeight ?? 120 }
      })
      setBoxes(layout(sizes, seed))
    }
    measure()
    void document.fonts?.ready.then(measure)
    return () => {
      alive = false
    }
  }, [blocks, seed])

  useEffect(() => {
    const on = () => setSize({ w: innerWidth, h: innerHeight })
    addEventListener('resize', on)
    return () => removeEventListener('resize', on)
  }, [])

  // Hide the top bar and the pointer after a few still seconds.
  useEffect(() => {
    let t = 0
    const wake = () => {
      setIdle(false)
      clearTimeout(t)
      t = window.setTimeout(() => setIdle(true), 2500)
    }
    wake()
    addEventListener('pointermove', wake)
    addEventListener('keydown', wake)
    return () => {
      clearTimeout(t)
      removeEventListener('pointermove', wake)
      removeEventListener('keydown', wake)
    }
  }, [])

  // The clock: which line is being sung, which of its words have started, and
  // whether we're in a long gap (then the camera pulls back to show the map).
  const activeRef = useRef(-1)
  const rowRef = useRef(0)
  const overRef = useRef(false)
  useEffect(() => {
    if (!blocks.length) return
    let raf = 0
    let lastKick = -1
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const t = now()
      let a = -1
      for (let n = 0; n < blocks.length; n++) if (blocks[n].time <= t + 0.12) a = n
      if (a !== activeRef.current) {
        // Moving back (a seek) or on: words of lines that aren't current start hidden again.
        world.current?.querySelectorAll('.st-w.hit').forEach((el) => {
          if (Number((el.closest('[data-b]') as HTMLElement)?.dataset.b) !== a) el.classList.remove('hit')
        })
        activeRef.current = a
        rowRef.current = 0
        setActive(a)
        setRow(0)
      }
      if (a >= 0) {
        const b = blocks[a]
        const el = blockEls.current[a]
        el?.querySelectorAll<HTMLElement>('.st-w').forEach((w) => {
          const k = Number(w.dataset.k)
          const start = b.timing[k]?.start ?? b.time
          const hit = t >= start - 0.04
          if (hit && !w.classList.contains('hit')) {
            w.classList.add('hit')
            const r = Number((w.closest('[data-r]') as HTMLElement | null)?.dataset.r ?? 0)
            if (r > rowRef.current) {
              rowRef.current = r
              setRow(r)
            }
            // Energetic songs: the screen kicks when a big word lands.
            if (energy > 0.55 && w.classList.contains('st-b') && lastKick !== a) {
              lastKick = a
              const v = view.current
              v?.classList.remove('kick')
              void v?.offsetWidth
              v?.classList.add('kick')
            }
          }
        })
      }
      // A long gap: nothing sung for a while and nothing coming soon.
      const cur = a >= 0 ? blocks[a] : null
      const lastEnd = cur ? (cur.timing.at(-1)?.end ?? cur.time + 2) : -Infinity
      const next = blocks[a + 1]?.time ?? Infinity
      const over = a >= 0 && t > lastEnd + 2.5 && next - t > 3.5
      if (over !== overRef.current) {
        overRef.current = over
        setOverview(over)
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [blocks, now, energy])

  // Where the camera is: on the current block, or pulled back over the recent ones.
  const camera = useMemo(() => {
    if (!boxes?.length) return null
    const rnd = seeded(`${seed}:tilt:${active}`)
    const strength = 4 + energy * 10
    if (active < 0) {
      const b = boxes[0]
      return { x: b.x, y: b.y, rot: 0, z: zoomFor(b, size) * 0.55, tx: 0, ty: 0 }
    }
    if (overview) {
      const near = boxes.slice(Math.max(0, active - 5), active + 1)
      const minX = Math.min(...near.map((b) => b.x - Math.max(b.w, b.h) / 2))
      const maxX = Math.max(...near.map((b) => b.x + Math.max(b.w, b.h) / 2))
      const minY = Math.min(...near.map((b) => b.y - Math.max(b.w, b.h) / 2))
      const maxY = Math.max(...near.map((b) => b.y + Math.max(b.w, b.h) / 2))
      const z = Math.min(1, Math.max(0.12, Math.min((size.w * 0.85) / (maxX - minX), (size.h * 0.8) / (maxY - minY))))
      return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, rot: 0, z, tx: 0, ty: 0 }
    }
    const b = boxes[active]
    const tilt = { tx: (rnd() - 0.5) * strength, ty: (rnd() - 0.5) * strength * 1.4 }
    let z = zoomFor(b, size)
    // A tall line: zoom in on the part being sung and glide down it row by row.
    const rowEl = blockEls.current[active]?.querySelector<HTMLElement>(`[data-r="${row}"]`)
    const zWide = Math.min(1.8, (size.w * 0.8) / b.w)
    if (rowEl && z < zWide * 0.8) {
      z = Math.max(0.35, Math.min(zWide, (size.h * 0.34) / rowEl.offsetHeight))
      const dy = Math.max(-b.h / 2 + (size.h * 0.3) / z, Math.min(b.h / 2 - (size.h * 0.3) / z, rowEl.offsetTop + rowEl.offsetHeight / 2 - b.h / 2))
      const r = (b.rot * Math.PI) / 180
      return { x: b.x - dy * Math.sin(r), y: b.y + dy * Math.cos(r), rot: b.rot, z, ...tilt }
    }
    return { x: b.x, y: b.y, rot: b.rot, z, ...tilt }
  }, [boxes, active, overview, size, energy, seed, row])

  const move = overview ? 2.2 : 1.25 - energy * 0.65
  const style = {
    '--st-base': palette.base,
    '--st-accent': palette.accent,
    '--st-glow': palette.glow,
    '--st-move': `${move}s`,
    '--st-pop': `${0.6 - energy * 0.3}s`,
  } as CSSProperties

  const worldTransform = camera
    ? `translate(${size.w / 2}px, ${size.h / 2}px) rotateX(${camera.tx}deg) rotateY(${camera.ty}deg) scale(${camera.z}) rotate(${-camera.rot}deg) translate(${-camera.x}px, ${-camera.y}px)`
    : undefined

  const showIntro = !!song && blocks.length > 0 && active < 0
  const nothing = !blocks.length

  return (
    <div className={`stage ${idle ? 'is-idle' : ''} ${energy > 0.55 ? 'is-hype' : energy < 0.3 ? 'is-calm' : ''}`} style={style} ref={view}>
      <div className="st-glow" aria-hidden="true" />
      <div className="st-shake">
        <div className="st-world" ref={world} style={{ transform: worldTransform, opacity: boxes ? 1 : 0 }} aria-hidden={nothing}>
          {camera && <Grid x={camera.x} y={camera.y} />}
          {blocks.map((b, n) => {
            const box = boxes?.[n]
            const state = n === active ? 'is-on' : n < active ? 'is-past' : 'is-next'
            const far = active >= 0 && (n < active - 7 || n > active + 1)
            const Icon = b.icon ? ICONS[b.icon.icon] : null
            return (
              <div
                key={b.i}
                data-b={n}
                ref={(el) => (blockEls.current[n] = el)}
                className={`st-block st-a${b.i % 3} ${state} ${far ? 'is-far' : ''}`}
                style={box ? { left: box.x - box.w / 2, top: box.y - box.h / 2, transform: `rotate(${box.rot}deg)` } : undefined}
              >
                {b.rows.map((r, ri) => (
                  <div key={ri} data-r={ri} className={`st-row st-row-${r.size}`}>
                    {r.words.map((w) => (
                      <span key={w.k} data-k={w.k} className={`st-w st-${w.size}`} style={{ '--d': `${(w.k % 4) * 0.03}s` } as CSSProperties}>
                        {w.text}
                        {Icon && b.icon!.k === w.k && (
                          <i className="st-icon">
                            <Icon size="0.55em" strokeWidth={2.2} />
                          </i>
                        )}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </div>

      {showIntro && (
        <div className="st-intro">
          <span>Now on stage</span>
          <b>{song!.title}</b>
          <em>{song!.artist}</em>
        </div>
      )}

      {nothing && (
        <div className="st-empty">
          {loading ? (
            <p>Finding the lyrics…</p>
          ) : (
            (empty ?? (
              <>
                {song && <b>{song.title}</b>}
                <p>{song ? 'Stage needs timed lyrics, and this song doesn’t have them yet.' : 'Play something in Spindle and its lyrics come up here.'}</p>
              </>
            ))
          )}
        </div>
      )}

      <header className="st-top">
        {song ? (
          <div className="st-song">
            <b>{song.title}</b>
            <span>{song.artist}</span>
          </div>
        ) : (
          <span />
        )}
        <div className="st-tools">{tools}</div>
      </header>
    </div>
  )
}

/**
 * Faint dots under the lyrics, so the camera's moves read as travel across a place.
 * A big patch around wherever the camera is, snapped to the dot spacing so the dots
 * themselves never jump when it moves.
 */
function Grid({ x, y }: { x: number; y: number }) {
  const half = 4800
  const snap = (v: number) => Math.round(v / 48) * 48
  return <div className="st-grid" style={{ left: snap(x) - half, top: snap(y) - half, width: half * 2, height: half * 2 }} />
}
