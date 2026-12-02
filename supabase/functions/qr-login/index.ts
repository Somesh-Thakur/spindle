// QR sign-in, the approving side. A signed-in phone sends the id from a QR code;
// this makes a one-time sign-in token for that phone's account and stores it on the
// request, where only the screen that showed the code (it holds the secret) can
// collect it, through public.qr_poll. Nothing is emailed.
import { admin, caller, cors, json } from '../_shared/common.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) })
  if (req.method !== 'POST') return json(req, { error: 'Use POST.' }, 405)

  const user = await caller(req)
  if (!user?.email) return json(req, { error: 'Sign in on this phone first.' }, 401)

  const { id } = await req.json().catch(() => ({}))
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json(req, { error: 'That code isn’t valid.' }, 400)

  const db = admin()
  const { data: row } = await db.from('qr_logins').select('expires_at, used, approved_by').eq('id', id).maybeSingle()
  if (!row || row.used || row.approved_by || new Date(row.expires_at) < new Date()) return json(req, { error: 'That code has expired. Show a new one and scan again.' }, 410)

  const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email: user.email })
  if (error || !data?.properties?.hashed_token) return json(req, { error: 'Couldn’t sign that screen in. Try again.' }, 500)

  // Only if nobody approved it in the meantime.
  const { data: done } = await db
    .from('qr_logins')
    .update({ approved_by: user.id, token_hash: data.properties.hashed_token })
    .eq('id', id)
    .is('approved_by', null)
    .select('id')
  if (!done?.length) return json(req, { error: 'That code was already used.' }, 409)
  return json(req, { ok: true })
})
