// The dev log (devlog.json, newest first): every update with the story behind it,
// what went wrong and how it was fixed. Shown at #/devlog behind the bell, written
// to DEVLOG.md for GitHub (scripts/devlog.mjs), and new entries are posted to
// Discord when they ship (.github/workflows/devlog.yml).
import { create } from 'zustand'
import devlog from './devlog.json'

export type DevlogTag = 'feature' | 'fix' | 'behind'

export interface DevlogEntry {
  id: string
  date: string
  tag: DevlogTag
  title: string
  summary: string
  problem?: string
  fix?: string
}

export const DEVLOG = devlog as DevlogEntry[]

export const TAGS: Record<DevlogTag, string> = {
  feature: 'Feature',
  fix: 'Fix',
  behind: 'Behind the scenes',
}

const KEY = 'spindle:devlog-seen'

const readSeen = () => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return DEVLOG[0]?.id ?? null
  }
}

/** How many entries are newer than the last one this listener opened. */
function unreadSince(seen: string | null) {
  if (seen === null) return DEVLOG.length
  const i = DEVLOG.findIndex((e) => e.id === seen)
  return i < 0 ? DEVLOG.length : i
}

export const useDevlog = create<{ unread: number; markRead: () => void }>((set) => ({
  unread: unreadSince(readSeen()),
  markRead: () => {
    try {
      localStorage.setItem(KEY, DEVLOG[0]?.id ?? '')
    } catch {
      /* private mode: the dot comes back next time */
    }
    set({ unread: 0 })
  },
}))

export const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
