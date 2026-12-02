// Shared by Spindle's edge functions: who may call them from a browser, and an admin client.
import { createClient } from 'npm:@supabase/supabase-js@2'

const ORIGINS = [
  'https://someshthakur.tech',
  'https://www.someshthakur.tech',
  'https://somesh-thakur.github.io',
  'https://spindle.someshthakur.tech',
  'https://spindle-bice.vercel.app',
  'http://localhost:5173',
  'http://localhost:5189',
]

export function cors(req: Request) {
  const origin = req.headers.get('origin') ?? ''
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

export const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })

const serviceKey = () => {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (legacy) return legacy
  try {
    return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default as string
  } catch {
    return ''
  }
}

/** Full-access client: only ever used inside these functions. */
export const admin = () => createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } })

/** The signed-in caller, from the Authorization header (null when signed out or invalid). */
export async function caller(req: Request) {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!jwt || jwt.startsWith('sb_')) return null
  const { data } = await admin().auth.getUser(jwt)
  return data.user ?? null
}
