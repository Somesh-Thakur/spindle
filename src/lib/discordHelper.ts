// "Show on Discord": sends the current song to Spindle's Discord helper
// (discord-helper/), a tiny tray program on this computer that sets your Discord
// status, like Spotify. Off until switched on in Settings, since connecting to
// this computer may make the browser ask for permission. Remembered per device.
import { create } from 'zustand'
import { artUrl } from './format'
import { usePlayer } from '../store/player'

const PORT = 47285
const KEY = 'spindle:discord'
/** The helper's download (a GitHub release). */
export const HELPER_DOWNLOAD = 'https://github.com/Somesh-Thakur/spindle/releases/download/discord-helper-v1.0.0/SpindleDiscord.exe'

type State = 'off' | 'looking' | 'connected' | 'missing'

const saved = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export const useDiscordHelper = create<{ on: boolean; state: State }>(() => ({ on: saved(), state: saved() ? 'looking' : 'off' }))

export function setDiscordStatus(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    /* fine for this visit */
  }
  useDiscordHelper.setState({ on, state: on ? 'looking' : 'off' })
}

export function startDiscordHelper() {
  let ws: WebSocket | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let last = ''
  let sentAt = 0
  let sentPos = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const report = (force = false) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    const s = usePlayer.getState()
    const t = s.current()
    const duration = s.duration || t?.duration || 0
    const key = t ? `${t.id}|${s.isPlaying}|${Math.round(duration)}` : ''
    // Between reports the position moves with the clock; a jump means a seek (Discord shows a progress bar).
    const drift = s.isPlaying ? Math.abs(s.currentTime - (sentPos + (Date.now() - sentAt) / 1000)) : 0
    if (!force && key === last && drift < 3) return
    last = key
    sentAt = Date.now()
    sentPos = s.currentTime
    ws.send(
      JSON.stringify({
        track: t
          ? { title: t.title, artist: t.artist, album: t.album ?? null, art: artUrl(t.art, 512).split('#')[0] || null, position: s.currentTime, duration, playing: s.isPlaying }
          : null,
      }),
    )
  }

  const connect = () => {
    clearTimeout(retry)
    if (!useDiscordHelper.getState().on || ws) return
    let opened = false
    try {
      ws = new WebSocket(`ws://127.0.0.1:${PORT}`)
    } catch {
      ws = null
      useDiscordHelper.setState({ state: 'missing' })
      retry = setTimeout(connect, 15000)
      return
    }
    ws.onopen = () => {
      opened = true
      useDiscordHelper.setState({ state: 'connected' })
      last = ''
      report(true)
    }
    ws.onclose = () => {
      ws = null
      if (!useDiscordHelper.getState().on) return
      useDiscordHelper.setState({ state: opened ? 'looking' : 'missing' })
      // The helper may start later (or come back after a restart).
      retry = setTimeout(connect, opened ? 3000 : 15000)
    }
  }

  useDiscordHelper.subscribe((s, prev) => {
    if (s.on === prev.on) return
    if (s.on) connect()
    else {
      clearTimeout(retry)
      if (ws) {
        try {
          ws.send(JSON.stringify({ track: null }))
        } catch {
          /* closing anyway */
        }
        ws.close()
      }
      ws = null
    }
  })

  // At most a few reports a second: the position changes many times a second while playing.
  usePlayer.subscribe(() => {
    timer ??= setTimeout(() => {
      timer = undefined
      report()
    }, 400)
  })

  connect()
}
