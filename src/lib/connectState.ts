// Spindle Connect's state, kept apart from lib/connect.ts so the player, history
// and the bottom bar can read it without pulling in the realtime code.
import { create } from 'zustand'

export type DeviceKind = 'speaker' | 'phone' | 'tablet' | 'computer'

export interface Device {
  id: string
  name: string
  kind: DeviceKind
}

interface ConnectState {
  /** Your other Spindle devices that are open right now. */
  devices: Device[]
  /** The device this one is the remote for (it plays; this one doesn't). */
  target: string | null
  /** On the playing side: the device that's controlling this one. */
  controller: string | null
  /** Sends a seek to the playing device (set by lib/connect.ts). */
  remoteSeek: ((sec: number) => void) | null
}

const TARGET_KEY = 'spindle:connect-target'

const savedTarget = () => {
  try {
    return localStorage.getItem(TARGET_KEY)
  } catch {
    return null
  }
}

export const useConnect = create<ConnectState>(() => ({ devices: [], target: savedTarget(), controller: null, remoteSeek: null }))

// The target survives a reload (phones reload home-screen apps often), until it's let go.
useConnect.subscribe((s, prev) => {
  if (s.target === prev.target) return
  try {
    if (s.target) localStorage.setItem(TARGET_KEY, s.target)
    else localStorage.removeItem(TARGET_KEY)
  } catch {
    /* private mode */
  }
})

/** This device is only the remote right now: another one is playing. */
export const isRemote = () => !!useConnect.getState().target
