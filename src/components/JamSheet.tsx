// The Jam panel: the link and QR code to share, who's listening, and leaving.
// The page a Jam link opens (#/jam/<code>) is here too: it joins straight away
// and plays with one tap.
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Copy, Crown, Loader2, LogOut, Play, Radio, Share2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { trackArt } from '../lib/format'
import { jamUrl, joinJam, leaveJam, listen, setGuestControl, useJam } from '../lib/jam'
import { supabase } from '../lib/supabase'
import { useAccount } from '../lib/sync'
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
  const { role, code, people, following, song, control } = useJam()
  const signedIn = useAccount((s) => s.status === 'in')
  const [copied, setCopied] = useState(false)

  if (!supabase || !signedIn) return <p className="jam-note">Sign in to listen together.</p>
  // Starting (the Jam button starts one straight away).
  if (!role || !code)
    return (
      <div className="jam-start">
        <Loader2 size={26} className="spin" />
      </div>
    )

  const url = jamUrl(code)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast('Couldn’t copy. Select the link and copy it.')
    }
  }

  return (
    <>
      {role === 'guest' && !following && song && <ListenButton />}
      {role === 'host' && (
        <div className="jam-share">
          <div className="jam-qr">
            <SpindleQr value={url} size={160} label="Jam code: scan it with a phone camera to join" />
          </div>
          <p className="jam-note">Friends scan this, or open the link, to listen with you.</p>
          <div className="fr-invite-actions">
            <button className="btn btn-primary" onClick={copy}>
              {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy link'}
            </button>
            {typeof navigator.share === 'function' && (
              <button className="btn" onClick={() => navigator.share({ title: 'Join my Jam on Spindle', url }).catch(() => {})}>
                <Share2 size={15} /> Send
              </button>
            )}
          </div>
        </div>
      )}

      {role === 'host' && (
        <label className="jam-switch">
          <span>
            <strong>Let everyone control the music</strong>
            <small>{control ? 'Anyone can play, pause, skip and move the timeline.' : 'Only you can. Others can still add songs.'}</small>
          </span>
          <input type="checkbox" role="switch" checked={control} onChange={(e) => setGuestControl(e.target.checked)} />
        </label>
      )}

      <ul className="jam-people">
        {people.map((p) => (
          <li key={p.user_id} className={p.online ? 'is-on' : ''}>
            <Initials name={p.name} size={30} />
            <span className="jam-name">{p.name}</span>
            {p.host && (
              <em>
                <Crown size={13} /> Host
              </em>
            )}
          </li>
        ))}
      </ul>

      <button className="btn jam-leave" onClick={() => void leaveJam()}>
        <LogOut size={15} /> {role === 'host' ? 'End Jam' : 'Leave'}
      </button>
    </>
  )
}

/** The guest's one tap: the host's song, and play. */
function ListenButton() {
  const song = useJam((s) => s.song)
  return (
    <button className="jam-listen" onClick={listen}>
      {song && <img src={trackArt(song, 120)} alt="" />}
      <span>
        <strong>Tap to listen</strong>
        {song && (
          <small>
            {song.title} · {song.artist}
          </small>
        )}
      </span>
      <Play size={22} fill="currentColor" />
    </button>
  )
}

/** Opened from a Jam link: joins straight away, then one tap plays. */
export function JamInvitePage() {
  const { code = '' } = useParams()
  const nav = useNavigate()
  const status = useAccount((s) => s.status)
  const { id, role, following, song } = useJam()
  const [error, setError] = useState<string | null>(null)
  const tried = useRef('')

  useEffect(() => {
    if (status !== 'in' || tried.current === code) return
    tried.current = code
    joinJam(code).catch((e) => setError((e as Error).message))
  }, [code, status])

  // Listening (or it's your own Jam): carry on in the app.
  useEffect(() => {
    if (id && (role === 'host' || following)) nav('/', { replace: true })
  }, [id, role, following, nav])

  return (
    <div className="page fr-invite-page">
      <div className="fr-card fr-invite-open jam-invite">
        {error ? (
          <>
            <h1>Can’t join</h1>
            <p>{error}</p>
            <Link className="btn" to="/">
              Go home
            </Link>
          </>
        ) : role === 'guest' && song ? (
          <>
            <span className="jam-badge">
              <Radio size={28} />
            </span>
            <h1>You’re in the Jam</h1>
            <ListenButton />
          </>
        ) : (
          <>
            <Loader2 size={26} className="spin" />
            <p>Joining the Jam…</p>
          </>
        )}
      </div>
    </div>
  )
}
