// Testers: the public sign-up on the landing page, the numbers it shows, and the
// activity ping that keeps a tester's ID from expiring (supabase/functions/testers,
// public.touch in supabase/schema.sql).
import { supabase } from './supabase'
import { useAccount } from './sync'

export interface SpindleStats {
  testers: number
  testers_active_week: number
  tester_cap: number
  plays_week: number
  listeners_week: number
}

export interface TesterStatus {
  open: boolean
  full: boolean
  testers: number
  cap: number
}

/** The function's own message when it refuses (rate limits, bad email…), else a general one. */
async function call<T>(body: object): Promise<T> {
  if (!supabase) throw new Error('Spindle’s server isn’t set up here.')
  const { data, error } = await supabase.functions.invoke('testers', { body })
  if (error) {
    const res = (error as { context?: Response }).context
    const msg = res ? await res.json().then((j) => j?.error as string | undefined).catch(() => undefined) : undefined
    throw new Error(msg || 'Couldn’t reach Spindle. Check your connection and try again.')
  }
  return data as T
}

export async function spindleStats(): Promise<SpindleStats> {
  if (!supabase) throw new Error('offline')
  const { data, error } = await supabase.rpc('spindle_stats')
  if (error) throw error
  return data as SpindleStats
}

export const testerStatus = () => call<TesterStatus>({ action: 'status' })

/** Returns the message to show (the email is on its way). `website` is the hidden bot trap. */
export async function becomeTester(name: string, email: string, website: string) {
  const r = await call<{ ok?: boolean; message?: string }>({ action: 'signup', name, email, website })
  return r.message ?? 'Check your inbox: your tester ID is on its way.'
}

export interface MyTester {
  login: string
  created_at: string
  last_active: string
}

export async function myTester(): Promise<MyTester | null> {
  if (!supabase) return null
  const { data } = await supabase.rpc('my_tester')
  return (data as MyTester[] | null)?.[0] ?? null
}

/** While signed in, tell the server now and then that this account is in use (testers expire after 14 idle days). */
export function startTesterActivity() {
  if (!supabase) return
  const sb = supabase
  let last = 0
  const ping = () => {
    if (useAccount.getState().status !== 'in' || Date.now() - last < 3600_000) return
    last = Date.now()
    void sb.rpc('touch')
  }
  useAccount.subscribe(ping)
  addEventListener('focus', ping)
  setInterval(ping, 3600_000)
  ping()
}
