// Moving a song in a shared playlist changes only that song's position.
import { describe, expect, it } from 'vitest'
import { positionAt, type CollabItem } from '../src/lib/collab'

const at = (...p: number[]) => p.map((position) => ({ position }) as CollabItem)

describe('positionAt', () => {
  it('lands between the new neighbours', () => {
    expect(positionAt(at(1, 9, 2), 1)).toBe(1.5)
    expect(positionAt(at(9, 1, 2), 0)).toBe(0)
    expect(positionAt(at(1, 2, 0), 2)).toBe(3)
    expect(positionAt(at(5), 0)).toBe(1)
  })
})
