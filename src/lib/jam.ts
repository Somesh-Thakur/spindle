// Jam: listen together. One listener hosts; anyone signed in with the Jam link
// joins (supabase/schema.sql → Jams). Everyone plays the song in their own
// player, and guests' players follow the host's: song, play/pause and position.
// Guests can add songs and skip; those go to the host, whose player decides.
//
// Members talk on a private realtime channel "jam:<id>" that only they can use.
// The host sends the queue when it changes and where the song is every few
// seconds; a guest works out from that what to do (src/lib/jamSync.ts).
import type { RealtimeChannel } from '@supabase/supabase-js'
import { create } from 'zustand'
import { toast } from '../components/Toast'
import { usePlayer } from '../store/player'
import { slimTrack } from './collab'
import { currentTime, getMode, seekTo, totalTime } from './engine'
import { jamGate } from './jamGate'
import { hostNow, plan, type HostState } from './jamSync'
import { SHARE_ORIGIN } from './site'
import { supabase } from './supabase'
import { useAccount } from './sync'
import type { Track } from './types'

export interface JamPerson {
  user_id: string
  name: string
  host: boolean
  online: boolean
}

interface JamState {
  id: string | null
  code: string | null
  /** The host's account id. */
  host: string | null
  role: 'host' | 'guest' | null
  people: JamPerson[]
  /** A guest follows the host once they tap to listen; pausing stops until they play again. */
  following: boolean
  /** What the host is playing (for a guest's "Tap to listen"). */
  song: Track | null
  /** Guests may play, pause, skip and move the timeline (the host's switch; adding songs is always allowed). */
  control: boolean
  /** The Jam sheet is open. */
  open: boolean
  busy: boolean
}

export const useJam = create<JamState>(() => ({ id: null, code: null, host: null, role: null, people: [], following: true, song: null, control: true, open: false, busy: false }))

/** Open the Jam panel, starting a Jam first if you're not in one: one tap. */
export function openJam() {
  useJam.setState({ open: true })
  const { role, busy } = useJam.getState()
  if (!role && !busy && supabase && useAccount.getState().status === 'in') void startJam().catch((e) => toast((e as Error).message))
}

/** The host's switch: let guests play, pause, skip and move the timeline. */
export function setGuestControl(on: boolean) {
  if (useJam.getState().role !== 'host') return
  useJam.setState({ control: on })
  sendState()
}

/** A guest's tap: start playing, in step with the host. (A tap, so phones allow the sound.) */
export function listen() {
  if (useJam.getState().role !== 'guest') return
  useJam.setState({ following: true })
  quietly(() => usePlayer.getState().setPlaying(true))
  follow()
  seekWhenReady()
}

/** The test site shares its own address, so a Jam made there opens there. */
const ORIGIN = import.meta.env.VITE_VERCEL_ENV === 'preview' ? location.origin : SHARE_ORIGIN
export const jamUrl = (code: string) => `${ORIGIN}/#/jam/${code}`

type Msg =
  | { type: 'state'; q: Track[]; playing: boolean; t: number; control: boolean }
  | { type: 'play'; playing: boolean }
  | { type: 'tick'; id: string | null; playing: boolean; t: number; jump?: boolean }
  | { type: 'seek'; t: number }
  | { type: 'hello' }
  | { type: 'add'; tracks: Track[] }
  | { type: 'skip'; dir: 1 | -1 }
  | { type: 'goto'; id: string }
  | { type: 'end' }

type Envelope = Msg & { from: string }

const me = () => useAccount.getState().user?.id ?? ''

async function rpc<T>(fn: string, args?: object): Promise<T> {
  if (!supabase) throw new Error('Spindle’s server isn’t set up here.')
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message || 'Something went wrong. Try again.')
  return data as T
}

// ---------- The channel ----------

let channel: RealtimeChannel | null = null
let ready = false

function send(msg: Msg) {
  if (!channel || !ready) return
  void channel.send({ type: 'broadcast', event: 'msg', payload: { ...msg, from: me() } satisfies Envelope })
}

function connect(id: string) {
  if (!supabase) return
  disconnect()
  const sb = supabase
  const ch = sb.channel(`jam:${id}`, { config: { private: true, broadcast: { self: false }, presence: { key: me() } } })
  channel = ch
  ch.on('broadcast', { event: 'msg' }, ({ payload }) => onMessage(payload as Envelope))
    .on('presence', { event: 'sync' }, onPresence)
    .subscribe(async (status) => {
      if (channel !== ch) return
      if (status === 'SUBSCRIBED') {
        ready = true
        await ch.track({ at: Date.now() })
        if (useJam.getState().role === 'host') sendState()
        else send({ type: 'hello' })
        void loadPeople()
      } else if (status === 'CHANNEL_ERROR') {
        // Turned away: most likely the Jam has ended.
        void rpc<{ id: string } | null>('jam_current').then((j) => {
          if (!j || j.id !== id) finish('This Jam has ended.')
        }, () => {})
      }
    })
  void sb.realtime.setAuth()
}

function disconnect() {
  if (channel) void supabase?.removeChannel(channel)
  channel = null
  ready = false
}

async function loadPeople() {
  const { id } = useJam.getState()
  if (!id) return
  try {
    const rows = await rpc<Omit<JamPerson, 'online'>[]>('jam_people', { p_id: id })
    const online = onlineNow()
    useJam.setState({ people: rows.map((p) => ({ ...p, online: online.has(p.user_id) })) })
  } catch {
    /* keep what's shown */
  }
}

function onlineNow() {
  return new Set(channel ? Object.keys(channel.presenceState()) : [])
}

function onPresence() {
  const online = onlineNow()
  const { people } = useJam.getState()
  // Someone new: fetch names (from the server, never from what a device claims).
  if ([...online].some((u) => !people.some((p) => p.user_id === u))) void loadPeople()
  else useJam.setState({ people: people.map((p) => ({ ...p, online: online.has(p.user_id) })) })
}

const nameOf = (uid: string) => useJam.getState().people.find((p) => p.user_id === uid)?.name ?? 'Someone'

function onMessage(m: Envelope) {
  const { role, host } = useJam.getState()
  if (m.type === 'end') {
    if (m.from === host && role === 'guest') finish(`${nameOf(host)} ended the Jam.`)
    return
  }
  if (role === 'host') {
    const p = usePlayer.getState()
    // With guest control off, guests can only add songs.
    if (!useJam.getState().control && (m.type === 'skip' || m.type === 'seek' || m.type === 'goto' || m.type === 'play')) return
    switch (m.type) {
      case 'play':
        p.setPlaying(!!m.playing)
        break
      case 'hello':
        sendState()
        void loadPeople()
        break
      case 'add': {
        const have = new Set(p.order.slice(p.pos).map((i) => p.queue[i]?.id))
        const fresh = (m.tracks ?? []).filter((t) => t?.id && !have.has(t.id)).slice(0, 20)
        for (const t of fresh) usePlayer.getState().addToQueue(t)
        if (fresh.length) toast(`${nameOf(m.from)} added ${fresh.length === 1 ? fresh[0].title : `${fresh.length} songs`}`)
        break
      }
      case 'skip':
        if (m.dir === 1) p.next()
        else p.prev()
        break
      case 'seek':
        // A guest moved the timeline: the host jumps, and so does everyone.
        if (typeof m.t === 'number' && m.t >= 0) {
          seekTo(m.t)
          usePlayer.setState({ currentTime: m.t })
          sendJump(m.t)
        }
        break
      case 'goto': {
        const at = p.order.findIndex((i, k) => k > p.pos && p.queue[i]?.id === m.id)
        if (at > 0) p.jumpTo(at)
        break
      }
    }
    return
  }
  // A guest listens to the host only.
  if (role !== 'guest' || m.from !== host) return
  heardAt = Date.now()
  if (m.type === 'state') {
    shared = (m.q ?? []).slice(0, 60)
    last = { trackId: shared[0]?.id ?? null, playing: m.playing, t: m.t, receivedAt: Date.now() }
    useJam.setState({ song: shared[0] ?? null, control: m.control !== false })
    follow()
  } else if (m.type === 'tick') {
    if (m.id !== last.trackId) return send({ type: 'hello' }) // missed a change: ask again
    last = { ...last, playing: m.playing, t: m.t, receivedAt: Date.now() }
    // Someone moved the timeline: jump now, not at the next catch-up.
    if (m.jump) lastSeekAt = 0
    follow()
  }
}

// ---------- Host ----------

function sendState() {
  const s = usePlayer.getState()
  const q = s.order
    .slice(s.pos, s.pos + 40)
    .map((i) => s.queue[i])
    .filter(Boolean)
    .map(slimTrack)
    .filter((t) => JSON.stringify(t).length <= 2400)
  send({ type: 'state', q, playing: s.isPlaying && q.length > 0, t: position(), control: useJam.getState().control })
}

function sendJump(t: number) {
  const s = usePlayer.getState()
  send({ type: 'tick', id: s.current()?.id ?? null, playing: s.isPlaying, t, jump: true })
}

function position() {
  return getMode() !== 'none' ? currentTime() : usePlayer.getState().currentTime
}

// ---------- Guest ----------

/** The Jam's queue as the host last sent it (now playing first). */
let shared: Track[] = []
let last: HostState = { trackId: null, playing: false, t: 0, receivedAt: 0 }
let lastSeekAt = 0
/** Set while this code moves the player, so it isn't mistaken for the listener. */
let applying = false
/** The guest's own queue from before joining, put back when they leave. */
let before: { queue: Track[]; order: number[]; pos: number } | null = null
let stuckTimer: ReturnType<typeof setTimeout> | undefined
/** When the host was last heard from (a guest). */
let heardAt = 0
/** This guest's player has started at least once in this Jam: song changes play on their own after that. */
let startedOnce = false

/**
 * Check the Jam is still going. A guest who missed the "ended" message (phone
 * locked, app in the background) would otherwise send every song they pick to
 * a Jam that's gone, and hear nothing.
 */
async function checkStillOn() {
  const { id } = useJam.getState()
  if (!id) return
  try {
    const j = await rpc<{ id: string } | null>('jam_current')
    if (useJam.getState().id === id && (!j || j.id !== id)) finish('The Jam has ended.')
  } catch {
    /* offline: try again later */
  }
}

function quietly(fn: () => void) {
  applying = true
  try {
    fn()
  } finally {
    applying = false
  }
}

function follow() {
  const j = useJam.getState()
  if (j.role !== 'guest') return
  const s = usePlayer.getState()
  const cur = s.current()
  const busy = s.resolving || s.buffering || getMode() === 'none' || !(totalTime(0) > 0)
  const todo = plan(last, { trackId: cur?.id ?? null, playing: s.isPlaying, t: position(), busy, lastSeekAt }, Date.now())

  if (todo.load) {
    // Not listening yet (or paused): the host's song waits, ready for one tap.
    const play = j.following && last.playing
    quietly(() => usePlayer.setState({ queue: shared, order: shared.map((_, i) => i), pos: 0, isPlaying: play, currentTime: 0, queueSource: 'Jam' }))
    if (play) {
      seekWhenReady()
      watchStart()
    }
    return
  }
  if (!j.following) return
  // Same song: take the host's queue, keeping this device's copy of the current
  // song (a new copy would make the player load it again).
  if (cur && shared[0]?.id === cur.id && !sameQueue(s, shared)) {
    const q = [cur, ...shared.slice(1)]
    quietly(() => usePlayer.setState({ queue: q, order: q.map((_, i) => i), pos: 0 }))
  }
  if (todo.playing !== undefined) {
    quietly(() => usePlayer.getState().setPlaying(todo.playing!))
    if (todo.playing) watchStart()
  }
  if (todo.seek !== undefined) {
    lastSeekAt = Date.now()
    seekTo(Math.min(todo.seek, totalTime(0) - 1))
  }
}

function sameQueue(s: ReturnType<typeof usePlayer.getState>, q: Track[]) {
  const mine = s.order.slice(s.pos).map((i) => s.queue[i]?.id)
  return mine.length === q.length && mine.every((id, i) => id === q[i].id)
}

/** Once the song that just started is actually playing, jump to where the host is now. */
function seekWhenReady() {
  let tries = 0
  const timer = setInterval(() => {
    const s = usePlayer.getState()
    if (++tries > 60 || useJam.getState().role !== 'guest' || s.current()?.id !== last.trackId) return clearInterval(timer)
    if (s.resolving || s.buffering || getMode() === 'none' || !(totalTime(0) > 0)) return
    clearInterval(timer)
    lastSeekAt = Date.now()
    const at = hostNow(last, Date.now())
    if (at > 2 && Math.abs(currentTime() - at) > 2) seekTo(Math.min(at, totalTime(0) - 1))
  }, 300)
}

/**
 * A phone may refuse to start sound that no tap started (iPhone does). If the
 * song hasn't started soon, stop and ask for a tap rather than sit loading.
 */
function watchStart() {
  clearTimeout(stuckTimer)
  stuckTimer = setTimeout(() => {
    const s = usePlayer.getState()
    const j = useJam.getState()
    if (j.role !== 'guest' || !j.following || !s.isPlaying) return
    const started = getMode() !== 'none' && (getMode() !== 'yt' || s.videoStarted) && currentTime() > 0.3
    if (started) return void (startedOnce = true)
    // Started before: this is only a slow load, not a phone refusing to play.
    if (startedOnce) return
    quietly(() => usePlayer.getState().setPlaying(false))
    useJam.setState({ following: false })
  }, 7000)
}

// ---------- Starting, joining, leaving ----------

function begin(id: string, code: string | null, host: string) {
  const role = host === me() ? 'host' : 'guest'
  if (role === 'guest' && !before) {
    const s = usePlayer.getState()
    before = { queue: s.queue, order: s.order, pos: s.pos }
  }
  shared = []
  last = { trackId: null, playing: false, t: 0, receivedAt: 0 }
  heardAt = Date.now()
  startedOnce = false
  jamGate.guest = role === 'guest'
  // A guest starts waiting for their tap to listen.
  useJam.setState({ id, code, host, role, people: [], following: role === 'host', song: null, control: true })
  connect(id)
}

/** Start a Jam with what's playing. */
export async function startJam() {
  useJam.setState({ busy: true })
  try {
    const j = await rpc<{ id: string; code: string }>('jam_start')
    begin(j.id, j.code, me())
    return j.code
  } finally {
    useJam.setState({ busy: false })
  }
}

/** Join a Jam from its link. Call from a tap, so phones let the sound start. */
export async function joinJam(code: string) {
  useJam.setState({ busy: true })
  try {
    const j = await rpc<{ id: string; host: string }>('jam_join', { p_code: code })
    begin(j.id, code, j.host)
    // Quiet until they tap to listen.
    quietly(() => usePlayer.getState().setPlaying(false))
  } finally {
    useJam.setState({ busy: false })
  }
}

/** Leave (a guest) or end (the host) the Jam. */
export async function leaveJam() {
  const { id, role } = useJam.getState()
  if (!id) return
  if (role === 'host') send({ type: 'end' })
  finish(null)
  try {
    await rpc('jam_leave', { p_id: id })
  } catch {
    /* it ends on its own after 12 hours */
  }
}

/** Tidy up after leaving, being removed or the Jam ending. */
function finish(message: string | null) {
  const wasGuest = useJam.getState().role === 'guest'
  clearTimeout(stuckTimer)
  disconnect()
  jamGate.guest = false
  useJam.setState({ id: null, code: null, host: null, role: null, people: [], following: true, song: null, open: false })
  if (wasGuest) {
    // Back to the listener's own music, paused.
    const b = before
    quietly(() => usePlayer.setState(b && b.queue.length ? { ...b, isPlaying: false } : { isPlaying: false }))
  }
  before = null
  if (message) toast(message)
}

// ---------- Jam links opened before signing in ----------

const PENDING = 'spindle:jam-invite'

export function takePendingJam() {
  try {
    const code = localStorage.getItem(PENDING)
    localStorage.removeItem(PENDING)
    return code
  } catch {
    return null
  }
}

function rememberJam() {
  const m = location.hash.match(/^#\/jam\/([a-z0-9]{6,32})/i)
  if (m && useAccount.getState().status !== 'in')
    try {
      localStorage.setItem(PENDING, m[1])
    } catch {
      /* private mode */
    }
}

// ---------- Start ----------

if (supabase) {
  rememberJam()
  addEventListener('hashchange', rememberJam)

  // Signed in: pick up a Jam that's still going (after a reload, say). Signed out: leave it.
  let was = ''
  useAccount.subscribe((a) => {
    const uid = a.status === 'in' ? (a.user?.id ?? '') : ''
    if (uid === was) return
    was = uid
    if (!uid) return useJam.getState().id && finish(null)
    void rpc<{ id: string; code: string; host: string } | null>('jam_current').then(
      (j) => j && !useJam.getState().id && begin(j.id, j.code, j.host),
      () => {},
    )
  })

  // The host: send changes to the queue or play/pause straight away.
  let timer: ReturnType<typeof setTimeout> | undefined
  usePlayer.subscribe((s, prev) => {
    const j = useJam.getState()
    if (j.role === 'host') {
      if (s.queue === prev.queue && s.order === prev.order && s.pos === prev.pos && s.isPlaying === prev.isPlaying && s.replayNonce === prev.replayNonce) return
      clearTimeout(timer)
      timer = setTimeout(sendState, 150)
      return
    }
    // A guest pressing play or pause.
    if (j.role === 'guest' && !applying && s.isPlaying !== prev.isPlaying) {
      if (!j.following) {
        // Not listening yet (or paused alone): play joins in, in step.
        if (s.isPlaying) {
          useJam.setState({ following: true })
          follow()
        }
      } else if (j.control) {
        // Play and pause are for everyone.
        last = { ...last, playing: s.isPlaying, t: position(), receivedAt: Date.now() }
        send({ type: 'play', playing: s.isPlaying })
      } else if (!s.isPlaying) {
        // Guest control is off: pausing is just for this device.
        useJam.setState({ following: false })
      }
    }
  })

  // The host: where the song is, every few seconds. Guests: check they're still in step.
  setInterval(() => {
    const j = useJam.getState()
    if (j.role === 'host') {
      const s = usePlayer.getState()
      send({ type: 'tick', id: s.current()?.id ?? null, playing: s.isPlaying, t: position() })
    } else if (j.role === 'guest') {
      if (last.receivedAt) follow()
      // Nothing from the host for a while: is the Jam still going?
      if (Date.now() - heardAt > 20_000) {
        heardAt = Date.now()
        void checkStillOn()
      }
    }
  }, 3000)

  // Back in the app: the Jam may have ended meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && useJam.getState().role === 'guest') void checkStillOn()
  })

  const allowed = () => {
    if (useJam.getState().control) return true
    toast('The host has turned off guest control. You can still add songs.')
    return false
  }
  jamGate.skip = (dir) => allowed() && send({ type: 'skip', dir })
  jamGate.goto = (id) => allowed() && send({ type: 'goto', id })
  jamGate.seeked = (t) => {
    const { role } = useJam.getState()
    if (role === 'host') sendJump(t)
    else if (role === 'guest' && allowed()) {
      // Ask the host to jump; meanwhile don't pull this device back.
      lastSeekAt = Date.now()
      last = { ...last, t, receivedAt: Date.now() }
      send({ type: 'seek', t })
    }
  }
  jamGate.add = (tracks) => {
    void checkStillOn()
    send({ type: 'add', tracks: tracks.map(slimTrack) })
    toast(tracks.length === 1 ? `Added ${tracks[0].title} to the Jam` : 'Added to the Jam')
  }
}
