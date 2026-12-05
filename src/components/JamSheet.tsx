// The Jam panel: start one, share its link or QR code, see who's listening,
// and leave or end it. The page a Jam link opens (#/jam/<code>) is here too.
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Copy, Crown, Link2, Loader2, LogOut, QrCode, Radio, Share2, Users, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { jamUrl, joinJam, leaveJam, startJam, useJam } from '../lib/jam'
import { supabase } from '../lib/supabase'
import { useAccount } from '../lib/sync'
import { useAsync } from '../lib/useAsync'
import { usePlayer } from '../store/player'
import { Initials } from './Avatar'
import { SpindleQr } from './SpindleQr'
import { toast } from './Toast'

export function JamSheet() {
  const open = useJam((s) => s.open)
  const close = () => useJam.setState({ open: false })
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="share-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={close}>
          <motion.div
            className="share-sheet glass jam-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Jam"
            initial={{ opacity: 0, y: 40, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="share-head">
              <h2>Jam</h2>
              <button className="icon-btn" onClick={close} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <JamBody />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function JamBody() {
  const { role, code, people, following, busy } = useJam()
  const signedIn = useAccount((s) => s.status === 'in')
  const hasSong = usePlayer((s) => !!s.current())
  const [qr, setQr] = useState(false)
  const [copied, setCopied] = useState(false)

  if (!supabase || !signedIn) return <p className="jam-note">Sign in to listen together.</p>

  if (!role)
    return (
      <div className="jam-start">
        <span className="jam-badge">
          <Radio size={26} />
        </span>
        <strong>Listen together</strong>
        <p>Start a Jam and send the link. Everyone who joins hears what you play, in step, on their own phone or computer. They can add songs and skip too.</p>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void startJam().catch((e) => toast((e as Error).message))}
        >
          {busy ? <Loader2 size={15} className="spin" /> : <Radio size={15} />} Start a Jam
        </button>
        {!hasSong && <p className="jam-note">Play something first, or start now and pick songs once it’s going.</p>}
      </div>
    )

  const url = code ? jamUrl(code) : ''
  const host = people.find((p) => p.host)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      toast('Jam link copied')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast('Couldn’t copy. Select the link and copy it.')
    }
  }

  return (
    <>
      {role === 'guest' && (
        <p className="jam-note">
          {following
            ? `You’re in ${host?.name ?? 'the host'}’s Jam. Songs you add or skip go to everyone.`
            : 'Paused just for you. Press play to catch up with everyone.'}
        </p>
      )}
      {url && (
        <>
          <div className="share-link">
            <Link2 size={16} />
            <input readOnly value={url} aria-label="Jam link" onFocus={(e) => e.target.select()} />
            <button className="btn btn-primary" onClick={copy}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="fr-invite-actions">
            {typeof navigator.share === 'function' && (
              <button className="btn" onClick={() => navigator.share({ title: 'Join my Jam on Spindle', text: 'Listen with me on Spindle.', url }).catch(() => {})}>
                <Share2 size={15} /> Send
              </button>
            )}
            <button className="btn btn-ghost" onClick={() => setQr((v) => !v)} aria-expanded={qr}>
              <QrCode size={15} /> {qr ? 'Hide QR code' : 'QR code'}
            </button>
          </div>
          {qr && (
            <div className="fr-qr">
              <SpindleQr value={url} size={180} />
              <p className="jam-note">Scan with a phone camera to join.</p>
            </div>
          )}
        </>
      )}

      <h3 className="jam-sub">
        <Users size={15} /> {people.length || 1} in this Jam
      </h3>
      <ul className="jam-people">
        {people.map((p) => (
          <li key={p.user_id} className={p.online ? 'is-on' : ''}>
            <Initials name={p.name} size={34} />
            <span className="jam-name">{p.name}</span>
            {p.host && (
              <em>
                <Crown size={13} /> Host
              </em>
            )}
            {!p.online && <small>away</small>}
          </li>
        ))}
      </ul>

      <button className="btn jam-leave" onClick={() => void leaveJam()}>
        <LogOut size={15} /> {role === 'host' ? 'End Jam for everyone' : 'Leave Jam'}
      </button>
    </>
  )
}

/** Opened from a Jam link. Joining is a tap, which also lets phones start the sound. */
export function JamInvitePage() {
  const { code = '' } = useParams()
  const nav = useNavigate()
  const status = useAccount((s) => s.status)
  const { data, loading, error } = useAsync(
    async () => {
      if (!supabase || status !== 'in') return null
      const { data, error } = await supabase.rpc('jam_peek', { p_code: code })
      if (error) throw error
      return data as { name: string; count: number; status: 'ok' | 'ended' | 'self' | 'member' | 'blocked' | 'full' | 'missing' }
    },
    [code, status],
  )
  const busy = useJam((s) => s.busy)

  const join = async () => {
    try {
      await joinJam(code)
      useJam.setState({ open: true })
      nav('/', { replace: true })
    } catch (e) {
      toast((e as Error).message)
    }
  }

  const note: Record<string, string> = {
    ended: 'This Jam has ended.',
    self: 'This is your own Jam. Send the link to friends.',
    blocked: 'You can’t join this Jam.',
    full: 'This Jam is full (20 people).',
    missing: 'This Jam link isn’t right. Ask for a new one.',
  }

  return (
    <div className="page fr-invite-page">
      <div className="fr-card fr-invite-open">
        {loading || status === 'loading' ? (
          <Loader2 size={26} className="spin" />
        ) : error || !data ? (
          <p>Couldn’t open this Jam. Check your connection and try again.</p>
        ) : data.status === 'ok' || data.status === 'member' ? (
          <>
            <span className="jam-badge">
              <Radio size={30} />
            </span>
            <h1>{data.name}’s Jam</h1>
            <p>
              {data.count} listening. Join and you’ll hear what they play, in step. You can add songs and skip too.
            </p>
            <div className="fr-invite-actions">
              <button className="btn btn-primary" onClick={join} disabled={busy}>
                {busy ? <Loader2 size={15} className="spin" /> : <Radio size={15} />} Join the Jam
              </button>
              <Link className="btn btn-ghost" to="/">
                Not now
              </Link>
            </div>
          </>
        ) : (
          <>
            <h1>{data.status === 'missing' ? 'Jam not found' : `${data.name}’s Jam`}</h1>
            <p>{note[data.status]}</p>
            <Link className="btn" to="/">
              Go home
            </Link>
          </>
        )}
      </div>
    </div>
  )
}
