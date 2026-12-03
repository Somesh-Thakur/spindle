// The Stage pop-out (stage.html): kinetic lyrics in a window of its own, to drag onto
// another screen and make full screen. It plays nothing; the main Spindle window
// sends the song, lyrics and position (lib/stageHost.ts) and takes its button presses.
import '@fontsource-variable/anybody/standard.css'
import '@fontsource-variable/geist/wght.css'
import '@fontsource/mukta/400.css'
import '@fontsource/mukta/800.css'
import { Maximize, Minimize, Pause, Play, SkipForward } from 'lucide-react'
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Stage } from './components/Stage'
import type { StageClockMsg, StageCmd, StageMsg, StageSongMsg } from './lib/stageHost'

const CHANNEL = 'spindle-stage'
const PALETTE = { base: '#1a1024', accent: '#ff3b5c', glow: '#5b3cff' }
const full = () => !!document.fullscreenElement
const toggleFull = () => void (full() ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})

function StageWindow() {
  const ch = useRef<BroadcastChannel | null>(null)
  const [song, setSong] = useState<StageSongMsg | null>(null)
  const [heard, setHeard] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [isFull, setFull] = useState(full())
  const clock = useRef<StageClockMsg | null>(null)

  useEffect(() => {
    const c = new BroadcastChannel(CHANNEL)
    ch.current = c
    c.onmessage = ({ data }: MessageEvent<StageMsg>) => {
      setHeard(Date.now())
      if (data.kind === 'song') setSong(data.data)
      else if (data.kind === 'clock') {
        clock.current = data.data
        setPlaying(data.data.playing)
      }
    }
    const hello = (fresh = false) => c.postMessage({ cmd: 'hello' satisfies StageCmd, fresh })
    hello(true)
    const id = setInterval(() => hello(), 3000)
    const onFull = () => setFull(full())
    document.addEventListener('fullscreenchange', onFull)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'f' || e.key === 'F') toggleFull()
      if (e.key === ' ') (e.preventDefault(), c.postMessage({ cmd: 'toggle' }))
    }
    addEventListener('keydown', onKey)
    return () => {
      clearInterval(id)
      c.close()
      document.removeEventListener('fullscreenchange', onFull)
      removeEventListener('keydown', onKey)
    }
  }, [])

  // The song position, moved along between the main window's updates.
  const now = useCallback(() => {
    const c = clock.current
    if (!c) return -1
    return c.time + (c.playing ? (Date.now() - c.at) / 1000 : 0) + c.offset
  }, [])

  const send = (cmd: StageCmd) => ch.current?.postMessage({ cmd })
  const lost = !heard

  // Spindle closed in the main window: say so instead of freezing on the last line.
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 4000)
    return () => clearInterval(id)
  }, [])
  const gone = heard > 0 && Date.now() - heard > 9000

  return (
    <div onDoubleClick={toggleFull}>
      <Stage
        song={gone ? null : (song?.song ?? null)}
        lines={gone ? [] : (song?.lines ?? [])}
        synced={!gone && !!song?.synced}
        loading={!gone && (lost || !!song?.loading)}
        palette={song?.palette ?? PALETTE}
        now={now}
        empty={
          gone || lost ? (
            <>
              <b>Spindle Stage</b>
              <p>Keep Spindle open in another tab or window and play something. Its lyrics show up here. Double-click or press F for full screen.</p>
            </>
          ) : undefined
        }
        tools={
          <>
            <button className="st-btn" onClick={() => send('toggle')} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <button className="st-btn" onClick={() => send('next')} aria-label="Next song">
              <SkipForward size={18} />
            </button>
            <button className="st-btn" onClick={toggleFull} aria-label={isFull ? 'Leave full screen' : 'Full screen'}>
              {isFull ? <Minimize size={18} /> : <Maximize size={18} />}
            </button>
          </>
        }
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StageWindow />
  </StrictMode>,
)
