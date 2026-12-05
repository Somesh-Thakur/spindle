// How a Jam guest catches up with the host (src/lib/jamSync.ts).
import { describe, expect, it } from 'vitest'
import { hostNow, plan, SEEK_EVERY, type HostState, type LocalState } from '../src/lib/jamSync'

const host = (p: Partial<HostState> = {}): HostState => ({ trackId: 'a', playing: true, t: 30, receivedAt: 1000, ...p })
const me = (p: Partial<LocalState> = {}): LocalState => ({ trackId: 'a', playing: true, t: 30, busy: false, lastSeekAt: 0, ...p })

describe('Jam sync', () => {
  it('counts time from when the message arrived, not the host’s clock', () => {
    expect(hostNow(host(), 4000)).toBe(33)
    expect(hostNow(host({ playing: false }), 4000)).toBe(30)
  })

  it('loads the host’s song from where the host is', () => {
    expect(plan(host({ trackId: 'b' }), me(), 3000)).toEqual({ load: { at: 32 }, playing: true })
  })

  it('leaves a guest alone when close enough', () => {
    expect(plan(host(), me({ t: 31.5 }), 2000)).toEqual({})
  })

  it('jumps when too far apart, but not while loading or right after a jump', () => {
    expect(plan(host(), me({ t: 20 }), 20_000)).toEqual({ seek: 49 })
    expect(plan(host(), me({ t: 20, busy: true }), 20_000)).toEqual({})
    expect(plan(host(), me({ t: 20, lastSeekAt: 20_000 - SEEK_EVERY / 2 }), 20_000)).toEqual({})
  })

  it('follows play and pause', () => {
    expect(plan(host({ playing: false }), me(), 1000)).toEqual({ playing: false })
    expect(plan(host(), me({ playing: false }), 1000)).toEqual({ playing: true })
    expect(plan(host({ trackId: null }), me(), 1000)).toEqual({ playing: false })
  })
})
