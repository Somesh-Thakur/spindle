// A shared playlist: friends add, move and leave notes on songs together.
import { AnimatePresence, motion, Reorder, useDragControls } from 'framer-motion'
import { Check, GripVertical, Loader2, LogOut, MessageSquare, Pencil, Play, Search, Shuffle, Trash2, UserPlus, Users, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Artwork } from '../components/Artwork'
import { Initials } from '../components/Avatar'
import { toast } from '../components/Toast'
import { TrackMenu } from '../components/TrackRow'
import { deleteCollab, getCollab, inviteToCollab, leaveCollab, moveInCollab, noteInCollab, positionAt, removeFromCollab, renameCollab, watchCollab, type Collab, type CollabItem } from '../lib/collab'
import { artUrl, fmtTime } from '../lib/format'
import { loadFriends, useFriends } from '../lib/friends'
import { useAccount } from '../lib/sync'
import type { Track } from '../lib/types'
import { useCurrent, usePlayer } from '../store/player'

const songs = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`

/** Four covers in a square, like a playlist cover. */
export function Mosaic({ arts, size = 240 }: { arts: string[]; size?: number }) {
  const a = arts.filter(Boolean)
  if (!a.length)
    return (
      <div className="cb-mosaic is-empty" style={{ width: size, height: size }}>
        <Users size={size / 4} />
      </div>
    )
  const four = a.length >= 4 ? a.slice(0, 4) : [a[0]]
  return (
    <div className={`cb-mosaic ${four.length === 4 ? 'is-four' : ''}`} style={{ width: size, height: size }}>
      {four.map((x, i) => (
        <img key={i} src={artUrl(x, four.length === 4 ? Math.ceil(size / 2) * 2 : size * 2)} alt="" />
      ))}
    </div>
  )
}

/**
 * Pick friends to bring into a playlist. Drawn on the page body: inside the
 * page, its animated container would trap it under the player and tab bar.
 */
export function FriendPicker({ open, exclude, title, onClose, onPick }: { open: boolean; exclude: string[]; title: string; onClose: () => void; onPick: (ids: string[]) => Promise<void> }) {
  const friends = useFriends((s) => s.friends)
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setPicked([])
    void loadFriends()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [open, onClose])
  const list = friends?.filter((f) => !exclude.includes(f.user_id)) ?? null
  const go = async () => {
    setBusy(true)
    try {
      await onPick(picked)
      onClose()
    } catch (e) {
      toast((e as Error).message)
    }
    setBusy(false)
  }
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="share-scrim cb-picker-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div
            className="share-sheet glass cb-picker"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, y: 40, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="share-head">
              <h2>{title}</h2>
              <button className="icon-btn" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            {!list ? (
              <div className="cb-picker-empty">
                <Loader2 className="spin" size={22} />
              </div>
            ) : !list.length ? (
              <div className="cb-picker-empty">
                <p>{friends?.length ? 'All your friends are already in.' : 'Add a friend first, then you can build playlists together.'}</p>
                <Link className="btn" to="/friends" onClick={onClose}>
                  <UserPlus size={15} /> Friends
                </Link>
              </div>
            ) : (
              <ul className="cb-picker-list">
                {list.map((f) => {
                  const on = picked.includes(f.user_id)
                  return (
                    <li key={f.user_id}>
                      <button className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => setPicked((p) => (on ? p.filter((x) => x !== f.user_id) : [...p, f.user_id]))}>
                        <Initials name={f.name} size={36} />
                        <span>{f.name}</span>
                        <span className="cb-check">{on && <Check size={14} />}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            {!!list?.length && (
              <button className="btn btn-primary cb-picker-go" disabled={busy || !picked.length} onClick={go}>
                {busy ? <Loader2 size={15} className="spin" /> : <UserPlus size={15} />}
                {picked.length ? `Add ${picked.length === 1 ? '1 friend' : `${picked.length} friends`}` : 'Pick friends'}
              </button>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

export function CollabPage() {
  const { id = '' } = useParams()
  const me = useAccount((s) => s.user?.id)
  const status = useAccount((s) => s.status)
  const [c, setC] = useState<Collab | null | undefined>(undefined)
  const [order, setOrder] = useState<CollabItem[]>([])
  const [editing, setEditing] = useState(false)
  const [picker, setPicker] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const dragging = useRef(false)
  const nav = useNavigate()

  const load = useCallback(async () => {
    try {
      const next = await getCollab(id)
      setC(next)
      if (!dragging.current) setOrder(next?.items ?? [])
    } catch {
      setC((v) => (v === undefined ? null : v))
    }
  }, [id])

  useEffect(() => {
    if (status !== 'in') return
    void load()
    const stop = watchCollab(id, () => void load())
    // A slow safety net, in case a live update is missed.
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 30_000)
    return () => {
      stop()
      clearInterval(t)
    }
  }, [id, status, load])

  if (c === undefined) return <div className="page"><div className="coll-head-skel skel" /></div>
  if (!c)
    return (
      <div className="page">
        <div className="note">
          This shared playlist isn’t here. It may have been deleted, or you were taken out of it. <Link to="/library">Your library</Link>
        </div>
      </div>
    )

  const tracks = order.map((i) => i.track)
  const names = Object.fromEntries(c.members.map((m) => [m.user_id, m.name]))
  const owner = c.owner === me
  const mins = Math.round(tracks.reduce((s, t) => s + (t.duration || 0), 0) / 60)
  const playAll = (shuffle: boolean) => {
    if (!tracks.length) return
    const st = usePlayer.getState()
    if (st.shuffle !== shuffle) st.toggleShuffle()
    st.playList(tracks, shuffle ? Math.floor(Math.random() * tracks.length) : 0, `collab:${c.id}`)
  }
  const rename = (v: string) => {
    setEditing(false)
    if (v.trim() && v.trim() !== c.name) {
      setC({ ...c, name: v.trim() })
      renameCollab(c.id, v).catch((e) => toast(e.message))
    }
  }
  const finishMove = (trackId: string) => {
    dragging.current = false
    const i = order.findIndex((x) => x.track.id === trackId)
    if (i < 0) return
    const pos = positionAt(order, i)
    if (pos === order[i].position) return
    setOrder((o) => o.map((x) => (x.track.id === trackId ? { ...x, position: pos } : x)))
    moveInCollab(c.id, trackId, pos).catch((e) => (toast(e.message), void load()))
  }

  return (
    <div className="page">
      <header className="pl-hero">
        <motion.div className="pl-hero-art" initial={{ opacity: 0, scale: 0.9, rotate: -4 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}>
          <Mosaic arts={tracks.slice(0, 4).map((t) => t.art)} />
        </motion.div>
        <div className="pl-hero-text">
          <div className="sleeve-kind">Shared playlist</div>
          {editing ? (
            <input
              autoFocus
              className="pl-name-input"
              defaultValue={c.name}
              maxLength={100}
              aria-label="Playlist name"
              onBlur={(e) => rename(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') rename(e.currentTarget.value)
                if (e.key === 'Escape') setEditing(false)
              }}
            />
          ) : (
            <h1 className="sleeve-title pl-name" onClick={() => setEditing(true)} title="Rename">
              {c.name}
              <Pencil size={20} className="pl-pencil" />
            </h1>
          )}
          <div className="cb-members">
            <span className="cb-faces">
              {c.members.slice(0, 6).map((m) => (
                <span key={m.user_id} title={m.user_id === c.owner ? `${m.name} (made it)` : m.name}>
                  <Initials name={m.name} size={30} />
                </span>
              ))}
            </span>
            <span className="sleeve-meta">
              {c.members.length === 1 ? 'Just you so far' : c.members.map((m) => (m.user_id === me ? 'you' : m.name.split(' ')[0])).join(', ')}
              {' · '}
              {tracks.length ? `${songs(tracks.length)}, ${mins} minutes` : 'No songs yet'}
            </span>
          </div>
          <div className="coll-actions">
            <button className="btn btn-primary" onClick={() => playAll(false)} disabled={!tracks.length}>
              <Play size={15} fill="currentColor" strokeWidth={0} /> Play
            </button>
            <button className="btn" onClick={() => playAll(true)} disabled={!tracks.length}>
              <Shuffle size={15} /> Shuffle
            </button>
            <button className="btn" onClick={() => setPicker(true)}>
              <UserPlus size={15} /> Add friends
            </button>
            <button
              className={`btn btn-ghost ${confirm ? 'is-danger' : ''}`}
              onBlur={() => setConfirm(false)}
              onClick={() => {
                if (!confirm) return setConfirm(true)
                ;(owner && c.members.length === 1 ? deleteCollab(c.id) : leaveCollab(c.id)).then(
                  () => (toast(owner && c.members.length === 1 ? `Deleted ${c.name}` : `You left ${c.name}`), nav('/library')),
                  (e) => toast(e.message),
                )
              }}
            >
              {owner && c.members.length === 1 ? <Trash2 size={15} /> : <LogOut size={15} />}
              {confirm ? 'Select again to confirm' : owner && c.members.length === 1 ? 'Delete' : 'Leave'}
            </button>
          </div>
        </div>
      </header>

      {tracks.length ? (
        <Reorder.Group
          axis="y"
          values={order}
          onReorder={(o) => {
            dragging.current = true
            setOrder(o)
          }}
          className="list list-lined pl-list"
        >
          {order.map((item, i) => (
            <CollabRow key={item.track.id} item={item} index={i} all={tracks} collabId={c.id} names={names} me={me} onDrop={finishMove} onChange={load} />
          ))}
        </Reorder.Group>
      ) : (
        <div className="pl-empty-note">
          <p>Add songs from the ••• menu next to any song: they show up here for everyone in the playlist.</p>
          <Link to="/search" className="btn btn-primary">
            <Search size={15} /> Find songs
          </Link>
        </div>
      )}

      <FriendPicker
        open={picker}
        title="Add friends to this playlist"
        exclude={c.members.map((m) => m.user_id)}
        onClose={() => setPicker(false)}
        onPick={async (ids) => {
          for (const f of ids) await inviteToCollab(c.id, f)
          toast(ids.length === 1 ? 'Friend added' : `${ids.length} friends added`)
          void load()
        }}
      />
    </div>
  )
}

function CollabRow({
  item,
  index,
  all,
  collabId,
  names,
  me,
  onDrop,
  onChange,
}: {
  item: CollabItem
  index: number
  all: Track[]
  collabId: string
  names: Record<string, string>
  me?: string
  onDrop: (trackId: string) => void
  onChange: () => void
}) {
  const controls = useDragControls()
  const active = useCurrent()?.id === item.track.id
  const [noting, setNoting] = useState(false)
  const t = item.track
  const by = item.added_by ? (item.added_by === me ? 'You' : (names[item.added_by] ?? 'Someone who left')) : 'Someone who left'
  const noteBy = item.note_by ? (item.note_by === me ? 'You' : (names[item.note_by] ?? 'Someone')) : ''

  const saveNote = (v: string) => {
    setNoting(false)
    if (v.trim() === (item.note ?? '')) return
    noteInCollab(collabId, t.id, v).then(onChange, (e) => toast(e.message))
  }

  return (
    <Reorder.Item
      value={item}
      dragListener={false}
      dragControls={controls}
      onDragEnd={() => onDrop(t.id)}
      className={`row pl-row cb-row ${active ? 'is-active' : ''}`}
      whileDrag={{ scale: 1.02, boxShadow: '0 20px 40px rgba(0,0,0,.5)' }}
    >
      <span className="pl-grip" onPointerDown={(e) => controls.start(e)} aria-label="Drag to reorder" role="button" tabIndex={-1}>
        <GripVertical size={16} />
      </span>
      <button className="row-lead" onClick={() => usePlayer.getState().playList(all, index, `collab:${collabId}`)} aria-label={`Play ${t.title}`}>
        <span className="row-art">
          <Artwork src={t.art} size={48} />
          <span className="row-art-cover">
            <Play size={14} fill="currentColor" strokeWidth={0} />
          </span>
        </span>
      </button>
      <div className="row-main">
        <div className="row-title">{t.title}</div>
        <div className="row-sub">{t.artist}</div>
        {noting ? (
          <input
            autoFocus
            className="cb-note-input"
            defaultValue={item.note ?? ''}
            maxLength={200}
            placeholder="Say why this one’s here…"
            aria-label={`Note on ${t.title}`}
            onBlur={(e) => saveNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveNote(e.currentTarget.value)
              if (e.key === 'Escape') setNoting(false)
            }}
          />
        ) : (
          item.note && (
            <button className="cb-note" onClick={() => setNoting(true)} title="Edit note">
              <MessageSquare size={12} /> <span>{item.note}</span> <small>{noteBy}</small>
            </button>
          )
        )}
      </div>
      <span className="cb-by" title={`Added by ${by}`}>
        <Initials name={by} size={22} />
        <span>{by}</span>
      </span>
      <span className="row-time">{fmtTime(t.duration)}</span>
      {!item.note && !noting && (
        <button className="icon-btn cb-note-btn" onClick={() => setNoting(true)} aria-label={`Add a note to ${t.title}`} title="Add a note">
          <MessageSquare size={15} />
        </button>
      )}
      <TrackMenu track={t} />
      <button className="icon-btn" onClick={() => removeFromCollab(collabId, t.id).then(onChange, (e) => toast(e.message))} aria-label={`Remove ${t.title}`}>
        <X size={16} />
      </button>
    </Reorder.Item>
  )
}
