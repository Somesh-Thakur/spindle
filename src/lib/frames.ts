// Repeating screen updates (progress bars, lyric fills, the record). Normally every
// frame. In the Spindle Speaker tablet app a few times a second instead: on its slow
// chip every frame costs ~20 ms of page-wide work, which is what made it lag.
import { isSpeakerApp } from './speaker'

/** Run `cb` repeatedly until the returned stop() is called. `hz` applies on the tablet only. */
export function repeatFrames(cb: () => void, hz = 4): () => void {
  if (isSpeakerApp) {
    cb()
    const t = setInterval(cb, 1000 / hz)
    return () => clearInterval(t)
  }
  let raf = 0
  const loop = () => {
    cb()
    raf = requestAnimationFrame(loop)
  }
  raf = requestAnimationFrame(loop)
  return () => cancelAnimationFrame(raf)
}
