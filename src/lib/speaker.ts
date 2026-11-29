// The Spindle Speaker tablet app (spindle-speaker/). Its browser adds
// "SpindleSpeaker" to the user agent and offers a small native bridge. Everything
// here applies only inside that app: the website itself is unchanged.
import { getMode } from './engine'
import { yt } from './yt'
import { usePlayer } from '../store/player'

export const isSpeakerApp = /SpindleSpeaker/.test(navigator.userAgent)

interface Bridge {
  /** Music playing: keep the screen on (dimmed), and wake it if it was off. */
  setPlaying(playing: boolean): void
  /** The lock screen is up: the screen may turn off. */
  setLocked(locked: boolean): void
}
const bridge = (globalThis as { SpindleSpeakerApp?: Bridge }).SpindleSpeakerApp

export function startSpeakerApp() {
  if (!isSpeakerApp) return
  document.documentElement.classList.add('speaker-app')
  let playing: boolean | null = null
  usePlayer.subscribe((s) => {
    if (s.isPlaying === playing) return
    playing = s.isPlaying
    bridge?.setPlaying(playing)
  })
  playing = usePlayer.getState().isPlaying
  bridge?.setPlaying(playing)

  // Music sent while the screen was off may not have started in the hidden page:
  // start it once the screen is back on.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !usePlayer.getState().isPlaying || getMode() !== 'yt') return
    const p = yt.get()
    if (p?.getPlayerState && p.getPlayerState() !== 1 && p.getPlayerState() !== 3) p.playVideo()
  })
}

export const setLocked = (locked: boolean) => bridge?.setLocked(locked)
