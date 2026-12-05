// Shown while you're in a Jam: how many are listening, and a way back to the Jam panel.
import { Radio } from 'lucide-react'
import { useJam } from '../lib/jam'

/** A small pill while you're in a Jam: who's listening, and a way back to the panel. */
export function JamPill() {
  const { role, people, following } = useJam()
  if (!role) return null
  const n = people.filter((p) => p.online).length || 1
  return (
    <button className={`jam-pill ${following ? '' : 'is-paused'}`} onClick={() => useJam.setState({ open: true })} aria-label="Open the Jam">
      <Radio size={14} /> Jam · {n} listening{role === 'guest' && !following ? ' · paused' : ''}
    </button>
  )
}
