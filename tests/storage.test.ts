// Saving the library when storage is full: cached lookups make way for it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { storeSafely } from '../src/lib/cache'

// Like the browser's: saved keys show up in Object.keys(localStorage).
let full: (key: string) => boolean = () => false
function fakeStorage() {
  const s = {} as Record<string, string>
  const hide = (o: object) => Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value, enumerable: false }]))
  Object.defineProperties(
    s,
    hide({
      getItem: (k: string) => (k in s ? s[k] : null),
      setItem: (k: string, v: string) => {
        if (full(k)) throw new DOMException('full', 'QuotaExceededError')
        s[k] = String(v)
      },
      removeItem: (k: string) => void delete s[k],
    }),
  )
  return s
}
const original = globalThis.localStorage
beforeEach(() => {
  full = () => false
  Object.assign(globalThis, { localStorage: fakeStorage() })
})
afterEach(() => {
  vi.restoreAllMocks()
  Object.assign(globalThis, { localStorage: original })
})

describe('storage', () => {
  it('drops cached lookups to make room for the library', () => {
    for (let i = 0; i < 40; i++) localStorage.setItem(`aura:c:lookup${i}`, JSON.stringify({ t: i, v: 'x'.repeat(100) }))
    // Pretend storage is full while more than 10 cached lookups remain.
    full = () => Object.keys(localStorage).filter((x) => x.startsWith('aura:c:')).length > 10
    expect(storeSafely('aura:player', '{"playlists":[1]}')).toBe(true)
    expect(localStorage.getItem('aura:player')).toBe('{"playlists":[1]}')
    // The newest lookups are kept.
    expect(localStorage.getItem('aura:c:lookup39')).not.toBeNull()
  })

  it('gives up without throwing when nothing can be freed', () => {
    full = () => true
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(storeSafely('aura:player', '{}')).toBe(false)
  })
})
