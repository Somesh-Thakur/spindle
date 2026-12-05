// Shown while you're in a Jam. A guest who isn't listening yet taps it to listen;
// otherwise it opens the Jam panel.
import { Play, Radio } from 'lucide-react'
import { listen, useJam } from '../lib/jam'

export function JamPill() {
  const { role, people, following, song } = useJam()
  if (!role) return null
  if (role === 'guest' && !following && song)
    return (
      <button className="jam-pill is-waiting" onClick={listen} aria-label="Tap to listen to the Jam">
        <Play size={14} fill="currentColor" /> Tap to listen
      </button>
    )
  const n = people.filter((p) => p.online).length || 1
  return (
    <button className="jam-pill" onClick={() => useJam.setState({ open: true })} aria-label="Open the Jam">
      <Radio size={14} /> Jam · {n}
    </button>
  )
}
