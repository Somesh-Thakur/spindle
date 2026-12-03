// Spindle installed from Chrome or Edge draws its own title bar ("window
// controls overlay", manifest display_override): the browser keeps only the
// window buttons and Spindle's dark bar fills the rest (components/DesktopChrome.tsx).
// The class on <html> moves the app below the bar (styles/landing.css).
import { create } from 'zustand'

interface Overlay extends EventTarget {
  visible: boolean
}
const overlay = (navigator as Navigator & { windowControlsOverlay?: Overlay }).windowControlsOverlay

export const useTitleBar = create<{ on: boolean }>(() => ({ on: !!overlay?.visible }))

export function startTitleBar() {
  if (!overlay) return
  const sync = () => {
    const on = !!overlay.visible
    document.documentElement.classList.toggle('is-wco', on)
    useTitleBar.setState({ on })
  }
  overlay.addEventListener('geometrychange', sync)
  sync()
}
