import { motionValue, type MotionValue } from 'framer-motion'
import { createContext, useContext, useEffect, useRef, useState, type RefObject } from 'react'

/** The app scrolls inside <main>, not the window, so scroll animations need this element. */
export const ScrollRoot = createContext<RefObject<HTMLElement> | null>(null)

export function useScrollRoot() {
  const ref = useContext(ScrollRoot)
  if (!ref) throw new Error('useScrollRoot outside <ScrollRoot.Provider>')
  return ref
}

/** Where an element is against the scroller's box: 0–1, from `box` and `view` rectangles. */
export type Progress = (box: DOMRect, view: DOMRect) => number

/** 0 when the target's top meets the scroller's top, 1 when its bottom meets the bottom (a pinned, scroll-driven section). */
export const throughSection: Progress = (box, view) => (view.top - box.top) / Math.max(1, box.height - view.height)

/** 0 when the target's top enters at the bottom, 1 when its middle reaches 45% down. */
export const enteringView: Progress = (box, view) => (view.bottom - box.top) / Math.max(1, view.bottom - (view.top + view.height * 0.45 - box.height / 2))

/**
 * Scroll progress of `target` inside Spindle's scroller, as a motion value.
 * framer-motion's useScroll({ container }) reads the container when the child
 * mounts, before the parent <main>'s ref is set, and then quietly watches the
 * window instead (which never scrolls here). Development hides it by mounting
 * twice; the live site showed frozen sections and invisible titles. This attaches
 * after mount, when the scroller exists.
 */
export function useScrollProgress(target: RefObject<HTMLElement | null>, progress: Progress): MotionValue<number> {
  const root = useScrollRoot()
  const [value] = useState(() => motionValue(0))
  const calc = useRef(progress)
  calc.current = progress

  useEffect(() => {
    const scroller = root.current
    if (!scroller) return
    let frame = 0
    const update = () => {
      frame = 0
      const el = target.current
      if (!el) return
      const v = calc.current(el.getBoundingClientRect(), scroller.getBoundingClientRect())
      value.set(Math.min(1, Math.max(0, v)))
    }
    const soon = () => {
      frame ||= requestAnimationFrame(update)
    }
    scroller.addEventListener('scroll', soon, { passive: true })
    addEventListener('resize', soon)
    // Content above can load later and move the target: check again when the page changes size.
    const ro = new ResizeObserver(soon)
    ro.observe(scroller)
    if (scroller.firstElementChild) ro.observe(scroller.firstElementChild)
    update()
    return () => {
      scroller.removeEventListener('scroll', soon)
      removeEventListener('resize', soon)
      ro.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [root, target, value])

  return value
}
