// Friends: invite by link or QR, see what friends are playing (if they share it),
// remove or block. The invite page (#/friend/<code>) is here too.
import { AnimatePresence, motion } from 'framer-motion'
import { Ban, Check, Copy, Link2, Loader2, MoreHorizontal, Play, QrCode, Radio, Share2, UserMinus, UserPlus, Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Initials } from '../components/Avatar'
import { SpindleQr } from '../components/SpindleQr'
import { toast } from '../components/Toast'
import { artUrl } from '../lib/format'
import { acceptInvite, block, inviteUrl, loadFriends, makeInvite, peekInvite, setSharing, unblock, unfriend, useFriends, type Friend } from '../lib/friends'
import { updateName, useAccount } from '../lib/sync'
import { openJam, useJam } from '../lib/jam'
import { useAsync } from '../lib/useAsync'
import { usePlayer } from '../store/player'

/** "Listening now" holds for a while after the last update (songs change every few minutes). */
const LIVE_MS = 12 * 60_000

function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

export function FriendsPage() {
  const status = useAccount((s) => s.status)
  const user = useAccount((s) => s.user)
  const { friends, blocked, sharing, error } = useFriends()

  // Fresh on open, then every 20 seconds while the page is on screen.
  useEffect(() => {
    if (status !== 'in') return
    void loadFriends()
    const t = setInterval(() => document.visibilityState === 'visible' && void loadFriends(), 20_000)
    return () => clearInterval(t)
  }, [status])

  if (status !== 'in')
    return (
      <div className="page">
        <h1 className="page-title">Friends</h1>
        <div className="note">{status === 'off' ? 'Friends needs Spindle’s server, which isn’t set up here.' : 'Sign in to add friends.'}</div>
      </div>
    )

  const hasName = !!(user?.user_metadata?.name as string | undefined)?.trim()

  return (
    <div className="page friends-page">
      <h1 className="page-title">Friends</h1>
      <p className="page-lede">See what your friends are playing and add their songs to your queue. Only friends you add can see you.</p>

      {!hasName && <NameCard />}
      <JamCard />
      <InviteCard />

      {sharing === false && (
        <div className="fr-card fr-share">
          <div>
            <strong>Show friends what you’re playing</strong>
            <p>Off for now. Friends only see it if you turn it on, and you can turn it off any time in Settings.</p>
          </div>
          <button className="btn" onClick={() => setSharing(true).catch((e) => toast(e.message))}>
            Turn on
          </button>
        </div>
      )}

      <h2 className="section-title">{friends?.length ? `Your friends · ${friends.length}` : 'Your friends'}</h2>
      {error && !friends && <div className="note">{error}</div>}
      {!friends && !error && <div className="fr-skel skel" />}
      {friends && !friends.length && (
        <div className="fr-empty">
          <Users size={22} />
          <p>No friends yet. Send someone your invite link, or let them scan the QR code.</p>
        </div>
      )}
      <ul className="fr-list">
        <AnimatePresence initial={false}>
          {friends?.map((f) => (
            <FriendRow key={f.user_id} f={f} />
          ))}
        </AnimatePresence>
      </ul>

      {blocked.length > 0 && (
        <details className="fr-blocked">
          <summary>Blocked · {blocked.length}</summary>
          <ul>
            {blocked.map((b) => (
              <li key={b.user_id}>
                <span>{b.name}</span>
                <button className="btn btn-ghost" onClick={() => unblock(b.user_id).then(() => toast(`Unblocked ${b.name}`), (e) => toast(e.message))}>
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

/** Listen together: start or open a Jam. */
function JamCard() {
  const role = useJam((s) => s.role)
  const n = useJam((s) => s.people.filter((p) => p.online).length)
  return (
    <div className="fr-card fr-share">
      <span className="fr-invite-icon">
        <Radio size={20} />
      </span>
      <div>
        <strong>{role ? `You’re in a Jam · ${n || 1} listening` : 'Listen together'}</strong>
        <p>{role ? 'Open it to share the link or see who’s here.' : 'Start a Jam and send the link. Everyone hears the same song at the same time, and can add songs too.'}</p>
      </div>
      <button className="btn btn-primary" onClick={openJam}>
        {role ? 'Open Jam' : 'Start a Jam'}
      </button>
    </div>
  )
}

function NameCard() {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!name.trim()) return
    setBusy(true)
    try {
      await updateName(name.trim().slice(0, 60))
      toast('Saved')
    } catch {
      toast('Couldn’t save your name. Try again.')
    }
    setBusy(false)
  }
  return (
    <form className="fr-card fr-name" onSubmit={(e) => (e.preventDefault(), void save())}>
      <div>
        <strong>Add your name</strong>
        <p>So friends know it’s you.</p>
      </div>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" maxLength={60} aria-label="Your name" />
      <button className="btn" disabled={busy || !name.trim()}>
        Save
      </button>
    </form>
  )
}

function InviteCard() {
  const [code, setCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [qr, setQr] = useState(false)
  const [copied, setCopied] = useState(false)
  const url = code ? inviteUrl(code) : ''

  const get = async () => {
    if (code) return code
    setBusy(true)
    try {
      const c = await makeInvite()
      setCode(c)
      return c
    } catch (e) {
      toast((e as Error).message)
      return null
    } finally {
      setBusy(false)
    }
  }
  const copy = async () => {
    const c = await get()
    if (!c) return
    try {
      await navigator.clipboard.writeText(inviteUrl(c))
      setCopied(true)
      toast('Invite link copied')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast('Couldn’t copy. Select the link and copy it.')
    }
  }
  const share = async () => {
    const c = await get()
    if (!c) return
    try {
      await navigator.share({ title: 'Be my friend on Spindle', text: 'Add me on Spindle so we can see what each other is playing.', url: inviteUrl(c) })
    } catch {
      /* closed */
    }
  }

  return (
    <div className="fr-card fr-invite">
      <div className="fr-invite-head">
        <span className="fr-invite-icon">
          <UserPlus size={20} />
        </span>
        <div>
          <strong>Invite a friend</strong>
          <p>Each link works once and runs out after 3 days. They need a Spindle account.</p>
        </div>
      </div>
      {code && (
        <div className="share-link">
          <Link2 size={16} />
          <input readOnly value={url} aria-label="Invite link" onFocus={(e) => e.target.select()} />
        </div>
      )}
      <div className="fr-invite-actions">
        <button className="btn btn-primary" onClick={copy} disabled={busy}>
          {busy ? <Loader2 size={15} className="spin" /> : copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
        {typeof navigator.share === 'function' && (
          <button className="btn" onClick={share} disabled={busy}>
            <Share2 size={15} /> Send
          </button>
        )}
        <button className="btn btn-ghost" onClick={() => void get().then((c) => c && setQr((v) => !v))} disabled={busy} aria-expanded={qr}>
          <QrCode size={15} /> {qr ? 'Hide QR code' : 'QR code'}
        </button>
      </div>
      <AnimatePresence>
        {qr && code && (
          <motion.div className="fr-qr" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <SpindleQr value={url} size={200} />
            <p>Ask your friend to scan this with their phone camera.</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function FriendRow({ f }: { f: Friend }) {
  const [menu, setMenu] = useState(false)
  const ref = useRef<HTMLLIElement>(null)
  const live = f.playing && f.at && Date.now() - Date.parse(f.at) < LIVE_MS
  const t = f.track

  useEffect(() => {
    if (!menu) return
    const off = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setMenu(false)
    addEventListener('pointerdown', off)
    return () => removeEventListener('pointerdown', off)
  }, [menu])

  const play = () => t && usePlayer.getState().playTrack(t)
  const remove = () => {
    setMenu(false)
    if (confirm(`Remove ${f.name} from your friends?`)) unfriend(f.user_id).then(() => toast(`Removed ${f.name}`), (e) => toast(e.message))
  }
  const doBlock = () => {
    setMenu(false)
    if (confirm(`Block ${f.name}? They’ll stop being your friend and can’t add you again. They won’t be told.`))
      block(f.user_id).then(() => toast(`Blocked ${f.name}`), (e) => toast(e.message))
  }

  return (
    <motion.li ref={ref} className={`fr-row ${live ? 'is-live' : ''}`} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}>
      <div className="fr-avatar">
        <Initials name={f.name} size={44} />
        {live && <span className="fr-dot" aria-label="Listening now" />}
      </div>
      <div className="fr-text">
        <strong>{f.name}</strong>
        {t ? (
          <button className="fr-song" onClick={play} title={`Play ${t.title}`}>
            {t.art && <img src={artUrl(t.art, 80)} alt="" />}
            <span>
              <span className="fr-song-title">{t.title}</span>
              <span className="fr-song-sub">
                {t.artist} · {live ? 'listening now' : f.at ? ago(f.at) : ''}
              </span>
            </span>
            <Play size={14} className="fr-song-play" fill="currentColor" />
          </button>
        ) : (
          <span className="fr-quiet">{f.at ? 'Nothing playing' : 'Doesn’t share what they play'}</span>
        )}
      </div>
      <button className="icon-btn" onClick={() => setMenu((v) => !v)} aria-label={`More for ${f.name}`} aria-expanded={menu}>
        <MoreHorizontal size={18} />
      </button>
      {menu && (
        <div className="fr-menu glass" role="menu">
          <button role="menuitem" onClick={remove}>
            <UserMinus size={15} /> Remove friend
          </button>
          <button role="menuitem" className="is-danger" onClick={doBlock}>
            <Ban size={15} /> Block
          </button>
        </div>
      )}
    </motion.li>
  )
}

/** #/friend/<code>: someone's invite. */
export function FriendInvitePage() {
  const { code = '' } = useParams()
  const nav = useNavigate()
  const status = useAccount((s) => s.status)
  const { data, loading, error } = useAsync(() => (status === 'in' ? peekInvite(code) : Promise.resolve(null)), [code, status])
  const [busy, setBusy] = useState(false)

  const accept = async () => {
    setBusy(true)
    try {
      await acceptInvite(code)
      toast(`You and ${data?.name ?? 'your friend'} are friends now`)
      nav('/friends', { replace: true })
    } catch (e) {
      toast((e as Error).message)
      setBusy(false)
    }
  }

  const note: Record<string, string> = {
    self: 'This is your own invite. Send it to a friend.',
    friends: `You and ${data?.name} are already friends.`,
    used: 'This invite has already been used. Ask for a new one.',
    expired: 'This invite has run out. Ask for a new one.',
    blocked: 'You can’t add this person.',
    missing: 'This invite link isn’t right. Ask for a new one.',
  }

  return (
    <div className="page fr-invite-page">
      <div className="fr-card fr-invite-open">
        {loading || status === 'loading' ? (
          <Loader2 size={26} className="spin" />
        ) : error || !data ? (
          <p>Couldn’t open this invite. Check your connection and try again.</p>
        ) : (
          <>
            <Initials name={data.name ?? '?'} size={72} />
            <h1>{data.status === 'ok' ? `${data.name} wants to be friends` : data.name}</h1>
            {data.status === 'ok' ? (
              <>
                <p>You’ll see each other on your Friends page, and what each other is playing if you both turn it on.</p>
                <div className="fr-invite-actions">
                  <button className="btn btn-primary" onClick={accept} disabled={busy}>
                    {busy ? <Loader2 size={15} className="spin" /> : <UserPlus size={15} />} Add friend
                  </button>
                  <Link className="btn btn-ghost" to="/">
                    Not now
                  </Link>
                </div>
              </>
            ) : (
              <>
                <p>{note[data.status]}</p>
                <Link className="btn" to="/friends">
                  Go to Friends
                </Link>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
