// While you're a guest in a Jam, the host's player leads. The player store asks
// this first, so a guest's skip or pick goes to the host instead of moving only
// this device (src/lib/jam.ts fills it in). Kept apart so the store needn't
// import the Jam code.
import type { Track } from './types'

export const jamGate = {
  guest: false,
  /** Next (1) or previous (-1), asked of the host. */
  skip: (_dir: 1 | -1) => {},
  /** A song in the shared queue, asked of the host. */
  goto: (_id: string) => {},
  /** Songs a guest added, sent to the host's queue. */
  add: (_tracks: Track[]) => {},
  /** The listener moved the timeline (host or guest): everyone jumps there. */
  seeked: (_t: number) => {},
}
