// How a Jam guest's player catches up with the host's. Kept pure (no player, no
// network) so it can be tested on its own (tests/jam.test.ts).

/** What the host last said, and when it arrived here. */
export interface HostState {
  trackId: string | null
  playing: boolean
  /** Where the host's song was when they sent it, in seconds. */
  t: number
  /** This device's clock when the message arrived (never the host's clock: clocks differ). */
  receivedAt: number
}

/** Where this device's player is. */
export interface LocalState {
  trackId: string | null
  playing: boolean
  t: number
  /** Loading or buffering: its position can't be trusted yet. */
  busy: boolean
  /** When this device last jumped to catch up. */
  lastSeekAt: number
}

export interface Plan {
  /** Play this song (the host's) from `at`. */
  load?: { at: number }
  /** Jump to here in the current song. */
  seek?: number
  /** Start or stop. */
  playing?: boolean
}

/** Further apart than this, and a guest jumps to catch up. */
export const DRIFT = 2.5
/** At most one catch-up jump this often: seeking a YouTube player makes it reload. */
export const SEEK_EVERY = 10_000

/** Where the host's song is now, by this device's clock. */
export function hostNow(h: HostState, now: number) {
  return h.playing ? h.t + Math.max(0, now - h.receivedAt) / 1000 : h.t
}

export function plan(h: HostState, me: LocalState, now: number): Plan {
  const at = hostNow(h, now)
  if (!h.trackId) return me.playing ? { playing: false } : {}
  if (h.trackId !== me.trackId) return { load: { at }, playing: h.playing }
  const out: Plan = {}
  if (h.playing !== me.playing) out.playing = h.playing
  if (!me.busy && Math.abs(me.t - at) > DRIFT && now - me.lastSeekAt > SEEK_EVERY) out.seek = at
  return out
}
