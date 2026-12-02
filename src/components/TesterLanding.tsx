// someshthakur.tech/spindle for anyone signed out: what Spindle is, live numbers,
// becoming a tester, whether everything is working, who made it, and signing in.
import { ArrowUpRight, Check, Loader2, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { DEV } from '../pages/About'
import { at, SERVER } from '../lib/site'
import { openInstallGuide, platform } from '../lib/install'
import { supabase } from '../lib/supabase'
import { becomeTester, spindleStats, testerStatus, type SpindleStats, type TesterStatus } from '../lib/testers'
import { Logo } from './Brand'
import { SignInPanel } from './SignIn'

const FEATURES = [
  { title: 'Full songs, found for you', text: 'Search any song and Spindle finds the full track to play, start to finish.' },
  { title: 'Lyrics that keep up', text: 'Synced lyrics line by line, and a karaoke mode that turns the vocals off so you can sing over the music.' },
  { title: 'Hindi and Punjabi in Latin letters', text: 'Devanagari and Gurmukhi lyrics can switch to Latin letters, so you can sing along without reading the script.' },
  { title: 'Made for you', text: 'Your Repeat, mixes of your favourite artists, Discover and Throwback, rebuilt every day from what you play.' },
  { title: 'Every screen, one library', text: 'Likes, playlists and history follow you between phone, PC and tablet. Use your phone as a remote for another screen.' },
  { title: 'Wrapped, any day', text: 'Your top songs, artists and minutes as a story you can open whenever you like, not once a year.' },
]

type Health = 'checking' | 'ok' | 'slow' | 'down' | 'soon'
interface Check {
  name: string
  what: string
  state: Health
  ms?: number
}

/** How long a request takes (no-cors requests count as up if they come back at all). */
async function timed(run: () => PromiseLike<unknown>) {
  const t = performance.now()
  await Promise.race([Promise.resolve(run()), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 8000))])
  return Math.round(performance.now() - t)
}
const grade = (ms: number): Health => (ms > 2500 ? 'slow' : 'ok')

const STATE_TEXT: Record<Health, string> = { checking: 'Checking', ok: 'Working', slow: 'Slow', down: 'Not responding', soon: 'Opening soon' }

function useStatus(tester: TesterStatus | null | undefined) {
  const [checks, setChecks] = useState<Check[]>([])
  const [at_, setAt] = useState(0)

  const run = useCallback(async () => {
    const base: Check[] = [
      { name: 'Website', what: 'This page and the app', state: 'ok' },
      { name: 'Accounts and sync', what: 'Signing in, your library, playlists and history', state: 'checking' },
      { name: 'Tester sign-ups', what: 'New tester IDs and their emails', state: 'checking' },
      { name: 'Playlist import and share links', what: 'Bringing in playlists, link previews', state: 'checking' },
      { name: 'Music', what: 'Songs play through YouTube', state: 'checking' },
    ]
    setChecks(base)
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

  // Sign-ups follow the tester status call.
  const signups: Health = tester === undefined ? 'checking' : tester === null ? 'down' : tester.open ? 'ok' : tester.full ? 'slow' : 'soon'
  return { checks: checks.map((c, k) => (k === 2 ? { ...c, state: signups } : c)), checkedAt: at_, recheck: run }
}

const fmt = (n: number) => n.toLocaleString('en-IN')

/** Scroll to a section. Not a #link: the app's pages live after the #, so one would change the page. */
const go = (id: string) => () => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })

export function TesterLanding({ loading }: { loading?: boolean }) {
  const [stats, setStats] = useState<SpindleStats | null>(null)
  const [tester, setTester] = useState<TesterStatus | null | undefined>(undefined)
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
    <div className="tl">
      <header className="tl-nav">
        <button className="tl-brand" onClick={go('top')} aria-label="Spindle, back to the top">
          <Logo size={30} />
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
            <h1>Spindle plays your music like a record you own.</h1>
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
            {platform !== 'other' && (
              <button className="tl-install" onClick={openInstallGuide}>
                Put Spindle on your home screen
              </button>
            )}
          </div>
          <Record count={stats ? count : null} cap={cap} />
        </section>

        <p className="tl-live" aria-live="polite">
          {stats ? (
            <>
              <b>{fmt(count)}</b> {count === 1 ? 'person is' : 'people are'} testing Spindle right now. This week, listeners played <b>{fmt(stats.plays_week)}</b> songs.{' '}
              {left > 0 ? (
                <>
                  <b>{fmt(left)}</b> tester spots are open.
                </>
              ) : (
                'Every tester spot is taken for now.'
              )}
            </>
          ) : (
            <>&nbsp;</>
          )}
        </p>

        <section className="tl-what" id="what" aria-labelledby="what-h">
          <div className="tl-shots" aria-hidden="true">
            <img className="tl-shot-desk" src={at('landing/desktop-player.webp')} alt="" width={1440} height={900} loading="lazy" />
            <img className="tl-shot-phone tl-shot-a" src={at('landing/phone-player.webp')} alt="" width={480} height={1039} loading="lazy" />
            <img className="tl-shot-phone tl-shot-b" src={at('landing/phone-karaoke.webp')} alt="" width={480} height={1039} loading="lazy" />
          </div>
          <div className="tl-what-copy">
            <h2 id="what-h">What it does</h2>
            <dl className="tl-features">
              {FEATURES.map((f) => (
                <div key={f.title}>
                  <dt>{f.title}</dt>
                  <dd>{f.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <TesterForm status={tester} count={count} cap={cap} />

        <section className="tl-status" id="status" aria-labelledby="status-h">
          <div className="tl-status-head">
            <h2 id="status-h">Is Spindle working?</h2>
            <p className="tl-status-sum">
              {pending ? 'Checking now…' : down ? `${down === 1 ? 'One part isn’t' : `${down} parts aren’t`} responding. The rest works.` : 'Everything is working.'}
            </p>
          </div>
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
          <img className="tl-about-photo" src={DEV.photo} alt="" width={200} height={200} loading="lazy" />
          <div>
            <h2 id="about-h">Made by {DEV.name.split(' ')[0]}</h2>
            <p className="tl-about-role">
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

      {signIn && (
        <SignInDialog onClose={() => setSignIn(false)} start={signIn} loading={loading} note={fromQr ? 'Sign in to approve the other screen.' : ''} />
      )}
    </div>
  )
}

/** The hero record: its outer ring reads the live tester count. */
function Record({ count, cap }: { count: number | null; cap: number }) {
  const ring = count == null ? 'Spindle · a music player in testing · ' : `Tester pressing · ${count} of ${cap} · Spindle · `
  return (
    <div className="tl-deck" aria-hidden="true">
      <div className="tl-record">
        <svg className="tl-record-svg" viewBox="0 0 400 400">
          <defs>
            <path id="tl-ring" d="M200,200 m-118,0 a118,118 0 1,1 236,0 a118,118 0 1,1 -236,0" />
          </defs>
          <circle cx="200" cy="200" r="198" className="tl-vinyl" />
          {[188, 176, 164, 152, 140].map((r) => (
            <circle key={r} cx="200" cy="200" r={r} className="tl-groove" />
          ))}
          <circle cx="200" cy="200" r="104" className="tl-label" />
          <text className="tl-ring-text">
            <textPath href="#tl-ring">{ring.repeat(2)}</textPath>
          </text>
          <circle cx="200" cy="200" r="6" className="tl-hole" />
        </svg>
        <div className="tl-label-face">
          <Logo size={46} />
          <b>{count == null ? 'spindle' : count}</b>
          <span>{count == null ? '' : count === 1 ? 'tester' : 'testers'}</span>
        </div>
        <span className="tl-sheen" />
      </div>
      <svg className="tl-arm" viewBox="0 0 120 300">
        <circle cx="90" cy="30" r="22" className="tl-arm-base" />
        <circle cx="90" cy="30" r="8" className="tl-arm-pivot" />
        <path d="M90 30 L92 210 Q92 236 70 252" className="tl-arm-rod" />
        <rect x="52" y="244" width="30" height="40" rx="5" transform="rotate(28 67 264)" className="tl-arm-head" />
      </svg>
    </div>
  )
}

function TesterForm({ status, count, cap }: { status: TesterStatus | null | undefined; count: number; cap: number }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [trap, setTrap] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState('')
  const closed = status != null && !status.open

  const submit = async (e: FormEvent) => {
    e.preventDefault()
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
        <h2 id="testers-h">Become a tester</h2>
        <p>Tell me your name and email. Your tester ID and password arrive in your inbox from spindle@someshthakur.tech within a minute.</p>
        <ul className="tl-terms">
          <li>Sign in with your ID on any phone, PC or tablet, or scan a QR code with your phone.</li>
          <li>Your ID stays yours while you use it. After 14 days without opening Spindle it’s removed, and you’ll get an email when that happens.</li>
          <li>Spindle is free while it’s in testing.</li>
        </ul>
        <div className="tl-spots" role="img" aria-label={`${count} of ${cap} tester spots taken`}>
          <span style={{ width: `${Math.min(100, (count / cap) * 100)}%` }} />
        </div>
        <p className="tl-spots-text">
          {count} of {cap} spots taken
        </p>
      </div>

      {done ? (
        <div className="tl-form tl-form-done" role="status">
          <Check size={28} />
          <h3>Look out for an email</h3>
          <p>{done}</p>
          <p className="tl-small">It comes from spindle@someshthakur.tech. If it isn’t there in a few minutes, check your spam folder.</p>
        </div>
      ) : (
        <form className="tl-form" onSubmit={submit}>
          <label className="acct-field">
            <span>Your name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} autoComplete="name" disabled={closed} />
          </label>
          <label className="acct-field">
            <span>Email</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={120} autoComplete="email" disabled={closed} />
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
        </form>
      )}
    </section>
  )
}

function SignInDialog({ onClose, start, note, loading }: { onClose: () => void; start: 'id' | 'qr'; note: string; loading?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', esc)
    ref.current?.querySelector<HTMLElement>('input, button')?.focus()
    return () => removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <div className="tl-dialog-wrap" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tl-dialog" role="dialog" aria-modal="true" aria-labelledby="signin-h" ref={ref}>
        <button className="tl-dialog-x" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
        <h2 id="signin-h">Sign in to Spindle</h2>
        {note && <p className="tl-small">{note}</p>}
        {loading ? <Loader2 className="spin" size={24} /> : <SignInPanel start={start} />}
      </div>
    </div>
  )
}
