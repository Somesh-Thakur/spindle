// spindle.someshthakur.tech for anyone signed out. It works like Spindle itself:
// the record in the hero plays 30-second previews of today's top songs, the
// background takes each cover's colours and moves with the music, and the rest
// covers what Spindle does, becoming a tester, live status, who made it, and signing in.
import { AnimatePresence, motion, useInView } from 'framer-motion'
import { ArrowUpRight, Check, Loader2, Pause, Play, RefreshCw, SkipBack, SkipForward, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { topSongs } from '../api/itunes'
import { DEV } from '../pages/About'
import { audio, ensureAudioGraph, needsAudioGraph } from '../lib/audio'
import { extractPalette } from '../lib/color'
import { setMode } from '../lib/engine'
import { trackArt } from '../lib/format'
import { openInstallGuide, platform } from '../lib/install'
import { ScrollRoot } from '../lib/scroll'
import { at, SERVER } from '../lib/site'
import { supabase } from '../lib/supabase'
import { becomeTester, spindleStats, testerStatus, type SpindleStats, type TesterStatus } from '../lib/testers'
import type { Track } from '../lib/types'
import { usePlayer } from '../store/player'
import { AuraField } from './AuraField'
import { Logo } from './Brand'
import { KineticTitle, Marquee } from './Kinetic'
import { SignInPanel } from './SignIn'

const FEATURES = [
  { title: 'Full songs, found for you', text: 'Search any song and Spindle finds the full track to play, start to finish.', shot: 'phone-search' },
  { title: 'Lyrics that keep up', text: 'Synced lyrics that follow the song line by line, so you never lose your place.', shot: 'phone-lyrics' },
  { title: 'Stage: your own lyric video', text: 'Lyrics play out full screen like a hand-made lyric video: fast songs slam, slow ones drift. Pop it out to a second screen and let it run.', shot: 'phone-stage' },
  { title: 'Describe it, AI builds it', text: 'Type a mood, a trip or a decade, like a 4 hour road trip with 90s Bollywood, and Spindle makes the playlist, as long as you asked.', shot: 'phone-make' },
  { title: 'Karaoke, vocals off', text: 'Turn the singer down and the words up, then sing over the music. Hindi and Punjabi lyrics can switch to Latin letters.', shot: 'phone-karaoke' },
  { title: 'Made for you', text: 'Your Repeat, mixes of your favourite artists, Discover and Throwback, rebuilt every day from what you play.', shot: 'phone-home' },
  { title: 'Every screen, one library', text: 'Likes, playlists and history follow you between phone, PC and tablet, and your phone can be the remote for another screen.', shot: 'phone-player' },
]

type Health = 'checking' | 'ok' | 'slow' | 'down' | 'soon'
interface Check {
  name: string
  what: string
  state: Health
  ms?: number
}
const STATE_TEXT: Record<Health, string> = { checking: 'Checking', ok: 'Working', slow: 'Slow', down: 'Not responding', soon: 'Opening soon' }

/** How long a request takes (no-cors requests count as up if they come back at all). */
async function timed(run: () => PromiseLike<unknown>) {
  const t = performance.now()
  await Promise.race([Promise.resolve(run()), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 8000))])
  return Math.round(performance.now() - t)
}
const grade = (ms: number): Health => (ms > 2500 ? 'slow' : 'ok')

function useStatus(tester: TesterStatus | null | undefined) {
  const [checks, setChecks] = useState<Check[]>([])
  const [checkedAt, setAt] = useState(0)
  const run = useCallback(async () => {
    setChecks([
      { name: 'Website', what: 'This page and the app', state: 'ok' },
      { name: 'Accounts and sync', what: 'Signing in, your library, playlists and history', state: 'checking' },
      { name: 'Tester sign-ups', what: 'New tester IDs and their emails', state: 'checking' },
      { name: 'Playlist import and share links', what: 'Bringing in playlists, link previews', state: 'checking' },
      { name: 'Music', what: 'Songs play through YouTube', state: 'checking' },
    ])
    const set = (i: number, c: Partial<Check>) => setChecks((all) => all.map((x, k) => (k === i ? { ...x, ...c } : x)))
    await Promise.all([
      timed(() => (supabase ? supabase.rpc('spindle_stats').then(({ error }) => { if (error) throw error }) : Promise.reject())).then(
        (ms) => set(1, { state: grade(ms), ms }),
        () => set(1, { state: 'down' }),
      ),
      timed(() => fetch(`${SERVER}/brand/spindle-icon-16.png?ping=${Date.now()}`, { mode: 'no-cors', cache: 'no-store' })).then(
        (ms) => set(3, { state: grade(ms), ms }),
        () => set(3, { state: 'down' }),
      ),
      timed(() => fetch('https://www.youtube.com/favicon.ico', { mode: 'no-cors', cache: 'no-store' })).then(
        (ms) => set(4, { state: grade(ms), ms }),
        () => set(4, { state: 'down' }),
      ),
    ])
    setAt(Date.now())
  }, [])
  useEffect(() => {
    void run()
  }, [run])
  const signups: Health = tester === undefined ? 'checking' : tester === null ? 'down' : tester.open ? 'ok' : tester.full ? 'slow' : 'soon'
  return { checks: checks.map((c, k) => (k === 2 ? { ...c, state: signups } : c)), checkedAt, recheck: run }
}

/** Today's top songs as 30-second previews, through Spindle's own audio and visuals. */
function usePreviewDeck() {
  const [songs, setSongs] = useState<Track[]>([])
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(false)
  const wantPlay = useRef(false)

  useEffect(() => {
    topSongs(usePlayer.getState().country || 'IN', undefined, 20)
      .then((s) => setSongs(s.filter((t) => t.streamUrl)))
      .catch(() => setSongs([]))
  }, [])

  const song = songs[i]

  // The background takes the cover's colours.
  useEffect(() => {
    if (!song) return
    let alive = true
    extractPalette(trackArt(song, 100)).then(
      (p) => alive && usePlayer.setState({ palette: p }),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [song])

  const start = useCallback((t: Track) => {
    if (needsAudioGraph(false)) ensureAudioGraph()
    setMode('audio')
    if (audio.src !== t.streamUrl) audio.src = t.streamUrl
    audio.volume = 0.8
    wantPlay.current = true
    audio.play().then(
      () => setPlaying(true),
      () => setPlaying(false),
    )
  }, [])

  // Moving to another song while playing keeps playing.
  useEffect(() => {
    if (song && wantPlay.current) start(song)
  }, [song, start])

  useEffect(() => {
    const ended = () => setI((n) => (songs.length ? (n + 1) % songs.length : 0))
    const paused = () => setPlaying(false)
    audio.addEventListener('ended', ended)
    audio.addEventListener('pause', paused)
    return () => {
      audio.removeEventListener('ended', ended)
      audio.removeEventListener('pause', paused)
    }
  }, [songs.length])

  // Leaving the landing page (signed in): stop, so the app starts clean.
  useEffect(
    () => () => {
      audio.pause()
      audio.removeAttribute('src')
      setMode('none')
    },
    [],
  )

  return {
    song,
    playing,
    toggle: () => {
      if (!song) return
      if (playing) {
        wantPlay.current = false
        audio.pause()
      } else start(song)
    },
    next: () => songs.length && setI((n) => (n + 1) % songs.length),
    prev: () => songs.length && setI((n) => (n - 1 + songs.length) % songs.length),
    artists: [...new Set(songs.map((t) => t.artist.split(/,|&/)[0].trim()))].slice(0, 14),
  }
}

/** Scroll to a section. Not a #link: the app's pages live after the #, so one would change the page. */
const go = (id: string) => () => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
const fmt = (n: number) => n.toLocaleString('en-IN')

function CountUp({ to, ms = 1300 }: { to: number; ms?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const seen = useInView(ref, { once: true })
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!seen) return
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms)
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [seen, to, ms])
  return <span ref={ref}>{fmt(n)}</span>
}

export function TesterLanding() {
  const root = useRef<HTMLDivElement>(null)
  const [stats, setStats] = useState<SpindleStats | null>(null)
  const [tester, setTester] = useState<TesterStatus | null | undefined>(undefined)
  const deck = usePreviewDeck()
  // Arriving signed out from a scanned QR code (#/link/…): sign in first to approve it.
  const fromQr = /^#\/link\//.test(location.hash)
  const [signIn, setSignIn] = useState<false | 'id' | 'qr'>(fromQr || !!new URLSearchParams(location.search).get('error') ? 'id' : false)

  useEffect(() => {
    spindleStats().then(setStats, () => setStats(null))
    testerStatus().then(setTester, () => setTester(null))
  }, [])

  const { checks, checkedAt, recheck } = useStatus(tester)
  const down = checks.filter((c) => c.state === 'down').length
  const pending = checks.some((c) => c.state === 'checking')
  const cap = stats?.tester_cap ?? tester?.cap ?? 100
  const count = stats?.testers ?? tester?.testers ?? 0
  const left = Math.max(0, cap - count)

  return (
    <ScrollRoot.Provider value={root as RefObject<HTMLElement>}>
      <AuraField />
      <div className="tl" ref={root}>
        <div className="tl-grain" aria-hidden="true" />
        <header className="tl-nav">
          <button className="tl-brand" onClick={go('top')} aria-label="Spindle, back to the top">
            <Logo size={30} spinning={deck.playing} />
            <span>spindle</span>
          </button>
          <nav aria-label="On this page">
            <button onClick={go('what')}>What it does</button>
            <button onClick={go('testers')}>Become a tester</button>
            <button onClick={go('status')}>Status</button>
            <button onClick={go('about')}>About me</button>
          </nav>
          <button className="tl-signin-btn" onClick={() => setSignIn('id')}>
            Sign in
          </button>
        </header>

        <main id="top">
          <section className="tl-hero">
            <div className="tl-hero-copy">
              <h1 className="tl-h1" aria-label="Spindle plays your music like a record you own.">
                {'Spindle plays your music like a record you own.'.split(' ').map((w, k) => (
                  <motion.span
                    key={k}
                    aria-hidden="true"
                    initial={{ opacity: 0, y: 28, fontVariationSettings: "'wdth' 50, 'wght' 800" }}
                    animate={{ opacity: 1, y: 0, fontVariationSettings: "'wdth' 125, 'wght' 800" }}
                    transition={{ delay: 0.15 + k * 0.07, duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }}
                  >
                    {w}{' '}
                  </motion.span>
                ))}
              </h1>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.9, duration: 0.8 }}>
                <p className="tl-lede">
                  Full songs, synced lyrics and karaoke, mixes made from what you play, and one library on your phone, PC and tablet. It’s in testing, and you can
                  join today.
                </p>
                <div className="tl-ctas">
                  <button className="tl-cta" onClick={go('testers')}>
                    Become a tester
                  </button>
                  <button className="tl-cta tl-cta-quiet" onClick={() => setSignIn('id')}>
                    I have an ID
                  </button>
                </div>
                <p className="tl-pill" aria-live="polite">
                  <i aria-hidden="true" />
                  {stats ? `${fmt(count)} testing now, ${fmt(left)} spots left` : 'Spindle is in testing'}
                </p>
                {platform !== 'other' && (
                  <button className="tl-install" onClick={openInstallGuide}>
                    Put Spindle on your home screen
                  </button>
                )}
              </motion.div>
            </div>
            <Turntable deck={deck} />
          </section>
        </main>

        {deck.artists.length > 0 && (
          <div className="tl-marquee">
            <Marquee items={deck.artists} />
          </div>
        )}

        <main>
          <Showcase />

          <TesterForm status={tester} count={count} cap={cap} plays={stats?.plays_week ?? null} />

          <section className="tl-status" id="status" aria-labelledby="status-h">
            <KineticTitle className="tl-h2">Is Spindle working?</KineticTitle>
            <p className="tl-status-sum" id="status-h">
              {pending ? 'Checking now…' : down ? `${down === 1 ? 'One part isn’t' : `${down} parts aren’t`} responding. The rest works.` : 'Everything is working.'}
            </p>
            <ul className="tl-checks">
              {checks.map((c) => (
                <li key={c.name} className={`is-${c.state}`}>
                  <span className="tl-dot" aria-hidden="true" />
                  <span className="tl-check-name">
                    {c.name}
                    <small>{c.what}</small>
                  </span>
                  <span className="tl-check-state">
                    {STATE_TEXT[c.state]}
                    {c.ms != null && c.state !== 'down' && <small>{c.ms} ms</small>}
                  </span>
                </li>
              ))}
            </ul>
            <button className="tl-recheck" onClick={recheck} disabled={pending}>
              <RefreshCw size={14} className={pending ? 'spin' : ''} /> Check again
              {checkedAt > 0 && !pending && <span> (checked at {new Date(checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})</span>}
            </button>
          </section>

          <section className="tl-about" id="about" aria-labelledby="about-h">
            <div className="tl-about-photo">
              <img src={DEV.photo} alt="" width={200} height={200} loading="lazy" />
              <span className="about-photo-ring" aria-hidden="true" />
            </div>
            <div>
              <KineticTitle className="tl-h2">{`Made by ${DEV.name.split(' ')[0]}`}</KineticTitle>
              <p className="tl-about-role" id="about-h">
                {DEV.name}, {DEV.role}
              </p>
              <p>{DEV.bio}</p>
              <p>I built Spindle because I wanted a music player that felt like mine. Testers shape what comes next, so tell me what you love and what bugs you.</p>
              <ul className="tl-links">
                <li>
                  <a href="https://someshthakur.tech" target="_blank" rel="noreferrer">
                    someshthakur.tech <ArrowUpRight size={14} />
                  </a>
                </li>
                {DEV.links.map((l) => (
                  <li key={l.label}>
                    <a href={l.href} target="_blank" rel="noreferrer">
                      {l.label} <ArrowUpRight size={14} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </main>

        <footer className="tl-foot">
          <span>© {new Date().getFullYear()} Somesh Thakur</span>
          <a href={at('privacy.html')}>Privacy</a>
          <a href={at('terms.html')}>Terms</a>
        </footer>

        <AnimatePresence>
          {signIn && <SignInDialog key="d" onClose={() => setSignIn(false)} start={signIn} note={fromQr ? 'Sign in to approve the other screen.' : ''} />}
        </AnimatePresence>
      </div>
    </ScrollRoot.Provider>
  )
}

/** The hero: a turntable playing today's top songs. The cover is the record's label. */
function Turntable({ deck }: { deck: ReturnType<typeof usePreviewDeck> }) {
  const { song, playing } = deck
  const ring = song ? `Now on Spindle · ${song.title} · ${song.artist.split(/,|&/)[0].trim()} · ` : 'Spindle · today’s top songs · '
  return (
    <motion.div
      className={`tl-deck ${playing ? 'is-playing' : ''}`}
      initial={{ opacity: 0, scale: 0.9, rotate: -8 }}
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      transition={{ duration: 1.1, ease: [0.2, 0.8, 0.2, 1] }}
    >
      <button className="tl-record" onClick={deck.toggle} aria-label={playing ? 'Pause the preview' : song ? `Play a preview of ${song.title}` : 'Loading songs'}>
        <svg className="tl-record-svg" viewBox="0 0 400 400" aria-hidden="true">
          <defs>
            <path id="tl-ring" d="M200,200 m-140,0 a140,140 0 1,1 280,0 a140,140 0 1,1 -280,0" />
            <clipPath id="tl-label-clip">
              <circle cx="200" cy="200" r="118" />
            </clipPath>
          </defs>
          <circle cx="200" cy="200" r="198" className="tl-vinyl" />
          {[190, 182, 174, 166, 158].map((r) => (
            <circle key={r} cx="200" cy="200" r={r} className="tl-groove" />
          ))}
          <text className="tl-ring-text">
            {/* Whole repeats, stretched to fit the circle exactly (it's 880 units round). */}
            <textPath href="#tl-ring" textLength={872} lengthAdjust="spacing">
              {ring.repeat(Math.max(1, Math.round(84 / ring.length)))}
            </textPath>
          </text>
          <circle cx="200" cy="200" r="120" className="tl-label" />
          <AnimatePresence>
            {song && (
              <motion.image
                key={song.id}
                href={trackArt(song, 300)}
                x="82"
                y="82"
                width="236"
                height="236"
                clipPath="url(#tl-label-clip)"
                preserveAspectRatio="xMidYMid slice"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.6 }}
              />
            )}
          </AnimatePresence>
          <circle cx="200" cy="200" r="9" className="tl-hole" />
        </svg>
        <span className="tl-sheen" aria-hidden="true" />
        <span className="tl-play-hint" aria-hidden="true">
          {playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}
        </span>
      </button>
      <svg className="tl-arm" viewBox="0 0 120 300" aria-hidden="true">
        <circle cx="90" cy="30" r="22" className="tl-arm-base" />
        <circle cx="90" cy="30" r="8" className="tl-arm-pivot" />
        <path d="M90 30 L92 210 Q92 236 70 252" className="tl-arm-rod" />
        <rect x="52" y="244" width="30" height="40" rx="5" transform="rotate(28 67 264)" className="tl-arm-head" />
      </svg>
      <div className="tl-transport">
        <button onClick={deck.prev} aria-label="Previous song">
          <SkipBack size={18} fill="currentColor" />
        </button>
        <div className="tl-now">
          {song ? (
            <>
              <b>{song.title}</b>
              <span>{playing ? song.artist : 'Tap the record to hear a preview'}</span>
            </>
          ) : (
            <span>Loading today’s top songs…</span>
          )}
        </div>
        <button onClick={deck.next} aria-label="Next song">
          <SkipForward size={18} fill="currentColor" />
        </button>
      </div>
    </motion.div>
  )
}

/** What it does: a phone stays in view and changes screen as each feature scrolls past. */
function Showcase() {
  const [active, setActive] = useState(0)
  const items = useRef<(HTMLDivElement | null)[]>([])
  useEffect(() => {
    const scroller = document.querySelector('.tl')
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i))
      },
      { root: scroller, rootMargin: '-45% 0px -45% 0px' },
    )
    items.current.forEach((el) => el && io.observe(el))
    return () => io.disconnect()
  }, [])
  return (
    <section className="tl-what" id="what" aria-label="What it does">
      <div className="tl-phone-col" aria-hidden="true">
        <div className="tl-phone">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.img
              key={FEATURES[active].shot}
              src={at(`landing/${FEATURES[active].shot}.webp`)}
              alt=""
              initial={{ opacity: 0, y: 30, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -30, scale: 0.97 }}
              transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
            />
          </AnimatePresence>
        </div>
        <ol className="tl-dots">
          {FEATURES.map((f, k) => (
            <li key={f.title} className={k === active ? 'is-on' : ''} />
          ))}
        </ol>
      </div>
      <div className="tl-what-copy">
        <KineticTitle className="tl-h2">What it does</KineticTitle>
        {FEATURES.map((f, k) => (
          <div
            key={f.title}
            ref={(el) => {
              items.current[k] = el
            }}
            data-i={k}
            className={`tl-feature ${k === active ? 'is-on' : ''}`}
          >
            <h3>{f.title}</h3>
            <p>{f.text}</p>
            <img className="tl-feature-shot" src={at(`landing/${f.shot}.webp`)} alt="" loading="lazy" width={480} height={1039} />
          </div>
        ))}
      </div>
    </section>
  )
}

function TesterForm({ status, count, cap, plays }: { status: TesterStatus | null | undefined; count: number; cap: number; plays: number | null }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [trap, setTrap] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState('')
  // Only the button waits for sign-ups to open; the fields always take typing.
  const closed = status != null && !status.open
  const pct = Math.min(1, count / cap)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (closed) return
    setBusy(true)
    setError('')
    try {
      setDone(await becomeTester(name, email, trap))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t sign you up. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="tl-testers" id="testers" aria-labelledby="testers-h">
      <div className="tl-testers-copy">
        <KineticTitle className="tl-h2">Become a tester</KineticTitle>
        <p id="testers-h">Tell me your name and email. Your tester ID and password arrive in your inbox from spindle@someshthakur.tech within a minute.</p>
        <div className="tl-numbers">
          <div className="tl-gauge" role="img" aria-label={`${count} of ${cap} tester spots taken`}>
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="52" className="tl-gauge-track" />
              <motion.circle
                cx="60"
                cy="60"
                r="52"
                className="tl-gauge-fill"
                initial={{ pathLength: 0 }}
                whileInView={{ pathLength: Math.max(0.005, pct) }}
                viewport={{ once: true }}
                transition={{ duration: 1.4, ease: [0.2, 0.8, 0.2, 1] }}
              />
            </svg>
            <span>
              <b>
                <CountUp to={count} />
              </b>
              of {cap}
            </span>
          </div>
          <div className="tl-number-copy">
            <p>
              <b>{fmt(Math.max(0, cap - count))}</b> tester spots open
            </p>
            {plays != null && (
              <p>
                <b>
                  <CountUp to={plays} />
                </b>{' '}
                songs played on Spindle this week
              </p>
            )}
          </div>
        </div>
        <ul className="tl-terms">
          <li>Sign in with your ID on any phone, PC or tablet, or scan a QR code with your phone.</li>
          <li>Your ID stays yours while you use it. After 14 days without opening Spindle it’s removed, and you’ll get an email when that happens.</li>
          <li>Spindle is free while it’s in testing.</li>
        </ul>
      </div>

      <AnimatePresence mode="wait">
        {done ? (
          <motion.div key="done" className="tl-form tl-form-done" role="status" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}>
            <span className="tl-done-disc">
              <Check size={30} strokeWidth={3} />
            </span>
            <h3>Look out for an email</h3>
            <p>{done}</p>
            <p className="tl-small">It comes from spindle@someshthakur.tech. If it isn’t there in a few minutes, check your spam folder.</p>
          </motion.div>
        ) : (
          <motion.form key="form" className="tl-form" onSubmit={submit} exit={{ opacity: 0, scale: 0.96 }}>
            <label className="acct-field">
              <span>Your name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} autoComplete="name" />
            </label>
            <label className="acct-field">
              <span>Email</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={120} autoComplete="email" inputMode="email" />
            </label>
            {/* Hidden from people; bots fill it in and get turned away quietly. */}
            <label className="tl-trap" aria-hidden="true">
              Website
              <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
            </label>
            <button className="tl-cta tl-submit" disabled={busy || closed}>
              {busy && <Loader2 className="spin" size={16} />}
              {closed ? (status?.full ? 'All spots are taken' : 'Sign-ups open soon') : 'Send my tester ID'}
            </button>
            {error && <p className="import-error">{error}</p>}
            <p className="tl-small">Your email is only used to send your ID and to tell you if it’s removed. It’s never shown to anyone.</p>
          </motion.form>
        )}
      </AnimatePresence>
    </section>
  )
}

function SignInDialog({ onClose, start, note }: { onClose: () => void; start: 'id' | 'qr'; note: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', esc)
    ref.current?.querySelector<HTMLElement>('input, button')?.focus()
    return () => removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <motion.div className="tl-dialog-wrap" onPointerDown={(e) => e.target === e.currentTarget && onClose()} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div
        className="tl-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="signin-h"
        ref={ref}
        initial={{ y: 30, scale: 0.96 }}
        animate={{ y: 0, scale: 1 }}
        exit={{ y: 20, scale: 0.97 }}
        transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
      >
        <button className="tl-dialog-x" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
        <Logo size={40} spinning />
        <h2 id="signin-h">Sign in to Spindle</h2>
        {note && <p className="tl-small">{note}</p>}
        <SignInPanel start={start} />
      </motion.div>
    </motion.div>
  )
}
