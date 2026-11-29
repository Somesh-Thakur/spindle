// "Play on…": the button that lists your other open Spindle devices (the tablet
// speaker, the PC) and moves playback there, with this one as the remote.
import { Check, Laptop, MonitorSpeaker, Smartphone, Speaker, Tablet } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { playHere, playOn } from '../lib/connect'
import { useConnect, type DeviceKind } from '../lib/connectState'

const ICON: Record<DeviceKind, typeof Speaker> = { speaker: Speaker, phone: Smartphone, tablet: Tablet, computer: Laptop }

export function ConnectButton({ size = 16, className = '' }: { size?: number; className?: string }) {
  const devices = useConnect((c) => c.devices)
  const target = useConnect((c) => c.target)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    addEventListener('pointerdown', close)
    addEventListener('keydown', esc)
    return () => (removeEventListener('pointerdown', close), removeEventListener('keydown', esc))
  }, [open])

  // Nothing to connect to: no button.
  if (!devices.length && !target) return null
  const playing = devices.find((d) => d.id === target)

  return (
    <div className={`connect ${className}`} ref={box}>
      <button
        className={`ctl ctl-minor ${target ? 'is-on' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-label={playing ? `Playing on ${playing.name}` : 'Play on another device'}
        aria-expanded={open}
      >
        <MonitorSpeaker size={size} />
      </button>
      {open && (
        <div className="connect-menu glass" role="menu">
          <p className="connect-head">Play on</p>
          <button role="menuitemradio" aria-checked={!target} className={!target ? 'is-on' : ''} onClick={() => (playHere(), setOpen(false))}>
            <Smartphone size={18} />
            <span>This device</span>
            {!target && <Check size={16} />}
          </button>
          {devices.map((d) => {
            const Icon = ICON[d.kind] ?? Laptop
            const on = d.id === target
            return (
              <button key={d.id} role="menuitemradio" aria-checked={on} className={on ? 'is-on' : ''} onClick={() => (playOn(d.id), setOpen(false))}>
                <Icon size={18} />
                <span>{d.name}</span>
                {on && <Check size={16} />}
              </button>
            )
          })}
          {target && !playing && <p className="connect-note">Reconnecting…</p>}
        </div>
      )}
    </div>
  )
}

/** A strip over the bottom bar while another device is playing. */
export function ConnectStrip() {
  const target = useConnect((c) => c.target)
  const name = useConnect((c) => c.devices.find((d) => d.id === c.target)?.name)
  if (!target) return null
  return (
    <div className="connect-strip" role="status">
      <Speaker size={14} /> {name ? `Playing on ${name}` : 'Reconnecting to your speaker…'}
    </div>
  )
}
