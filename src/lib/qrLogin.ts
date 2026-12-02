// QR sign-in, like WhatsApp Web. A signed-out screen shows a code; your phone,
// signed in to Spindle, scans it and approves; the screen signs in. The screen keeps
// a secret that never leaves it, and only that secret can collect the one-time
// sign-in token (public.qr_* in supabase/schema.sql, supabase/functions/qr-login).
import { at } from './site'
import { supabase } from './supabase'

/** How a request describes the screen asking, e.g. "Chrome on Windows". */
export function deviceLabel() {
  const ua = navigator.userAgent
  const browser = /SpindleSpeaker/.test(ua)
    ? 'Spindle Speaker'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /OPR\//.test(ua)
        ? 'Opera'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'A browser'
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1
      ? 'iPad'
      : /Android/.test(ua)
        ? /Mobile/.test(ua)
          ? 'Android phone'
          : 'Android tablet'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : ''
  if (browser === 'Spindle Speaker') return 'Spindle Speaker (tablet)'
  return os ? `${browser} on ${os}` : browser
}

export interface QrRequest {
  id: string
  secret: string
  /** What the code holds: opening it on a phone goes straight to the approve screen. */
  url: string
  expires: number
}

const LINK = /#\/link\/([0-9a-f-]{36})/i

/** The request id inside a scanned code (or a pasted link). */
export const idFromCode = (text: string) => text.match(LINK)?.[1] ?? (/^[0-9a-f-]{36}$/i.test(text.trim()) ? text.trim() : null)

export async function startQr(): Promise<QrRequest> {
  if (!supabase) throw new Error('Spindle’s server isn’t set up here.')
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const secret = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  const { data, error } = await supabase.rpc('qr_start', { p_secret: secret, p_device: deviceLabel() })
  if (error) throw error
  const id = data as string
  const url = `${location.origin}${at('')}#/link/${id}`
  return { id, secret, url, expires: Date.now() + 170_000 }
}

export type QrState = 'waiting' | 'approved' | 'expired' | 'missing' | 'used'

/** Checks the request; once approved, signs this screen in and returns 'approved'. */
export async function pollQr(req: QrRequest): Promise<QrState> {
  if (!supabase) return 'missing'
  const { data, error } = await supabase.rpc('qr_poll', { p_id: req.id, p_secret: req.secret })
  if (error) throw error
  const r = data as { status: QrState; token_hash?: string }
  if (r.status === 'approved' && r.token_hash) {
    const { error: e } = await supabase.auth.verifyOtp({ token_hash: r.token_hash, type: 'magiclink' })
    if (e) throw e
  }
  return r.status
}

/** On the phone: what's asking to sign in, before approving. */
export async function peekQr(id: string): Promise<{ device: string; expired: boolean } | null> {
  if (!supabase) return null
  const { data } = await supabase.rpc('qr_peek', { p_id: id })
  return (data as { device: string; expired: boolean } | null) ?? null
}

/** On the phone: sign that screen in to this account. */
export async function approveQr(id: string) {
  if (!supabase) throw new Error('Spindle’s server isn’t set up here.')
  const { error } = await supabase.functions.invoke('qr-login', { body: { id } })
  if (error) {
    const res = (error as { context?: Response }).context
    const msg = res ? await res.json().then((j) => j?.error as string | undefined).catch(() => undefined) : undefined
    throw new Error(msg || 'Couldn’t sign that screen in. Try again.')
  }
}
