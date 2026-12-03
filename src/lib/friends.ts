// Friends: add each other with a one-time invite link or QR code, and see what
// friends are playing if they choose to share it (supabase/schema.sql → Friends).
// Names come from the profile each listener sets; emails are never shown.
import { create } from 'zustand'
import { usePlayer } from '../store/player'
import { SHARE_ORIGIN } from './site'
import { supabase } from './supabase'
import { useAccount } from './sync'
import type { Track } from './types'

export interface Friend {
  user_id: string
  name: string
  since: string
  /** What they're playing or last played, only if they share it. */
  track: Track | null
  playing: boolean
  at: string | null
}

export interface Blocked {
  user_id: string
  name: string
}

export type InviteStatus = 'ok' | 'self' | 'friends' | 'used' | 'expired' | 'blocked' | 'missing'

interface FriendsState {
  friends: Friend[] | null
  blocked: Blocked[]
  /** Whether friends can see what this listener plays (null until known). */
  sharing: boolean | null
  error: string | null
}

export const useFriends = create<FriendsState>(() => ({ friends: null, blocked: [], sharing: null, error: null }))

const db = () => {
  if (!supabase) throw new Error('Spindle’s server isn’t set up here.')
  return supabase
}

async function rpc<T>(fn: string, args?: object): Promise<T> {
  const { data, error } = await db().rpc(fn, args)
  if (error) throw new Error(error.message || 'Something went wrong. Try again.')
  return data as T
}

export const inviteUrl = (code: string) => `${SHARE_ORIGIN}/#/friend/${code}`

export const makeInvite = () => rpc<string>('friend_invite')
export const peekInvite = (code: string) => rpc<{ name?: string; status: InviteStatus }>('friend_peek', { p_code: code })

export async function acceptInvite(code: string) {
  const r = await rpc<{ user_id: string }>('friend_accept', { p_code: code })
  void loadFriends()
  return r
}

export async function loadFriends() {
  if (!supabase || useAccount.getState().status !== 'in') return
  try {
    const [friends, blocked] = await Promise.all([rpc<Friend[]>('my_friends'), rpc<Blocked[]>('my_blocks')])
    useFriends.setState({ friends, blocked, error: null })
  } catch (e) {
    useFriends.setState({ error: (e as Error).message })
  }
}

export async function unfriend(id: string) {
  useFriends.setState((s) => ({ friends: s.friends?.filter((f) => f.user_id !== id) ?? null }))
  await rpc('unfriend', { p_user: id })
  void loadFriends()
}

export async function block(id: string) {
  useFriends.setState((s) => ({ friends: s.friends?.filter((f) => f.user_id !== id) ?? null }))
  await rpc('block_user', { p_user: id })
  void loadFriends()
}

export async function unblock(id: string) {
  await rpc('unblock_user', { p_user: id })
  void loadFriends()
}

// ---------- what you're playing ----------

/** Only what a friend needs to see the song and play it. */
function slim(t: Track): Track {
  const { id, source, title, artist, artistId, album, albumId, art, duration, streamUrl, videoId, preview } = t
  const s = { id, source, title, artist, artistId, album, albumId, art, duration, streamUrl: streamUrl.length < 600 ? streamUrl : '', videoId, preview }
  return JSON.stringify(s).length <= 1900 ? s : { ...s, streamUrl: '', album: undefined }
}

let lastSent = ''
let sentAt = 0
let timer: ReturnType<typeof setTimeout> | undefined

async function report(force = false) {
  const { sharing } = useFriends.getState()
  const user = useAccount.getState().user
  if (!supabase || !user || !sharing) return
  const s = usePlayer.getState()
  const t = s.current()
  const key = `${t?.id ?? ''}|${s.isPlaying}`
  // A heartbeat every 4 minutes while playing keeps "listening now" true.
  if (!force && key === lastSent && !(s.isPlaying && Date.now() - sentAt > 4 * 60_000)) return
  lastSent = key
  sentAt = Date.now()
  // Only ever updates a row that is still shared: if sharing was turned off on
  // another device, this device stops too instead of turning it back on.
  const { data, error } = await supabase
    .from('now_playing')
    .update({ track: t ? slim(t) : null, playing: !!t && s.isPlaying, updated_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .eq('sharing', true)
    .select('user_id')
  if (!error && !data?.length) useFriends.setState({ sharing: false })
}

/** Turn sharing on or off. Off clears the song, so nothing lingers. */
export async function setSharing(on: boolean) {
  const user = useAccount.getState().user
  if (!supabase || !user) return
  const before = useFriends.getState().sharing
  useFriends.setState({ sharing: on })
  const { error } = on
    ? (lastSent = '', await supabase.from('now_playing').upsert({ user_id: user.id, sharing: true, updated_at: new Date().toISOString() }))
    : await supabase.from('now_playing').upsert({ user_id: user.id, sharing: false, track: null, playing: false, updated_at: new Date().toISOString() })
  if (error) {
    useFriends.setState({ sharing: before })
    throw new Error('Couldn’t save that. Check your connection and try again.')
  }
  if (on) void report(true)
}

// ---------- invites opened before signing in ----------

const PENDING = 'spindle:friend-invite'

/** An invite link opened while signed out: kept until after sign-in. */
export function takePendingInvite() {
  try {
    const code = localStorage.getItem(PENDING)
    localStorage.removeItem(PENDING)
    return code
  } catch {
    return null
  }
}

function rememberInvite() {
  const m = location.hash.match(/^#\/friend\/([a-z0-9]{6,32})/i)
  if (m && useAccount.getState().status !== 'in')
    try {
      localStorage.setItem(PENDING, m[1])
    } catch {
      /* private mode */
    }
}

// ---------- start ----------

if (supabase) {
  rememberInvite()
  addEventListener('hashchange', rememberInvite)

  let profileFor = ''
  useAccount.subscribe((a) => {
    const user = a.status === 'in' ? a.user : null
    // The name friends see follows the account name.
    const name = ((user?.user_metadata?.name as string | undefined) ?? '').trim()
    const key = user ? `${user.id}|${name}` : ''
    if (key === profileFor) return
    const newUser = profileFor.split('|')[0] !== (user?.id ?? '')
    profileFor = key
    if (!user) {
      useFriends.setState({ friends: null, blocked: [], sharing: null, error: null })
      return
    }
    void rpc('set_profile', { p_name: name }).catch(() => (profileFor = ''))
    if (newUser)
      void (async () => {
        const { data } = await supabase!.from('now_playing').select('sharing').eq('user_id', user.id).maybeSingle()
        useFriends.setState({ sharing: !!data?.sharing })
        lastSent = ''
        void report()
      })()
  })

  usePlayer.subscribe((s, prev) => {
    if (s.isPlaying === prev.isPlaying && s.pos === prev.pos && s.queue === prev.queue) return
    clearTimeout(timer)
    // Wait a moment so skipping through songs sends only where it lands.
    timer = setTimeout(() => void report(), 2500)
  })
  setInterval(() => void report(), 60_000)
}
