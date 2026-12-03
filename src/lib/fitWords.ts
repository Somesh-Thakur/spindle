// Big display text (Wrapped's titles) should get smaller to fit, never break a word
// in half ("WRAP / PED"). fitWords() measures the widest word of each heading at its
// final look and, when that word is wider than the heading's box, scales the font
// down just enough. FitBox keeps it right as the window resizes and fonts load.
import { createElement, useLayoutEffect, useRef, type ReactNode } from 'react'

const SELECTOR = '.wr-huge, .wr-title, .wr-big'
/** Where Wrapped's stretch animation ends; measure at that width, not the start. */
const KINETIC_END = "'wdth' 125, 'wght' 900"

function fitOne(el: HTMLElement, room: number) {
  el.style.fontSize = ''
  const words = (el.textContent ?? '').split(/\s+/).filter(Boolean)
  if (!words.length || !room) return
  const cs = getComputedStyle(el)
  const probe = document.createElement('span')
  Object.assign(probe.style, {
    position: 'absolute',
    visibility: 'hidden',
    whiteSpace: 'nowrap',
    left: '-9999px',
    top: '0',
    fontFamily: cs.fontFamily,
    fontWeight: cs.fontWeight,
    fontStyle: cs.fontStyle,
    fontSize: cs.fontSize,
    letterSpacing: cs.letterSpacing,
    textTransform: cs.textTransform,
    fontVariationSettings: el.classList.contains('wr-kinetic') ? KINETIC_END : cs.fontVariationSettings,
  })
  document.body.append(probe)
  let widest = 0
  for (const w of words) {
    probe.textContent = w
    widest = Math.max(widest, probe.getBoundingClientRect().width)
  }
  probe.remove()
  if (widest > room) el.style.fontSize = `${Math.floor(parseFloat(cs.fontSize) * (room / widest) * 0.96)}px`
}

export function fitWords(root: HTMLElement | null) {
  // Measure against the box, not the heading: a centred heading shrinks to its text.
  if (root) root.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => fitOne(el, root.clientWidth))
}

/** A box whose headings are fitted when it appears, on resize, and once web fonts load. */
export function FitBox({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const run = () => fitWords(ref.current)
    run()
    let alive = true
    void document.fonts?.ready.then(() => alive && run())
    window.addEventListener('resize', run)
    return () => {
      alive = false
      window.removeEventListener('resize', run)
    }
  }, [children])
  return createElement('div', { ref, className }, children)
}
