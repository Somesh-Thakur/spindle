// "Sign in with QR": shows a code that a signed-in phone scans (lib/qrLogin.ts).
// A fresh code every ~3 minutes, checked every 2 seconds until it's approved.
import { Loader2, RefreshCw, Smartphone } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import { pollQr, startQr, type QrRequest } from '../lib/qrLogin'

export function QrSignIn({ size = 220 }: { size?: number }) {
  const [req, setReq] = useState<QrRequest | null>(null)
  const [svg, setSvg] = useState('')
  const [state, setState] = useState<'loading' | 'ready' | 'signing' | 'error'>('loading')
  const [error, setError] = useState('')
  const [nonce, setNonce] = useState(0)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // A new code: on open, on "new code", and when the last one runs out.
  useEffect(() => {
    let cancelled = false
    setState('loading')
    setError('')
    startQr()
      .then(async (r) => {
        const s = await QRCode.toDataURL(r.url, { margin: 1, width: size * 2, errorCorrectionLevel: 'M', color: { dark: '#0b0a10', light: '#ffffff' } })
        if (cancelled) return
        setReq(r)
        setSvg(s)
        setState('ready')
      })
      .catch((e) => {
        if (cancelled) return
        setError(e instanceof Error ? e.message : 'Couldn’t make a code.')
        setState('error')
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce])

  useEffect(() => {
    if (!req || state !== 'ready') return
    let busy = false
    const t = setInterval(async () => {
      if (busy) return
      if (Date.now() > req.expires) return setNonce((n) => n + 1)
      busy = true
      try {
        const s = await pollQr(req)
        if (!alive.current) return
        if (s === 'approved') setState('signing')
        else if (s !== 'waiting') setNonce((n) => n + 1)
      } catch (e) {
        if (alive.current) (setError(e instanceof Error ? e.message : 'Couldn’t sign in.'), setState('error'))
      } finally {
        busy = false
      }
    }, 2000)
    return () => clearInterval(t)
  }, [req, state])

  return (
    <div className="qr-signin">
      <div className="qr-box" style={{ width: size, height: size }}>
        {state === 'ready' && <img className="qr-img" src={svg} alt="Sign-in code: scan it with Spindle on your phone" width={size} height={size} />}
        {(state === 'loading' || state === 'signing') && <Loader2 className="spin" size={28} />}
        {state === 'error' && (
          <button className="qr-retry" onClick={() => setNonce((n) => n + 1)}>
            <RefreshCw size={20} /> New code
          </button>
        )}
      </div>
      {state === 'signing' ? (
        <p className="qr-note">Approved. Signing you in…</p>
      ) : (
        <ol className="qr-steps">
          <li>
            <Smartphone size={15} /> Open Spindle on your phone, signed in.
          </li>
          <li>
            Go to <b>Settings → Sign in on another device</b> and scan this code. Or point your camera at it if you’re signed in to Spindle in your phone’s browser.
          </li>
          <li>Approve, and this screen signs in by itself.</li>
        </ol>
      )}
      {error && <p className="import-error">{error}</p>}
    </div>
  )
}
