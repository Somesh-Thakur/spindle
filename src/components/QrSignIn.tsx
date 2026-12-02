// "Sign in with QR": shows a Spindle QR code that a signed-in phone scans
// (lib/qrLogin.ts). A fresh code every ~3 minutes, checked every 2 seconds.
import { Check, Loader2, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { pollQr, startQr, type QrRequest } from '../lib/qrLogin'
import { SpindleQr } from './SpindleQr'

const LIFE = 170_000

export function QrSignIn({ size = 230 }: { size?: number }) {
  const [req, setReq] = useState<QrRequest | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'signing' | 'error'>('loading')
  const [error, setError] = useState('')
  const [nonce, setNonce] = useState(0)
  const [now, setNow] = useState(Date.now())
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
      .then((r) => {
        if (cancelled) return
        setReq(r)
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
  }, [nonce])

  useEffect(() => {
    if (!req || state !== 'ready') return
    let busy = false
    const t = setInterval(async () => {
      setNow(Date.now())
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

  const left = req ? Math.max(0, req.expires - now) : LIFE
  const secs = Math.ceil(left / 1000)

  return (
    <div className={`qr-signin is-${state}`}>
      <div className="qr-stage" style={{ width: size, height: size }}>
        {req && state !== 'error' && <SpindleQr key={req.id} value={req.url} size={size} />}
        {state === 'loading' && (
          <span className="qr-cover">
            <Loader2 className="spin" size={28} />
          </span>
        )}
        {state === 'signing' && (
          <span className="qr-cover qr-done">
            <span className="qr-done-disc">
              <Check size={34} strokeWidth={3} />
            </span>
            Approved
          </span>
        )}
        {state === 'error' && (
          <button className="qr-retry" onClick={() => setNonce((n) => n + 1)}>
            <RefreshCw size={20} /> New code
          </button>
        )}
      </div>

      {state === 'ready' && (
        <div className="qr-life" aria-label={`New code in ${secs} seconds`}>
          <span style={{ transform: `scaleX(${left / LIFE})` }} />
        </div>
      )}

      {state === 'signing' ? (
        <p className="qr-note">Signing you in…</p>
      ) : (
        <ol className="qr-steps">
          <li>Open Spindle on your phone, signed in.</li>
          <li>
            Tap <b>Settings → Sign in on another device</b> and point it at this code. Signed in to Spindle in your phone’s browser? The normal camera works too.
          </li>
          <li>Approve, and this screen signs in by itself.</li>
        </ol>
      )}
      {error && <p className="import-error">{error}</p>}
    </div>
  )
}
