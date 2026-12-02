// Signing in: an ID and password (testers and family), a QR code scanned by a
// signed-in phone, or GitHub for the owner. Used by the landing page and the
// Spindle Speaker tablet app.
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { isDesktop } from '../lib/desktop'
import { loginEmail } from '../lib/family'
import { redirectError, signIn, signInWith } from '../lib/sync'
import { friendly } from './AuthGate'
import { QrSignIn } from './QrSignIn'

export function SignInPanel({ start = 'id' }: { start?: 'id' | 'qr' }) {
  const [tab, setTab] = useState<'id' | 'qr'>(start)
  const [busy, setBusy] = useState<'' | 'id' | 'github'>('')
  const [error, setError] = useState(redirectError)
  const [note, setNote] = useState('')
  const [id, setId] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)

  const withId = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('id')
    setError('')
    try {
      await signIn(loginEmail(id), password)
    } catch (err) {
      const m = friendly(err)
      setError(m.startsWith('That email and password') ? 'That ID and password don’t match.' : m)
    } finally {
      setBusy('')
    }
  }

  const github = async () => {
    setBusy('github')
    setError('')
    try {
      await signInWith('github')
      if (isDesktop) setNote('Finish signing in in your browser. Spindle opens again by itself.')
    } catch (e) {
      setError(friendly(e))
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="signin">
      <div className="signin-tabs" role="tablist" aria-label="How to sign in">
        <button role="tab" aria-selected={tab === 'id'} className={tab === 'id' ? 'is-on' : ''} onClick={() => setTab('id')}>
          ID and password
        </button>
        <button role="tab" aria-selected={tab === 'qr'} className={tab === 'qr' ? 'is-on' : ''} onClick={() => setTab('qr')}>
          QR code
        </button>
      </div>

      {tab === 'qr' ? (
        <QrSignIn />
      ) : (
        <>
          <form className="gate-form" onSubmit={withId}>
            <label className="acct-field">
              <span>Your ID</span>
              <input value={id} onChange={(e) => setId(e.target.value)} required autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="e.g. aarav-4821" />
            </label>
            <label className="acct-field">
              <span>Password</span>
              <span className="gate-pass">
                <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
                <button type="button" className="gate-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}>
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>
            <button className="btn btn-primary acct-submit" disabled={!!busy}>
              {busy === 'id' && <Loader2 className="spin" size={16} />}
              Sign in
            </button>
          </form>
          <button className="signin-owner" disabled={!!busy} onClick={github}>
            {busy === 'github' && <Loader2 className="spin" size={14} />} Owner sign-in with GitHub
          </button>
        </>
      )}
      {error && <p className="import-error">{error}</p>}
      {note && !error && <p className="gate-note">{note}</p>}
    </div>
  )
}
