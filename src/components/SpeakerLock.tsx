// The Spindle Speaker's lock screen: after a minute with no music and no touch,
// a dark clock takes over, and the tablet turns its screen off soon after
// (spindle-speaker/). Music sent from your phone, or a tap, brings Spindle back.
import { useEffect, useState } from 'react'
import { setLocked } from '../lib/speaker'
import { usePlayer } from '../store/player'
import { Logo } from './Brand'

const IDLE_MS = 60_000

export function SpeakerLock() {
  const playing = usePlayer((s) => s.isPlaying)
  const [locked, setLock] = useState(false)
  const [now, setNow] = useState(() => new Date())

  // Count a minute from the last touch while nothing plays.
  useEffect(() => {
    if (playing) return setLock(false)
    let timer = setTimeout(() => setLock(true), IDLE_MS)
    const touched = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setLock(true), IDLE_MS)
    }
    addEventListener('pointerdown', touched, true)
    addEventListener('keydown', touched, true)
    return () => (clearTimeout(timer), removeEventListener('pointerdown', touched, true), removeEventListener('keydown', touched, true))
  }, [playing])

  useEffect(() => setLocked(locked), [locked])

  useEffect(() => {
    if (!locked) return
    setNow(new Date())
    const t = setInterval(() => setNow(new Date()), 10_000)
    return () => clearInterval(t)
  }, [locked])

  if (!locked) return null
  return (
    <div className="speaker-lock" onPointerDown={() => setLock(false)} role="dialog" aria-label="Spindle Speaker is resting">
      <div className="speaker-lock-time">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
      <div className="speaker-lock-date">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      <div className="speaker-lock-brand">
        <Logo size={44} />
        <span>Spindle Speaker</span>
      </div>
      <p className="speaker-lock-hint">Play from your phone: tap the speaker icon and pick Spindle Speaker.</p>
    </div>
  )
}
