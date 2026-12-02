// Spindle testers.
//   {action:'status'}            Are sign-ups open? (email set up, spots left)
//   {action:'signup', name, email, website}
//       Makes an ID account (<id>@spindle.family) and emails the ID and password.
//       `website` is a hidden field only bots fill in.
//   {action:'cleanup'}           Run daily by pg_cron (supabase/schema.sql): removes testers
//       unused for 14 days, emailing each one. Safe to call any time: it only does what's due.
// Limits keep a public form from being used to spam people or fill the free email quota.
import { admin, cors, json } from '../_shared/common.ts'
import { deactivatedEmail, emailReady, send, welcomeEmail } from '../_shared/email.ts'

const CAP = 100 // testers at once (also in public.spindle_stats)
const PER_DAY = 25 // new testers a day
const PER_IP = 15 // sign-up tries per network a day (hostels and colleges share one address)
const IDLE_DAYS = 14

const SENT = 'Check your inbox: your tester ID is on its way. (Already a tester? Look for your first welcome email.)'

function randomFrom(chars: string, n: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(n))
  return [...bytes].map((x) => chars[x % chars.length]).join('')
}
// No look-alike letters (l/1, o/0), so it's easy to type from the email.
const password = () => [0, 1, 2].map(() => randomFrom('abcdefghjkmnpqrstuvwxyz23456789', 4)).join('-')
const loginFor = (name: string) => {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'tester'
  return `${slug}-${randomFrom('0123456789', 4)}`
}

async function status() {
  const db = admin()
  const { count } = await db.from('testers').select('user_id', { count: 'exact', head: true })
  const full = (count ?? 0) >= CAP
  return { open: emailReady() && !full, full, testers: count ?? 0, cap: CAP }
}

async function signup(req: Request, body: Record<string, unknown>) {
  const name = String(body.name ?? '').trim().replace(/\s+/g, ' ')
  const email = String(body.email ?? '').trim().toLowerCase()
  // A bot filled in the hidden field: pretend it worked.
  if (String(body.website ?? '')) return json(req, { ok: true, message: SENT })
  if (name.length < 1 || name.length > 40) return json(req, { error: 'Tell us your name (up to 40 letters).' }, 400)
  // Just a name: it goes into an email sent to whatever address is typed, so no links or numbers.
  if (!/^[\p{L}\p{M}' -]+$/u.test(name)) return json(req, { error: 'Use just your name: letters and spaces.' }, 400)
  if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(req, { error: 'That email doesn’t look right.' }, 400)
  if (email.endsWith('@spindle.family')) return json(req, { error: 'Use your own email address.' }, 400)
  if (!emailReady()) return json(req, { error: 'Tester sign-ups open very soon. Check back in a little while.' }, 503)

  const db = admin()
  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null
  const dayAgo = new Date(Date.now() - 86400_000).toISOString()

  const [{ count: byIp }, { count: today }, { count: total }, { data: existing }] = await Promise.all([
    db.from('tester_requests').select('id', { count: 'exact', head: true }).eq('ip', ip ?? '').gte('at', dayAgo),
    db.from('testers').select('user_id', { count: 'exact', head: true }).gte('created_at', dayAgo),
    db.from('testers').select('user_id', { count: 'exact', head: true }),
    db.from('testers').select('user_id').eq('email', email).maybeSingle(),
  ])
  await db.from('tester_requests').insert({ ip, email })
  if (ip && (byIp ?? 0) >= PER_IP) return json(req, { error: 'Too many tries from this network today. Try again tomorrow.' }, 429)
  if ((total ?? 0) >= CAP) return json(req, { error: 'All tester spots are taken right now. Check back soon.' }, 409)
  if ((today ?? 0) >= PER_DAY) return json(req, { error: 'Today’s tester spots are gone. Try again tomorrow.' }, 429)
  // Already a tester: say the same thing, and don't email them again.
  if (existing) return json(req, { ok: true, message: SENT })

  // A fresh ID (retry on the rare clash).
  let login = ''
  for (let i = 0; i < 5 && !login; i++) {
    const candidate = loginFor(name)
    const { data } = await db.from('testers').select('user_id').eq('login', candidate).maybeSingle()
    if (!data) login = candidate
  }
  if (!login) return json(req, { error: 'Something went wrong. Try again.' }, 500)

  const pass = password()
  const { data: made, error } = await db.auth.admin.createUser({
    email: `${login}@spindle.family`,
    password: pass,
    email_confirm: true,
    user_metadata: { name },
  })
  if (error || !made.user) return json(req, { error: 'Couldn’t make your tester ID. Try again.' }, 500)
  const id = made.user.id

  const { error: rowError } = await db.from('testers').insert({ user_id: id, login, name, email })
  if (rowError) {
    await db.auth.admin.deleteUser(id)
    return json(req, { error: 'Couldn’t make your tester ID. Try again.' }, 500)
  }

  try {
    await send(email, welcomeEmail(name, login, pass))
  } catch (e) {
    // Nobody got the password: don't leave an account behind.
    console.error('welcome email', e)
    await db.auth.admin.deleteUser(id)
    return json(req, { error: 'We couldn’t send your welcome email. Check the address and try again.' }, 502)
  }
  return json(req, { ok: true, message: SENT })
}

async function cleanup(req: Request) {
  const db = admin()
  const cutoff = new Date(Date.now() - IDLE_DAYS * 86400_000).toISOString()
  // Only rows in public.testers: family accounts and the owner's can never be picked.
  const { data: idle } = await db.from('testers').select('user_id, login, name, email').lt('last_active', cutoff).limit(50)
  let removed = 0
  for (const t of idle ?? []) {
    try {
      await send(t.email, deactivatedEmail(t.name, t.login))
    } catch (e) {
      // Keep them until the email goes through (tried again tomorrow).
      console.error('removal email', t.login, e)
      continue
    }
    const { error } = await db.auth.admin.deleteUser(t.user_id)
    if (!error) removed++
  }
  await db.from('tester_requests').delete().lt('at', new Date(Date.now() - 30 * 86400_000).toISOString())
  return json(req, { removed, checked: idle?.length ?? 0 })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) })
  if (req.method !== 'POST') return json(req, { error: 'Use POST.' }, 405)
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  try {
    if (body.action === 'status') return json(req, await status())
    if (body.action === 'signup') return await signup(req, body)
    if (body.action === 'cleanup') return await cleanup(req)
    return json(req, { error: 'Unknown action.' }, 400)
  } catch (e) {
    console.error(e)
    return json(req, { error: 'Something went wrong. Try again.' }, 500)
  }
})
