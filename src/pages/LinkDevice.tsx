// "Sign in on another device", on the phone that's already signed in:
//   #/link       scan the code another screen shows (camera)
//   #/link/<id>  approve it (also where a phone's own camera app lands)
import { Camera, CheckCircle2, Loader2, MonitorSmartphone, ShieldAlert, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { approveQr, idFromCode, peekQr } from '../lib/qrLogin'

export function LinkDevicePage() {
  const { id } = useParams()
  return <div className="page link-page">{id ? <Approve id={id} /> : <Scan />}</div>
}

function Scan() {
  const nav = useNavigate()
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer = 0
    let stopped = false
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ;(async () => {
      try {
        const { default: jsQR } = await import('jsqr')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (stopped) return stream.getTracks().forEach((t) => t.stop())
        const v = video.current!
        v.srcObject = stream
        await v.play()
        timer = window.setInterval(() => {
          if (!v.videoWidth || !ctx) return
          const w = 480
          const h = Math.round((v.videoHeight / v.videoWidth) * w)
          canvas.width = w
          canvas.height = h
          ctx.drawImage(v, 0, 0, w, h)
          const code = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' })
          const found = code && idFromCode(code.data)
          if (found) nav(`/link/${found}`, { replace: true })
          else if (code) setError('That isn’t a Spindle sign-in code.')
        }, 250)
      } catch (e) {
        const name = (e as { name?: string }).name
        setError(name === 'NotAllowedError' ? 'Spindle needs the camera to scan the code. Allow it in your browser’s settings and try again.' : 'Couldn’t open the camera on this device.')
      }
    })()
    return () => {
      stopped = true
      clearInterval(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [nav])

  return (
    <section className="link-card">
      <MonitorSmartphone size={30} className="link-icon" />
      <h1>Sign in on another device</h1>
      <p className="link-sub">
        On the PC, tablet or other phone, open Spindle and choose <b>Sign in with QR</b>. Then point this camera at the code.
      </p>
      <div className="link-cam">
        <video ref={video} playsInline muted />
        <span className="link-frame" aria-hidden="true" />
        {!error && (
          <span className="link-cam-hint">
            <Camera size={15} /> Looking for a code…
          </span>
        )}
      </div>
      {error && <p className="import-error">{error}</p>}
    </section>
  )
}

function Approve({ id }: { id: string }) {
  const nav = useNavigate()
  const [info, setInfo] = useState<{ device: string; expired: boolean } | null | undefined>(undefined)
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'no'>('ask')
  const [error, setError] = useState('')

  useEffect(() => {
    peekQr(id).then(setInfo, () => setInfo(null))
  }, [id])

  const approve = async () => {
    setState('busy')
    setError('')
    try {
      await approveQr(id)
      setState('done')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t sign that screen in.')
      setState('ask')
    }
  }

  if (info === undefined)
    return (
      <section className="link-card">
        <Loader2 className="spin" size={26} />
      </section>
    )

  if (!info || info.expired)
    return (
      <section className="link-card">
        <ShieldAlert size={30} className="link-icon" />
        <h1>That code has expired</h1>
        <p className="link-sub">Codes last 3 minutes and work once. Show a new one on the other screen and scan again.</p>
        <button className="btn btn-primary" onClick={() => nav('/link', { replace: true })}>
          <Camera size={16} /> Scan again
        </button>
      </section>
    )

  if (state === 'done')
    return (
      <section className="link-card">
        <CheckCircle2 size={34} className="link-icon is-ok" />
        <h1>Signed in</h1>
        <p className="link-sub">
          <b>{info.device}</b> is now signed in to your Spindle. It opens there in a moment.
        </p>
        <button className="btn" onClick={() => nav('/')}>
          Done
        </button>
      </section>
    )

  if (state === 'no')
    return (
      <section className="link-card">
        <X size={30} className="link-icon" />
        <h1>Not signed in</h1>
        <p className="link-sub">Nothing was shared. The other screen stays signed out.</p>
        <button className="btn" onClick={() => nav('/')}>
          Back to Spindle
        </button>
      </section>
    )

  return (
    <section className="link-card">
      <MonitorSmartphone size={30} className="link-icon" />
      <h1>Sign in on this device?</h1>
      <p className="link-device">{info.device}</p>
      <p className="link-warn">
        <ShieldAlert size={16} /> Only approve a screen that you can see in front of you. Anyone you sign in can play, change and delete your playlists and likes.
      </p>
      <div className="link-actions">
        <button className="btn" disabled={state === 'busy'} onClick={() => setState('no')}>
          Not me
        </button>
        <button className="btn btn-primary" disabled={state === 'busy'} onClick={approve}>
          {state === 'busy' && <Loader2 className="spin" size={16} />} Approve
        </button>
      </div>
      {error && <p className="import-error">{error}</p>}
    </section>
  )
}
