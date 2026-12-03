// "Make a playlist": describe it in your own words and the AI writes it
// (lib/aiPlaylist.ts). The list fills in live as each song is found.
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, Check, Loader2, Play, RotateCcw, Sparkles, Square, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Artwork } from '../components/Artwork'
import { KineticTitle } from '../components/Kinetic'
import { PlaylistCover } from '../components/PlaylistCover'
import { toast } from '../components/Toast'
import { longEnough, makePlaylist, playSeconds, type Progress } from '../lib/aiPlaylist'
import { fmtTime } from '../lib/format'
import { useAccount } from '../lib/sync'
import { usePlayer } from '../store/player'

const IDEAS = [
  '4 hour road trip, 80s and 90s Bollywood, like Pehla Nasha and Tujhe Dekha To',
  'Late night drive, slow Hindi indie, Prateek Kuhad vibes',
  'Gym, hard Punjabi and hip hop, 1 hour',
  'Rainy evening chai, old Kishore Kumar and Lata songs',
  'Focus music for studying, no vocals, 2 hours',
  'Wedding sangeet dance floor, 50 songs',
]

const hm = (secs: number) => {
  const m = Math.round(secs / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}

export function MakePlaylistPage() {
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [run, setRun] = useState<Progress | null>(null)
  const [savedId, setSavedId] = useState<string>()
  const stop = useRef({ cancelled: false })
  const country = usePlayer((s) => s.country)
  const account = useAccount((s) => s.status)
  const signedIn = useAccount((s) => !!s.user)
  const nav = useNavigate()
  const boxRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const signal = stop.current
    signal.cancelled = false
    return () => {
      signal.cancelled = true
    }
  }, [])

  const make = async (e?: FormEvent) => {
    e?.preventDefault()
    const text = prompt.trim()
    if (text.length < 3 || busy) return
    stop.current = { cancelled: false }
    setBusy(true)
    setError('')
    setSavedId(undefined)
    setRun(null)
    try {
      await makePlaylist(text, country, setRun, stop.current)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
      setRun((r) => (r ? { ...r, pending: [], done: true } : r))
    }
  }

  const remove = (id: string) => setRun((r) => (r ? { ...r, tracks: r.tracks.filter((t) => t.id !== id) } : r))

  const save = () => {
    if (!run?.tracks.length) return
    const st = usePlayer.getState()
    if (savedId && st.playlists.some((p) => p.id === savedId)) {
      st.setPlaylistTracks(savedId, run.tracks)
      nav(`/playlist/${savedId}`)
      return
    }
    const id = st.createPlaylist(run.name, run.tracks)
    setSavedId(id)
    toast(`Saved ${run.name}`)
  }

  const play = (start = 0) => run?.tracks.length && usePlayer.getState().playList(run.tracks, start, run.name)

  if (account !== 'loading' && account !== 'off' && !signedIn)
    return (
      <div className="page make-page">
        <div className="sec-head">
          <KineticTitle as="h1">Make a playlist</KineticTitle>
        </div>
        <p className="make-note">Sign in to make playlists with AI.</p>
      </div>
    )

  return (
    <div className="page make-page">
      <div className="sec-head">
        <KineticTitle as="h1">Make a playlist</KineticTitle>
        <p className="sec-lede">Describe it in your own words: a mood, a trip, a decade, a language, how long. Spindle finds every song.</p>
      </div>

      <form className={`make-box glass ${busy ? 'is-busy' : ''}`} onSubmit={make}>
        <Sparkles size={20} className="make-box-icon" />
        <textarea
          ref={boxRef}
          value={prompt}
          onChange={(e) => (setPrompt(e.target.value), setError(''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void make()
            }
          }}
          placeholder="A 4 hour road trip with 80s and 90s Bollywood songs…"
          aria-label="Describe your playlist"
          maxLength={400}
          rows={2}
        />
        {busy ? (
          <button type="button" className="btn" onClick={() => (stop.current.cancelled = true)}>
            <Square size={14} /> Stop
          </button>
        ) : (
          <button className="btn btn-primary" disabled={prompt.trim().length < 3}>
            <Sparkles size={16} /> Make it
          </button>
        )}
      </form>

      {!run && !busy && (
        <div className="make-ideas">
          {IDEAS.map((idea, i) => (
            <button
              key={idea}
              className="make-idea rise"
              style={{ ['--i' as string]: i } as CSSProperties}
              onClick={() => {
                setPrompt(idea)
                boxRef.current?.focus()
              }}
            >
              {idea}
            </button>
          ))}
        </div>
      )}

      <AnimatePresence>
        {error && (
          <motion.p className="import-error" role="alert" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {error}
          </motion.p>
        )}
      </AnimatePresence>

      {busy && !run && (
        <div className="make-thinking">
          <Loader2 size={18} className="spin" /> Writing your playlist…
        </div>
      )}

      {run && <Result run={run} busy={busy} saved={!!savedId} onRemove={remove} onPlay={play} onSave={save} onAgain={() => (setRun(null), setSavedId(undefined), boxRef.current?.focus())} />}
    </div>
  )
}

function Result({
  run,
  busy,
  saved,
  onRemove,
  onPlay,
  onSave,
  onAgain,
}: {
  run: Progress
  busy: boolean
  saved: boolean
  onRemove: (id: string) => void
  onPlay: (start?: number) => void
  onSave: () => void
  onAgain: () => void
}) {
  const secs = playSeconds(run.tracks)
  const goal = run.minutes ? `${hm(secs)} of ${hm(run.minutes * 60)}` : `${run.tracks.length} of ${run.count ?? 30} songs`
  const share = run.minutes ? secs / (run.minutes * 60) : run.tracks.length / (run.count ?? 30)
  const listRef = useRef<HTMLOListElement>(null)

  // Follow the list as it grows, unless the listener has scrolled up.
  useEffect(() => {
    const el = listRef.current
    if (el && busy && el.scrollHeight - el.scrollTop - el.clientHeight < 140) el.scrollTop = el.scrollHeight
  }, [run.tracks.length, busy])

  return (
    <motion.section className="import-job make-result glass" layout initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}>
      <header className="ij-head">
        <div className="ij-cover">{run.tracks.length ? <PlaylistCover tracks={run.tracks} size={84} /> : <span className="skel make-cover-skel" />}</div>
        <div className="ij-text">
          <span className="ij-source">
            <Sparkles size={12} /> Made with AI
          </span>
          <h3 className="ij-name">{run.name}</h3>
          {run.description && <span className="make-desc">{run.description}</span>}
          <span className="ij-count">
            {busy
              ? `Finding songs: ${goal}${run.round > 1 ? ` · round ${run.round}` : ''}`
              : `${run.tracks.length} ${run.tracks.length === 1 ? 'song' : 'songs'} · ${hm(secs)}${run.missed ? ` · ${run.missed === 1 ? '1 suggestion' : `${run.missed} suggestions`} couldn’t be found and were left out` : ''}${!longEnough(run) && run.done ? ' · stopped early' : ''}`}
          </span>
        </div>
        <div className="make-actions">
          <button className="btn btn-primary" disabled={!run.tracks.length} onClick={() => onPlay(0)}>
            <Play size={15} fill="currentColor" /> Play
          </button>
          {!busy && (
            <>
              <button className="btn" disabled={!run.tracks.length} onClick={onSave}>
                {saved ? (
                  <>
                    <Check size={15} /> Saved, open <ArrowRight size={14} />
                  </>
                ) : (
                  'Save to library'
                )}
              </button>
              <button className="btn btn-icon" onClick={onAgain} aria-label="Make another" title="Make another">
                <RotateCcw size={15} />
              </button>
            </>
          )}
        </div>
      </header>
      <div className="ij-bar" aria-hidden="true">
        <i style={{ width: `${Math.min(1, busy ? share : 1) * 100}%` }} />
      </div>
      <ol className="ij-list make-list" ref={listRef}>
        {run.tracks.map((t, i) => (
          <li key={t.id} className="ij-row is-matched make-row">
            <button className="make-row-main" onClick={() => onPlay(i)} title={`Play ${t.title}`}>
              <span className="make-n">{i + 1}</span>
              <span className="ij-art">
                <Artwork src={t.art} size={40} />
              </span>
              <span className="ij-row-text">
                <b>{t.title}</b>
                <small>{t.artist}</small>
              </span>
              {t.duration > 0 && <span className="make-dur">{fmtTime(t.duration)}</span>}
            </button>
            {!busy && (
              <button className="make-remove" onClick={() => onRemove(t.id)} aria-label={`Remove ${t.title}`} title="Remove">
                <X size={14} />
              </button>
            )}
          </li>
        ))}
        {run.pending.slice(0, 6).map((s, i) => (
          <li key={`p${i}${s.title}`} className="ij-row is-waiting make-row">
            <span className="make-row-main">
              <span className="make-n" />
              <span className="ij-art">
                <span className="skel" />
              </span>
              <span className="ij-row-text">
                <b>{s.title}</b>
                <small>{s.artist}</small>
              </span>
              <Loader2 size={14} className="spin" />
            </span>
          </li>
        ))}
      </ol>
      <p className="make-fine">AI suggests the songs; Spindle checks each one is real before adding it.</p>
    </motion.section>
  )
}
