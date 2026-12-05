// A QR code in Spindle's clothes: round dots in the pink-to-violet gradient, the
// three corner markers drawn as little records, and a record in the middle.
// Uses the highest error correction (H, ~30%), so the middle can be covered and
// every phone still reads it. Dark on light, which every scanner handles.
import QRCode from 'qrcode'
import { useId, useMemo } from 'react'

const MARGIN = 2

export function SpindleQr({ value, size = 240, label = 'Sign-in code: scan it with Spindle on your phone' }: { value: string; size?: number; label?: string }) {
  const uid = useId().replace(/:/g, '')
  const qr = useMemo(() => QRCode.create(value, { errorCorrectionLevel: 'H' }), [value])
  const n = qr.modules.size
  const total = n + MARGIN * 2
  const mid = total / 2
  const logoR = n * 0.15

  const finder = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7)

  const dots: { x: number; y: number; d: number }[] = []
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (!qr.modules.data[r * n + c] || finder(r, c)) continue
      const x = c + MARGIN + 0.5
      const y = r + MARGIN + 0.5
      const d = Math.hypot(x - mid, y - mid)
      if (d < logoR + 0.8) continue
      dots.push({ x, y, d })
    }

  const eye = (r: number, c: number) => {
    const x = c + MARGIN
    const y = r + MARGIN
    return (
      <g key={`${r}-${c}`} className="sq-eye">
        <rect x={x} y={y} width={7} height={7} rx={2.2} fill="#14111c" />
        <rect x={x + 1} y={y + 1} width={5} height={5} rx={1.5} fill="#ffffff" />
        <circle cx={x + 3.5} cy={y + 3.5} r={1.75} fill="#14111c" />
        <circle cx={x + 3.5} cy={y + 3.5} r={0.62} fill="#ff3b5c" />
      </g>
    )
  }

  return (
    <svg className="sq" viewBox={`0 0 ${total} ${total}`} width={size} height={size} role="img" aria-label={label}>
      <defs>
        <linearGradient id={`g${uid}`} x1="0" y1="0" x2={total} y2={total} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#e3214a" />
          <stop offset="0.55" stopColor="#9a2bb8" />
          <stop offset="1" stopColor="#4a33d6" />
        </linearGradient>
      </defs>
      <rect width={total} height={total} rx={3.2} fill="#ffffff" />
      <g fill={`url(#g${uid})`}>
        {dots.map((p) => (
          <circle key={`${p.x},${p.y}`} cx={p.x} cy={p.y} r={0.5} style={{ animationDelay: `${Math.round(p.d * 22)}ms` }} />
        ))}
      </g>
      {eye(0, 0)}
      {eye(0, n - 7)}
      {eye(n - 7, 0)}
      {/* The record in the middle. */}
      <g className="sq-record">
        <circle cx={mid} cy={mid} r={logoR} fill="#14111c" />
        {[0.86, 0.74, 0.62].map((k) => (
          <circle key={k} cx={mid} cy={mid} r={logoR * k} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth={0.12} />
        ))}
        <circle cx={mid} cy={mid} r={logoR * 0.44} fill="#ff3b5c" />
        <circle cx={mid} cy={mid} r={logoR * 0.1} fill="#ffffff" />
      </g>
    </svg>
  )
}
