// Spindle Wrapped: your listening as a full-screen story with its own soundtrack,
// for any period, any day. Tap the right side (or →) for the next slide, the left
// side (or ←) to go back; slides move on by themselves unless you hold (which also
// pauses the music). The numbers come from lib/wrapped.ts, the music and filled-in
// songs from lib/wrappedExtras.ts, the share images from lib/wrappedCards.ts.
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronRight, Download, Pause, Play, RotateCcw, Share2, Volume2, VolumeX, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { Artwork } from '../components/Artwork'
import { extractPalette } from '../lib/color'
import { FitBox } from '../lib/fitWords'
import { trackArt } from '../lib/format'
import { leadArtist, PERIODS, useHistory, type Period } from '../lib/history'
import { drawStats, STORY_H, STORY_W, storyBlob } from '../lib/storyCard'
import { displayName, useAccount } from '../lib/sync'
import type { Track } from '../lib/types'
import { toast } from '../components/Toast'
import { computeWrapped, minutesLike, periodStart, type WrappedData } from '../lib/wrapped'
import { drawWrappedCard, type WrappedCardKind } from '../lib/wrappedCards'
import { fillIn, previewOf, Soundtrack } from '../lib/wrappedExtras'
import { usePlayer } from '../store/player'

const SLIDE_MS = 7000

// ---------- Little pieces ----------

/** Counts up to `to` as the slide appears. */
function CountUp({ to, ms = 1600 }: { to: number; ms?: number }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms)
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [to, ms])
  return <>{n.toLocaleString()}</>
}

const ease = [0.2, 0.8, 0.2, 1] as const
const rise = (delay = 0) => ({ initial: { opacity: 0, y: 40 }, animate: { opacity: 1, y: 0 }, transition: { delay, duration: 0.7, ease } })
/** Big type that widens into place. */
const stretch = (delay = 0) => ({
  initial: { opacity: 0, scale: 0.92, fontVariationSettings: "'wdth' 50, 'wght' 900" },
  animate: { opacity: 1, scale: 1, fontVariationSettings: "'wdth' 125, 'wght' 900" },
  transition: { delay, duration: 1, ease },
})

const fmtDay = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })

interface SlideDef {
  key: string
  /** Song behind this slide (its preview plays; its cover colours the slide). */
  song?: Track
  colors: [string, string]
  ms?: number
  /** Waits for an answer instead of moving on by itself. */
  waits?: boolean
  node: ReactNode
}

// ---------- The slides ----------

function Quiz({ options, answer, onDone }: { options: Track[]; answer: Track; onDone: () => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const pick = (id: string) => {
    if (picked) return
    setPicked(id)
    setTimeout(onDone, 1900)
  }
  return (
    <>
      <motion.p className="wr-kicker" {...rise()}>
        Quick one
      </motion.p>
      <motion.h2 className="wr-title wr-xl" {...rise(0.15)}>
        Which song did you play the most?
      </motion.h2>
      <div className="wr-quiz">
        {options.map((t, i) => {
          const state = picked ? (t.id === answer.id ? 'is-right' : t.id === picked ? 'is-wrong' : 'is-faded') : ''
          return (
            <motion.button key={t.id} className={`wr-option ${state}`} {...rise(0.35 + i * 0.1)} onClick={() => pick(t.id)}>
              <Artwork src={t.art} size={160} />
              <span>
                <b>{t.title}</b>
                <small>{t.artist}</small>
              </span>
            </motion.button>
          )
        })}
      </div>
      <motion.p className="wr-note" key={picked ?? 'q'} {...rise(0.1)}>
        {!picked ? 'Tap your guess.' : picked === answer.id ? 'You know yourself. Let’s see it…' : 'Not quite! Here’s the real one…'}
      </motion.p>
    </>
  )
}

function buildSlides(w: WrappedData, label: string, h: { next: () => void; share: () => void; replay: () => void; playTop: () => void }): SlideDef[] {
  const top = w.topSongs[0]
  const out: SlideDef[] = []
  const song = (i: number) => w.topSongs[i]?.track

  // 1. Intro
  out.push({
    key: 'intro',
    song: song(4) ?? song(2) ?? song(0),
    colors: ['#14082a', '#ff3b5c'],
    ms: 5000,
    node: (
      <>
        <motion.p className="wr-kicker" {...rise()}>
          Spindle Wrapped
        </motion.p>
        <motion.h1 className="wr-huge wr-kinetic" {...stretch(0.15)}>
          {label}
        </motion.h1>
        <motion.p className="wr-note" {...rise(0.8)}>
          {w.plays.toLocaleString()} plays. Let’s see what they say about you.
        </motion.p>
      </>
    ),
  })

  // 2. Where it started
  if (w.firstSong)
    out.push({
      key: 'first',
      song: w.firstSong.track,
      colors: ['#0b1730', '#5cc8ff'],
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            It all started on {fmtDay(w.firstSong.at)} with
          </motion.p>
          <motion.div className="wr-cover wr-spin-in" initial={{ opacity: 0, rotate: -25, scale: 0.6 }} animate={{ opacity: 1, rotate: 0, scale: 1 }} transition={{ delay: 0.3, type: 'spring', stiffness: 120, damping: 14 }}>
            <Artwork src={w.firstSong.track.art} size={480} eager />
          </motion.div>
          <motion.h2 className="wr-title" {...rise(0.7)}>
            {w.firstSong.track.title}
          </motion.h2>
          <motion.p className="wr-sub" {...rise(0.8)}>
            {w.firstSong.track.artist}
          </motion.p>
        </>
      ),
    })

  // 3. Minutes
  out.push({
    key: 'minutes',
    song: song(3) ?? song(1),
    colors: ['#1a0b2e', '#ec4899'],
    node: (
      <>
        <motion.p className="wr-kicker" {...rise()}>
          You listened for
        </motion.p>
        <motion.h2 className="wr-huge" {...rise(0.15)}>
          <CountUp to={w.minutes} />
        </motion.h2>
        <motion.p className="wr-big" {...rise(0.4)}>
          minutes
        </motion.p>
        <motion.p className="wr-note" {...rise(1.4)}>
          {minutesLike(w.minutes)} Across {w.songs.toLocaleString()} songs and {w.artists.toLocaleString()} artists.
        </motion.p>
      </>
    ),
  })

  // 4. Biggest day
  if (w.biggestDay)
    out.push({
      key: 'day',
      song: w.biggestDay.songs[0],
      colors: ['#211306', '#ffb020'],
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            Your biggest day
          </motion.p>
          <motion.h2 className="wr-title wr-xl" {...stretch(0.15)}>
            {fmtDay(w.biggestDay.at)}
          </motion.h2>
          <motion.p className="wr-note" {...rise(0.6)}>
            <b>{w.biggestDay.minutes.toLocaleString()} minutes</b> of music in one day. On repeat:
          </motion.p>
          <div className="wr-chips">
            {w.biggestDay.songs.map((t, i) => (
              <motion.span key={t.id} className="wr-chip" {...rise(0.9 + i * 0.15)}>
                <Artwork src={t.art} size={80} />
                {t.title}
              </motion.span>
            ))}
          </div>
        </>
      ),
    })

  // 5. Months
  if (w.months && w.months.some((m) => m.minutes > 0)) {
    const max = Math.max(...w.months.map((m) => m.minutes)) || 1
    const peak = w.months.reduce((a, b) => (b.minutes > a.minutes ? b : a))
    out.push({
      key: 'months',
      colors: ['#06232a', '#14b8a6'],
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            Month by month
          </motion.p>
          <motion.h2 className="wr-title" {...rise(0.15)}>
            {peak.label} was your loudest month
          </motion.h2>
          <div className="wr-months">
            {w.months.map((m, i) => (
              <div key={i} className={m === peak ? 'is-peak' : ''}>
                <motion.i initial={{ height: 0 }} animate={{ height: `${Math.max(3, (m.minutes / max) * 100)}%` }} transition={{ delay: 0.4 + i * 0.07, duration: 0.8, ease }} />
                <small>{m.label.slice(0, 1)}</small>
              </div>
            ))}
          </div>
          <motion.p className="wr-note" {...rise(1.4)}>
            {peak.minutes.toLocaleString()} minutes in {peak.label}.
          </motion.p>
        </>
      ),
    })
  }

  // 6. Personality
  out.push({
    key: 'type',
    song: w.artistCard?.topTrack ?? song(2),
    colors: w.personality.colors,
    ms: 8000,
    node: (
      <>
        <motion.p className="wr-kicker" {...rise()}>
          Your listening type
        </motion.p>
        <div className="wr-grooves" aria-hidden="true" />
        <motion.h2 className="wr-huge wr-kinetic wr-type" {...stretch(0.3)}>
          {w.personality.name}
        </motion.h2>
        <motion.p className="wr-note" {...rise(1.1)}>
          {w.personality.line}
        </motion.p>
      </>
    ),
  })

  // 7. Genres
  if (w.genres?.length)
    out.push({
      key: 'genres',
      colors: ['#0d1b3d', '#6e56ff'],
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            Your sound
          </motion.p>
          <motion.h2 className="wr-title wr-xl" {...rise(0.15)}>
            {w.genres[0].name}
          </motion.h2>
          <div className="wr-genres">
            {w.genres.map((g, i) => (
              <div key={g.name}>
                <span>
                  {g.name}
                  <b>{Math.round(g.share * 100)}%</b>
                </span>
                <motion.i initial={{ width: 0 }} animate={{ width: `${Math.max(4, g.share * 100)}%` }} transition={{ delay: 0.5 + i * 0.15, duration: 0.9, ease }} />
              </div>
            ))}
          </div>
        </>
      ),
    })

  // 8. Era
  if (w.era)
    out.push({
      key: 'era',
      colors: ['#24120a', '#ff8a4c'],
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            Your music’s sweet spot
          </motion.p>
          <motion.h2 className="wr-huge wr-kinetic" {...stretch(0.15)}>
            {w.era.decade}
          </motion.h2>
          <motion.p className="wr-note" {...rise(0.9)}>
            Half of what you played came out before {w.era.year}, half after. On average your songs are <b>{w.era.age} years old</b>.
          </motion.p>
        </>
      ),
    })

  // 9. Top artist card
  if (w.artistCard) {
    const a = w.artistCard
    out.push({
      key: 'artist',
      song: a.topTrack,
      colors: ['#120a22', a.tier.color],
      ms: 8500,
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            Your top artist
          </motion.p>
          <motion.div
            className="wr-card"
            style={{ ['--tier' as string]: a.tier.color }}
            initial={{ rotateY: 180, opacity: 0, scale: 0.8 }}
            animate={{ rotateY: 0, opacity: 1, scale: 1 }}
            transition={{ delay: 0.25, duration: 1.1, ease }}
          >
            <span className="wr-tier">{a.tier.name}</span>
            <div className="wr-card-art">
              <Artwork src={a.art} size={480} round eager />
            </div>
            <b className="wr-card-name">{a.name}</b>
            <div className="wr-card-stats">
              <span>
                <small>Minutes</small>
                {a.minutes.toLocaleString()}
              </span>
              <span>
                <small>Plays</small>
                {a.plays.toLocaleString()}
              </span>
              <span>
                <small>Since</small>
                {new Date(a.firstPlayed).toLocaleDateString([], { month: 'short', year: 'numeric' })}
              </span>
            </div>
            {a.topTrack && <small className="wr-card-fav">Favourite: {a.topTrack.title}</small>}
          </motion.div>
          <motion.p className="wr-note" {...rise(1.4)}>
            {Math.round(a.share * 100)}% of all your listening.
          </motion.p>
        </>
      ),
    })
  }

  // 10. Top artists
  if (w.topArtists.length >= 3)
    out.push({
      key: 'artists',
      colors: ['#26102e', '#ec4899'],
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            Your top artists
          </motion.p>
          <ol className="wr-list">
            {w.topArtists.slice(0, 5).map((a, i) => (
              <motion.li key={a.name} {...rise(0.2 + i * 0.14)}>
                <span className="wr-rank">{i + 1}</span>
                <Artwork src={a.art} size={96} round />
                <span className="wr-li-text">
                  <b>{a.name}</b>
                  <small>{a.minutes.toLocaleString()} min</small>
                </span>
              </motion.li>
            ))}
          </ol>
        </>
      ),
    })

  // 11. Countdown #5 → #2
  const runners = w.topSongs.slice(1, 5).reverse()
  if (runners.length >= 2)
    out.push({
      key: 'countdown',
      song: song(1),
      colors: ['#08262a', '#3ddc97'],
      ms: 2200 + runners.length * 1300,
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            The countdown
          </motion.p>
          <ol className="wr-list wr-countdown">
            {runners.map((s, i) => (
              <motion.li key={s.track.id} initial={{ opacity: 0, x: -60, scale: 0.9 }} animate={{ opacity: 1, x: 0, scale: 1 }} transition={{ delay: 0.5 + i * 1.2, duration: 0.6, ease }}>
                <span className="wr-rank">{w.topSongs.indexOf(s) + 1}</span>
                <Artwork src={s.track.art} size={96} />
                <span className="wr-li-text">
                  <b>{s.track.title}</b>
                  <small>{s.track.artist}</small>
                </span>
                <span className="wr-count">{s.count}×</span>
              </motion.li>
            ))}
          </ol>
          <motion.p className="wr-note" {...rise(0.6 + runners.length * 1.2)}>
            And your number one…
          </motion.p>
        </>
      ),
    })

  // 12. Quiz
  if (top && w.quiz.length >= 2)
    out.push({ key: 'quiz', song: song(1), colors: ['#1d0f33', '#b69cff'], waits: true, node: <Quiz options={w.quiz} answer={top.track} onDone={h.next} /> })

  // 13. Number one
  if (top)
    out.push({
      key: 'number-one',
      song: top.track,
      colors: ['#160c2c', '#ff3b5c'],
      ms: 9000,
      node: (
        <>
          <motion.p className="wr-kicker" {...rise()}>
            Your number one song
          </motion.p>
          <motion.div className="wr-vinyl" initial={{ opacity: 0, scale: 0.5, rotate: -90 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={{ delay: 0.2, type: 'spring', stiffness: 90, damping: 14 }}>
            <div className="wr-vinyl-disc">
              <Artwork src={top.track.art} size={480} eager />
            </div>
          </motion.div>
          <motion.h2 className="wr-title wr-xl" {...rise(0.8)}>
            {top.track.title}
          </motion.h2>
          <motion.p className="wr-sub" {...rise(0.9)}>
            {top.track.artist}
          </motion.p>
          <motion.p className="wr-note" {...rise(1.4)}>
            You played it <b>{top.count}</b> {top.count === 1 ? 'time' : 'times'}.
          </motion.p>
        </>
      ),
    })

  // 14. Receipt
  if (w.topSongs.length >= 3)
    out.push({
      key: 'receipt',
      colors: ['#1b1026', '#ffb020'],
      ms: 8000,
      node: (
        <motion.div className="wr-receipt" initial={{ y: '-110%' }} animate={{ y: 0 }} transition={{ delay: 0.2, duration: 1.4, ease }}>
          <b className="wr-receipt-head">SPINDLE</b>
          <small>{label.toUpperCase()}</small>
          <hr />
          {w.topSongs.slice(0, 8).map((s, i) => (
            <div key={s.track.id} className="wr-receipt-row">
              <span>
                {String(i + 1).padStart(2, '0')} {s.track.title}
              </span>
              <span>{s.count}x</span>
            </div>
          ))}
          <hr />
          <div className="wr-receipt-row wr-receipt-total">
            <span>TOTAL</span>
            <span>{w.minutes.toLocaleString()} MIN</span>
          </div>
          <small>THANK YOU FOR LISTENING</small>
        </motion.div>
      ),
    })

  // 15. The end
  out.push({
    key: 'end',
    song: top?.track,
    colors: ['#170d24', '#ff3b5c'],
    node: (
      <>
        <motion.p className="wr-kicker" {...rise()}>
          That’s a wrap
        </motion.p>
        <motion.h2 className="wr-title wr-xl" {...stretch(0.15)}>
          Your {label.toLowerCase()} on Spindle
        </motion.h2>
        <motion.div className="wr-actions" {...rise(0.6)}>
          <button className="btn btn-primary" onClick={h.share}>
            <Share2 size={16} /> Share your Wrapped
          </button>
          {top && (
            <button className="btn" onClick={h.playTop}>
              <Play size={16} fill="currentColor" strokeWidth={0} /> Play your top songs
            </button>
          )}
          <button className="btn btn-ghost" onClick={h.replay}>
            <RotateCcw size={16} /> Watch again
          </button>
        </motion.div>
      </>
    ),
  })
  return out
}

// ---------- Sharing ----------

const CARDS: { kind: WrappedCardKind | 'summary'; label: string }[] = [
  { kind: 'summary', label: 'Summary' },
  { kind: 'song', label: 'Number one' },
  { kind: 'artist', label: 'Artist card' },
  { kind: 'personality', label: 'Listening type' },
  { kind: 'receipt', label: 'Receipt' },
]

function WrappedShare({ w, label, onClose }: { w: WrappedData; label: string; onClose: () => void }) {
  const [kind, setKind] = useState<WrappedCardKind | 'summary'>('summary')
  const [drawn, setDrawn] = useState<HTMLCanvasElement | null>(null)
  const view = useRef<HTMLCanvasElement>(null)
  const user = useAccount((s) => s.user)
  const name = user ? displayName(user) : ''
  const kinds = CARDS.filter((c) => (c.kind === 'artist' ? !!w.artistCard : c.kind === 'song' || c.kind === 'receipt' ? w.topSongs.length > 0 : true))

  useEffect(() => {
    let alive = true
    setDrawn(null)
    const canvas = document.createElement('canvas')
    const work =
      kind === 'summary'
        ? drawStats(canvas, {
            c1: '#1a0b2e',
            c2: '#ff3b5c',
            period: label,
            name,
            minutes: w.minutes,
            plays: w.plays,
            songs: w.songs,
            streak: w.streak,
            topArtist: w.topArtists[0],
            topSongs: w.topSongs.map((s) => ({ title: s.track.title, artist: s.track.artist, art: s.track.art, count: s.count })),
          })
        : drawWrappedCard(canvas, kind, w, label, name)
    work.then(() => {
      if (!alive) return
      view.current?.getContext('2d')!.drawImage(canvas, 0, 0)
      setDrawn(canvas)
    })
    return () => {
      alive = false
    }
  }, [kind, w, label, name])

  const fileName = `spindle-wrapped-${kind}.png`
  const download = async () => {
    if (!drawn) return
    const url = URL.createObjectURL(await storyBlob(drawn))
    Object.assign(document.createElement('a'), { href: url, download: fileName }).click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    toast('Saved your Wrapped image')
  }
  const probe = typeof File !== 'undefined' ? new File([], fileName, { type: 'image/png' }) : null
  const canShare = !!probe && typeof navigator.canShare === 'function' && navigator.canShare({ files: [probe] })

  return (
    <motion.div className="share-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} onPointerDown={(e) => e.stopPropagation()}>
      <motion.div className="share-sheet glass is-story" role="dialog" aria-modal="true" aria-label="Share your Wrapped" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }} onClick={(e) => e.stopPropagation()}>
        <div className="story-maker">
          <div className="story-stage">
            <div className="story-phone">
              <canvas ref={view} width={STORY_W} height={STORY_H} className={drawn ? '' : 'is-loading'} role="img" aria-label="Preview of the image" />
            </div>
          </div>
          <div className="story-controls">
            <div className="share-head">
              <h2 className="story-h">Share your Wrapped</h2>
              <button className="icon-btn" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <p className="story-sub">Pick a card and post it to your story, or send it to a friend.</p>
            <div className="wr-card-picks" role="radiogroup" aria-label="Card">
              {kinds.map((c) => (
                <button key={c.kind} role="radio" aria-checked={kind === c.kind} className={kind === c.kind ? 'is-on' : ''} onClick={() => setKind(c.kind)}>
                  {kind === c.kind && <Check size={14} />} {c.label}
                </button>
              ))}
            </div>
            <div className="story-actions">
              <button className="btn btn-primary" onClick={download} disabled={!drawn}>
                <Download size={16} /> Download image
              </button>
              {canShare && (
                <button className="btn" disabled={!drawn} onClick={async () => drawn && navigator.share({ files: [new File([await storyBlob(drawn)], fileName, { type: 'image/png' })] }).catch(() => {})}>
                  <Share2 size={16} /> Share
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  )
}

// ---------- The story ----------

function WrappedView() {
  const nav = useNavigate()
  const plays = useHistory((s) => s.plays)
  const tracks = useHistory((s) => s.tracks)
  const country = usePlayer((s) => s.country)
  const [period, setPeriod] = useState<Period | null>(null)
  const [data, setData] = useState<WrappedData | null>(null)
  const [loading, setLoading] = useState(false)
  const [i, setI] = useState(0)
  const [held, setHeld] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [muted, setMuted] = useState(false)
  const [palettes, setPalettes] = useState<Record<string, [string, string]>>({})
  const sound = useRef<Soundtrack | null>(null)
  sound.current ??= new Soundtrack()

  // Leaving Wrapped: the music stops and the app's player picks up again if it was playing.
  useEffect(() => () => sound.current?.stop(), [])

  const label = PERIODS.find((p) => p.id === period)?.label ?? ''

  const start = async (p: Period) => {
    // Phones only let sound start from a tap: unlock it now, inside this one.
    sound.current!.unlock()
    setPeriod(p)
    setI(0)
    setLoading(true)
    const since = periodStart(p)
    const secs = new Map<string, number>()
    for (const pl of plays) if (pl.at >= since) secs.set(pl.id, (secs.get(pl.id) ?? 0) + pl.secs)
    const mostPlayed = [...secs.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
    const filled = await fillIn(tracks, mostPlayed, country).catch(() => tracks)
    setData(computeWrapped(plays, filled, p))
    setLoading(false)
  }

  const slides = useMemo(
    () =>
      data
        ? buildSlides(data, label, {
            next: () => setI((n) => n + 1),
            share: () => setSharing(true),
            replay: () => setI(0),
            playTop: () => {
              sound.current?.stop()
              usePlayer.getState().playList(data.topSongs.map((s) => s.track), 0)
              nav(-1)
            },
          })
        : [],
    [data, label, nav],
  )
  const last = slides.length - 1
  const slide = slides[Math.min(i, Math.max(0, last))]
  const paused = held || sharing || i === last || !!slide?.waits

  // Each slide's cover colours it (falling back to the slide's own colours).
  useEffect(() => {
    let alive = true
    for (const s of slides)
      if (s.song && !palettes[s.song.id])
        extractPalette(trackArt(s.song, 100)).then(
          (p) => alive && setPalettes((all) => ({ ...all, [s.song!.id]: [p.base, p.accent] })),
          () => {},
        )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides])

  // The soundtrack follows the slides (a slide without its own song keeps the last one).
  useEffect(() => {
    if (slide) sound.current?.play(previewOf(slide.song))
  }, [slide])
  useEffect(() => sound.current?.hold(held), [held])
  useEffect(() => sound.current?.setMuted(muted), [muted])

  // Move on by itself, unless held, sharing, waiting for an answer, or at the end.
  const ms = slide?.ms ?? SLIDE_MS
  useEffect(() => {
    if (!slides.length || paused) return
    const id = setTimeout(() => setI((n) => Math.min(last, n + 1)), ms)
    return () => clearTimeout(id)
  }, [i, slides.length, paused, last, ms])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') nav(-1)
      if (!slides.length || sharing) return
      if (e.key === 'ArrowRight' || e.key === ' ') setI((n) => Math.min(last, n + 1))
      if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1))
      if (e.key.toLowerCase() === 'm') setMuted((m) => !m)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [slides.length, last, nav, sharing])

  const tap = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button, a')) return
    if (slide?.waits) return
    const r = e.currentTarget.getBoundingClientRect()
    if (e.clientX - r.left < r.width * 0.3) setI((n) => Math.max(0, n - 1))
    else setI((n) => Math.min(last, n + 1))
  }

  const close = (
    <button className="icon-btn wr-close" onClick={() => nav(-1)} aria-label="Close Wrapped">
      <X size={20} />
    </button>
  )

  // Pick a period.
  if (!period || loading || !data)
    return (
      <div className="wrapped">
        {close}
        <div className="wr-slide wr-start">
          <div className="wr-deco" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <FitBox className="wr-body">
            <motion.p className="wr-kicker" {...rise()}>
              Spindle
            </motion.p>
            <motion.h1 className="wr-huge wr-brand wr-kinetic" {...stretch(0.1)}>
              Wrapped
            </motion.h1>
            {loading ? (
              <motion.p className="wr-note wr-loading" {...rise()}>
                Wrapping up your {label.toLowerCase()}…
              </motion.p>
            ) : (
              <>
                <motion.p className="wr-note" {...rise(0.3)}>
                  Your listening as a story, with sound on. Any time, for any stretch:
                </motion.p>
                <motion.div className="wr-periods" {...rise(0.45)}>
                  {PERIODS.map((p) => (
                    <button key={p.id} className="btn" onClick={() => void start(p.id)}>
                      {p.label} <ChevronRight size={16} />
                    </button>
                  ))}
                </motion.div>
              </>
            )}
          </FitBox>
        </div>
      </div>
    )

  if (data.plays < 3)
    return (
      <div className="wrapped">
        {close}
        <div className="wr-slide wr-start">
          <div className="wr-body">
            <h2 className="wr-title">Not much to wrap yet</h2>
            <p className="wr-note">Play a few more songs {period === 'all' ? '' : 'or pick a longer period'} and come back.</p>
            <button className="btn" onClick={() => (sound.current?.stop(), setPeriod(null), setData(null))}>
              Pick another period
            </button>
          </div>
        </div>
      </div>
    )

  const colors = (slide.song && palettes[slide.song.id]) || slide.colors
  return (
    <div
      className="wrapped"
      onPointerDown={(e) => !(e.target as Element).closest('button') && setHeld(true)}
      onPointerUp={() => setHeld(false)}
      onPointerLeave={() => setHeld(false)}
      style={{ ['--wr-a' as string]: colors[0], ['--wr-b' as string]: colors[1] }}
    >
      <div className="wr-bars" aria-hidden="true">
        {slides.map((s, n) => (
          <span key={s.key} className="wr-bar">
            <i
              className={n < i ? 'is-done' : n === i ? (paused && !s.waits ? 'is-on is-paused' : s.waits ? 'is-wait' : 'is-on') : ''}
              style={n === i ? { animationDuration: `${s.ms ?? SLIDE_MS}ms` } : undefined}
              key={n === i ? `${s.key}-${i}` : s.key}
            />
          </span>
        ))}
      </div>
      <div className="wr-top">
        <button className="icon-btn" onClick={() => (sound.current?.stop(), setPeriod(null), setData(null))} aria-label="Pick another period">
          <RotateCcw size={18} />
        </button>
        <span className="wr-top-mid">{held && i !== last ? <Pause size={18} aria-hidden="true" /> : null}</span>
        <button className="icon-btn" onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Turn the music on' : 'Mute the music'}>
          {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
        <button className="icon-btn" onClick={() => nav(-1)} aria-label="Close Wrapped">
          <X size={20} />
        </button>
      </div>
      <div className="wr-stage" onClick={tap}>
        <AnimatePresence mode="wait">
          <motion.div
            key={slide.key}
            className="wr-slide"
            initial={{ opacity: 0, scale: 1.06 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.45 }}
          >
            <div className="wr-deco" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <FitBox className="wr-body">{slide.node}</FitBox>
          </motion.div>
        </AnimatePresence>
        {slide.song && previewOf(slide.song) && !muted && (
          <div className="wr-now" aria-hidden="true">
            <span className="wr-eq">
              <i />
              <i />
              <i />
            </span>
            {slide.song.title} · {leadArtist(slide.song.artist)}
          </div>
        )}
      </div>
      <AnimatePresence>{sharing && <WrappedShare w={data} label={label} onClose={() => setSharing(false)} />}</AnimatePresence>
    </div>
  )
}

/** Full screen above everything (the app's own layout would otherwise box it in). */
export function WrappedPage() {
  return createPortal(<WrappedView />, document.body)
}
