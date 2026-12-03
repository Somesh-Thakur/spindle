// Stage in the app: full screen over everything, with the playing song's lyrics.
// Opened from the full player's Stage button; "Pop out" moves it to its own window
// (stage.html) for a second monitor, kept in step by lib/stageHost.ts.
import { ExternalLink, Maximize, Minimize, Pause, Play, SkipForward, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { currentTime } from '../lib/engine'
import { at } from '../lib/site'
import { useSongLyrics } from '../lib/useSongLyrics'
import type { Track } from '../lib/types'
import { useCurrent, usePlayer } from '../store/player'
import { Stage } from './Stage'

export const useStage = create<{ open: boolean }>(() => ({ open: false }))

const fullscreen = () => !!document.fullscreenElement

/** Open Stage over the app, full screen when the browser allows it. */
export function openStage() {
  useStage.setState({ open: true })
  if (!fullscreen()) document.documentElement.requestFullscreen?.().catch(() => {})
}

export function closeStage() {
  useStage.setState({ open: false })
  if (fullscreen()) void document.exitFullscreen?.().catch(() => {})
}

/** Stage in its own window, to drag onto another screen. */
export function popOutStage() {
  const win = window.open(`${location.origin}${at('stage.html')}`, 'spindle-stage', 'popup,width=1280,height=760')
  if (win) closeStage()
  return !!win
}

export function StageOverlay() {
  const open = useStage((s) => s.open)
  const track = useCurrent()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !fullscreen() && closeStage()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [open])
  if (!open) return null
  return createPortal(track ? <Live key={track.id} track={track} /> : <Live track={null} />, document.body)
}

function Live({ track }: { track: Track | null }) {
  const { data, loading, lines } = useSongLyrics(track ?? NONE)
  const palette = usePlayer((s) => s.palette)
  const playing = usePlayer((s) => s.isPlaying)
  const fullLength = usePlayer((s) => s.fullLength)
  const now = useCallback(() => currentTime() + usePlayer.getState().lyricOffset, [])
  const [full, setFull] = useState(fullscreen())
  useEffect(() => {
    const on = () => setFull(fullscreen())
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])

  return (
    <Stage
      song={track ? { id: track.id, title: track.title, artist: track.artist, genre: track.genre } : null}
      lines={track ? lines : []}
      synced={!!track && !!data?.synced && fullLength}
      loading={!!track && loading}
      palette={palette}
      now={now}
      tools={<StageTools playing={playing} full={full} />}
    />
  )
}

// Hooks can't be skipped, so with nothing playing an empty track stands in (lyrics() finds nothing for it).
const NONE = { id: '', title: '', artist: '', album: '', art: '', duration: 0, streamUrl: '', preview: false } as unknown as Track

function StageTools({ playing, full }: { playing: boolean; full: boolean }) {
  const s = usePlayer.getState()
  return (
    <>
      <button className="st-btn" onClick={() => s.toggle()} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>
      <button className="st-btn" onClick={() => s.next()} aria-label="Next song">
        <SkipForward size={18} />
      </button>
      <button className="st-btn" onClick={() => popOutStage()} aria-label="Pop out to another window">
        <ExternalLink size={18} />
      </button>
      <button
        className="st-btn"
        onClick={() => (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}
        aria-label={full ? 'Leave full screen' : 'Full screen'}
      >
        {full ? <Minimize size={18} /> : <Maximize size={18} />}
      </button>
      <button className="st-btn" onClick={closeStage} aria-label="Close Stage">
        <X size={20} />
      </button>
    </>
  )
}
