// Spindle Connect: play on another of your devices (the tablet speaker, the PC)
// and use this one as the remote, like Spotify Connect.
//
// Every signed-in Spindle joins a private realtime channel for its account
// (supabase/schema.sql allows only your own). Presence lists the devices; messages
// carry the player. The remote keeps its own copy of the queue and sends it on every
// change; the playing device does the same back (songs ending, autoplay), so both
// stay in step. The playing device also reports its position every second.
import type { RealtimeChannel } from '@supabase/supabase-js'
import { audio } from './audio'
import { useConnect, type Device, type DeviceKind } from './connectState'
import { currentTime, getMode, seekTo, setMode, totalTime } from './engine'
import { isDesktop } from './desktop'
import { supabase } from './supabase'
import { useAccount } from './sync'
import { yt } from './yt'
import { usePlayer } from '../store/player'

type Player = ReturnType<typeof usePlayer.getState>

/** What travels between the two devices. Everything else stays per device. */
const SYNCED = ['queue', 'order', 'pos', 'isPlaying', 'shuffle', 'repeat', 'volume', 'queueSource', 'queueSession', 'addedIds', 'replayNonce', 'autoplay'] as const
type Synced = Pick<Player, (typeof SYNCED)[number]>

/** Long queues are sent as the next stretch of songs, to keep each message small. */
const MAX_SENT = 250

type Msg =
  | { type: 'take'; state: Synced; t: number }
  | { type: 'state'; state: Synced }
  | { type: 'time'; t: number; d: number; buffering: boolean }
  | { type: 'seek'; t: number }
  | { type: 'hello' }
  | { type: 'release' }
  | { type: 'released' }

type Envelope = Msg & { from: string; to: string }

// ---------- This device ----------

const ID_KEY = 'spindle:device-id'
const SPEAKER_KEY = 'spindle:speaker'

function read(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export const deviceId: string = (() => {
  let id = read(ID_KEY)
  if (!id) {
    id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
    try {
      localStorage.setItem(ID_KEY, id)
    } catch {
      /* a new id each visit, which still works */
    }
  }
  return id
})()

/** The Spindle Speaker tablet app (its browser adds "SpindleSpeaker", and it opens ?speaker=1). */
export function isSpeaker() {
  // The app's own browser says so too, which survives signing in (the address loses ?speaker=1).
  if (/SpindleSpeaker/.test(navigator.userAgent) || new URLSearchParams(location.search).get('speaker') === '1') {
    try {
      localStorage.setItem(SPEAKER_KEY, '1')
    } catch {
      /* fine for this visit */
    }
    return true
  }
  return read(SPEAKER_KEY) === '1'
}

function describeThis(): Device {
  const ua = navigator.userAgent
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1
  let name = 'Browser'
  let kind: DeviceKind = 'computer'
  if (isSpeaker()) (name = 'Spindle Speaker'), (kind = 'speaker')
  else if (isDesktop) name = 'Spindle for Windows'
  else if (/iPhone/.test(ua)) (name = 'iPhone'), (kind = 'phone')
  else if (/iPad/.test(ua) || touchMac) (name = 'iPad'), (kind = 'tablet')
  else if (/Android/.test(ua)) /Mobile/.test(ua) ? ((name = 'Android phone'), (kind = 'phone')) : ((name = 'Android tablet'), (kind = 'tablet'))
  else if (/Windows/.test(ua)) name = 'Windows PC'
  else if (/Mac/.test(ua)) name = 'Mac'
  return { id: deviceId, name, kind }
}

// ---------- Player state in and out ----------

function snapshot(): Synced {
  const s = usePlayer.getState()
  const out = Object.fromEntries(SYNCED.map((k) => [k, s[k]])) as Synced
  if (s.queue.length > MAX_SENT) {
    const from = Math.max(0, s.pos - 20)
    const picked = s.order.slice(from, from + MAX_SENT)
    out.queue = picked.map((i) => s.queue[i])
    out.order = picked.map((_, i) => i)
    out.pos = s.pos - from
    out.addedIds = s.addedIds.filter((id) => out.queue.some((t) => t.id === id))
  }
  return out
}

/** Set while applying the other side's state, so it isn't sent straight back. */
let applying = false
function apply(state: Synced) {
  applying = true
  try {
    usePlayer.setState(state)
  } finally {
    applying = false
  }
}

/** Once the song that just started is actually playing, jump to `t`. */
function seekWhenReady(t: number) {
  if (!(t > 2)) return
  let tries = 0
  const timer = setInterval(() => {
    const s = usePlayer.getState()
    if (++tries > 60) return clearInterval(timer)
    if (s.resolving || s.buffering || getMode() === 'none' || !(totalTime(0) > 0)) return
    clearInterval(timer)
    if (Math.abs(currentTime() - t) > 2) seekTo(Math.min(t, totalTime(0) - 1))
  }, 300)
}

/** Silence this device's own player (it's about to become a remote). */
function stopLocal() {
  audio.pause()
  try {
    yt.get()?.pauseVideo?.()
  } catch {
    /* no player yet */
  }
  setMode('none')
}

// ---------- The channel ----------

let channel: RealtimeChannel | null = null
let ready = false

function send(msg: Msg, to: string) {
  if (!channel || !ready) return
  void channel.send({ type: 'broadcast', event: 'msg', payload: { ...msg, from: deviceId, to } satisfies Envelope })
}

/** Whoever this device is in step with: the device it controls, or the one controlling it. */
const peer = () => useConnect.getState().target ?? useConnect.getState().controller

/** On the remote: where the playing device's song is, and when that was read. */
let remoteTime = { t: 0, at: 0 }

function onMessage(m: Envelope) {
  if (m.to !== deviceId) return
  const c = useConnect.getState()
  switch (m.type) {
    case 'take': {
      // Someone else was the remote: tell them they aren't any more.
      if (c.controller && c.controller !== m.from) send({ type: 'released' }, c.controller)
      if (c.target) useConnect.setState({ target: null })
      useConnect.setState({ controller: m.from })
      apply(m.state)
      seekWhenReady(m.t)
      if (isSpeaker()) usePlayer.getState().setFull(true)
      reportTime()
      break
    }
    case 'hello':
      // A remote that reloaded: carry on with it.
      if (c.controller && c.controller !== m.from) send({ type: 'released' }, c.controller)
      useConnect.setState({ controller: m.from })
      send({ type: 'state', state: snapshot() }, m.from)
      reportTime()
      break
    case 'state':
      if (m.from === peer()) apply(m.state)
      break
    case 'time':
      if (m.from !== c.target) return
      remoteTime = { t: m.t, at: Date.now() }
      applying = true
      usePlayer.setState({ currentTime: m.t, duration: m.d || usePlayer.getState().duration, buffering: m.buffering })
      applying = false
      break
    case 'seek':
      if (m.from !== c.controller) return
      seekTo(m.t)
      usePlayer.setState({ currentTime: m.t })
      setTimeout(reportTime, 300)
      break
    case 'release':
      if (m.from !== c.controller) return
      useConnect.setState({ controller: null })
      usePlayer.getState().setPlaying(false)
      break
    case 'released':
      if (m.from !== c.target) return
      useConnect.setState({ target: null })
      apply({ ...snapshot(), isPlaying: false })
      break
  }
}

function reportTime() {
  const to = useConnect.getState().controller
  if (!to || getMode() === 'none') return
  const s = usePlayer.getState()
  send({ type: 'time', t: currentTime(), d: totalTime(s.duration), buffering: s.buffering || s.resolving }, to)
}

function onPresence() {
  if (!channel) return
  const seen = new Map<string, Device>()
  for (const metas of Object.values(channel.presenceState<Device>())) for (const d of metas) if (d.id && d.id !== deviceId) seen.set(d.id, { id: d.id, name: d.name, kind: d.kind })
  const devices = [...seen.values()].sort((a, b) => (a.kind === 'speaker' ? -1 : b.kind === 'speaker' ? 1 : a.name.localeCompare(b.name)))
  const c = useConnect.getState()
  useConnect.setState({ devices })
  if (c.controller && !seen.has(c.controller)) useConnect.setState({ controller: null })
  // The playing device went away (closed, lost Wi-Fi): wait a moment in case it's back.
  if (c.target && !seen.has(c.target)) {
    const gone = c.target
    setTimeout(() => {
      const now = useConnect.getState()
      if (now.target === gone && !now.devices.some((d) => d.id === gone)) {
        useConnect.setState({ target: null })
        apply({ ...snapshot(), isPlaying: false })
      }
    }, 8000)
  }
}

function join(uid: string) {
  if (!supabase || channel) return
  const sb = supabase
  const me = describeThis()
  ready = false
  const ch = sb.channel(`connect:${uid}`, { config: { private: true, broadcast: { self: false }, presence: { key: deviceId } } })
  channel = ch
  ch.on('broadcast', { event: 'msg' }, ({ payload }) => onMessage(payload as Envelope))
    .on('presence', { event: 'sync' }, onPresence)
    .subscribe(async (status) => {
      if (status !== 'SUBSCRIBED') return
      ready = true
      await ch.track(me)
      // Reopened while it was the remote for another device: pick up where that one is.
      const target = useConnect.getState().target
      if (target) send({ type: 'hello' }, target)
    })
  void sb.realtime.setAuth()
}

function leave() {
  if (channel) void supabase?.removeChannel(channel)
  channel = null
  ready = false
  useConnect.setState({ devices: [], controller: null, target: null })
}

// ---------- What the bottom bar calls ----------

/** Play on another device; this one becomes its remote. */
export function playOn(id: string) {
  const c = useConnect.getState()
  if (id === c.target) return
  if (c.target) send({ type: 'release' }, c.target)
  const t = usePlayer.getState().currentTime || (getMode() !== 'none' ? currentTime() : 0)
  stopLocal()
  remoteTime = { t, at: Date.now() }
  useConnect.setState({ target: id, controller: null })
  send({ type: 'take', state: snapshot(), t }, id)
}

/** Bring playback back to this device, from where the other one was. */
export function playHere() {
  const { target } = useConnect.getState()
  if (!target) return
  const t = usePlayer.getState().currentTime
  send({ type: 'release' }, target)
  useConnect.setState({ target: null })
  seekWhenReady(t)
}

export function startConnect() {
  if (!supabase) return useConnect.setState({ target: null })
  const follow = () => {
    const { status, user } = useAccount.getState()
    if (status === 'in' && user) join(user.id)
    else if (status === 'out') leave()
  }
  follow()
  useAccount.subscribe(follow)

  // Any change to the shared part of the player goes to the other device.
  let last: Partial<Synced> = {}
  let timer: ReturnType<typeof setTimeout> | undefined
  usePlayer.subscribe((s) => {
    const changed = SYNCED.some((k) => s[k] !== last[k])
    last = Object.fromEntries(SYNCED.map((k) => [k, s[k]])) as Synced
    if (!changed || applying) return
    const to = peer()
    if (!to) return
    clearTimeout(timer)
    timer = setTimeout(() => send({ type: 'state', state: snapshot() }, to), 60)
  })

  useConnect.setState({ remoteSeek: (t) => {
    const { target } = useConnect.getState()
    if (!target) return
    remoteTime = { t, at: Date.now() }
    usePlayer.setState({ currentTime: t })
    send({ type: 'seek', t }, target)
  } })

  setInterval(() => {
    const { target, controller } = useConnect.getState()
    // Playing for a remote: tell it where the song is.
    if (controller) reportTime()
    // Being a remote: move the progress bar between reports.
    if (target) {
      const s = usePlayer.getState()
      if (s.isPlaying && !s.buffering && remoteTime.at) {
        applying = true
        usePlayer.setState({ currentTime: Math.min(s.duration || Infinity, remoteTime.t + (Date.now() - remoteTime.at) / 1000) })
        applying = false
      }
    }
  }, 1000)
}
