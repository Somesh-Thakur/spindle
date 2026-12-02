// Shown once to each tester after they first sign in: how to listen without ads
// (only for testers, never on the public landing page), how long the ID lasts,
// and signing in elsewhere with a QR code.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { platform } from '../lib/install'
import { useAccount } from '../lib/sync'
import { myTester, type MyTester } from '../lib/testers'
import { Logo } from './Brand'

const seenKey = (login: string) => `spindle:tester-welcome:${login}`

export function TesterWelcome() {
  const status = useAccount((s) => s.status)
  const [tester, setTester] = useState<MyTester | null>(null)

  useEffect(() => {
    if (status !== 'in') return
    let off = false
    myTester().then((t) => {
      if (off || !t) return
      try {
        if (localStorage.getItem(seenKey(t.login))) return
      } catch {
        /* show it */
      }
      setTester(t)
    })
    return () => {
      off = true
    }
  }, [status])

  if (!tester) return null
  const close = () => {
    try {
      localStorage.setItem(seenKey(tester.login), '1')
    } catch {
      /* fine */
    }
    setTester(null)
  }

  return (
    <div className="tw-wrap" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="tw" role="dialog" aria-modal="true" aria-labelledby="tw-h">
        <Logo size={40} />
        <h2 id="tw-h">Welcome, tester</h2>
        <p className="tw-id">
          You’re signed in as <b>{tester.login}</b>.
        </p>

        <h3>Listening without ads</h3>
        <p>
          For now Spindle plays music through YouTube. If you have <b>YouTube Premium</b>, sign in to YouTube in this browser and reload Spindle: songs play
          without ads. This works in Chrome and Edge on a PC or Android phone. iPhone doesn’t allow it.
        </p>
        <p>Without Premium you may hear the odd ad. A player of our own is on the way.</p>
        {platform !== 'ios' && (
          <a className="btn btn-ghost" href="https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F" target="_blank" rel="noreferrer">
            Sign in to YouTube
          </a>
        )}

        <h3>Keeping your ID</h3>
        <p>Your ID stays yours while you use Spindle. If it goes 14 days without being opened, it’s removed and you’ll get an email.</p>

        <h3>On your other screens</h3>
        <p>
          On a PC or tablet, choose <b>Sign in with QR</b>, then scan it from <Link to="/link" onClick={close}>Settings → Sign in on another device</Link> here.
        </p>

        <button className="btn btn-primary tw-go" onClick={close}>
          Start listening
        </button>
      </div>
    </div>
  )
}
