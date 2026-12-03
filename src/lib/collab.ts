// Shared playlists: built together with friends (supabase/schema.sql → Shared
// playlists). They live on the server, not in the synced library, so everyone
// sees one copy; open ones update live as members add, move or note songs.
import { create } from 'zustand'
import type { Playlist } from '../store/player'
import { usePlayer } from '../store/player'
import { supabase } from './supabase'
import { useAccount } from './sync'
import type { Track } from './types'

export interface Member {
  user_id: string
  name: string
}

export interface CollabSummary {
  id: string
  name: string
  owner: string
  members: Member[]
  count: number
  arts: string[]
  updated_at: string
}

export interface CollabItem {
  track: Track
  position: number
  added_by: string | null
  added_at: string
  note: string | null
  note_by: string | null
}

export interface Collab {
  id: string
  name: string
  owner: string
  updated_at: string
  members: Member[]
  items: CollabItem[]
}

export const useCollabs = create<{ list: CollabSummary[] | null }>(() => ({ list: null }))

async function rpc<T>(fn: string, args?: object): Promise<T> {
  if (!supabase) throw new Error('Spindle’s server isn’t set up here.')
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message || 'Something went wrong. Try again.')
  return data as T
}

/** Only what's needed to show and play a song (keeps rows small). */
export function slimTrack(t: Track): Track {
  const { id, source, title, artist, artistId, album, albumId, art, duration, streamUrl, videoId, preview } = t
  return { id, source, title, artist, artistId, album, albumId, art, duration, streamUrl: streamUrl.length < 800 ? streamUrl : '', videoId, preview }
}

export async function loadCollabs() {
  if (!supabase || useAccount.getState().status !== 'in') return
  try {
    useCollabs.setState({ list: (await rpc<CollabSummary[]>('my_collabs')) ?? [] })
  } catch {
    /* keep what's shown */
  }
}

const changed = <T>(p: Promise<T>) => p.finally(() => void loadCollabs())

export const getCollab = (id: string) => rpc<Collab | null>('collab_get', { p_id: id })

export const createCollab = (name: string, tracks: Track[] = [], friends: string[] = []) =>
  changed(rpc<string>('collab_create', { p_name: name, p_tracks: fit(tracks), p_friends: friends }))

/** Songs ready to send: slimmed, and any that are still too big for a row left out. */
const fit = (tracks: Track[]) => tracks.map(slimTrack).filter((t) => JSON.stringify(t).length <= 2400)

export const addToCollab = (id: string, tracks: Track[]) => changed(rpc<number>('collab_add', { p_id: id, p_tracks: fit(tracks) }))
export const removeFromCollab = (id: string, trackId: string) => rpc('collab_remove', { p_id: id, p_track: trackId })
export const moveInCollab = (id: string, trackId: string, position: number) => rpc('collab_move', { p_id: id, p_track: trackId, p_position: position })
export const noteInCollab = (id: string, trackId: string, note: string) => rpc('collab_note', { p_id: id, p_track: trackId, p_note: note })
export const renameCollab = (id: string, name: string) => changed(rpc('collab_rename', { p_id: id, p_name: name }))
export const inviteToCollab = (id: string, friend: string) => changed(rpc('collab_invite', { p_id: id, p_friend: friend }))
export const leaveCollab = (id: string) => changed(rpc('collab_leave', { p_id: id }))
export const kickFromCollab = (id: string, user: string) => rpc('collab_kick', { p_id: id, p_user: user })
export const deleteCollab = (id: string) => changed(rpc('collab_delete', { p_id: id }))

/**
 * Turn one of your playlists into a shared one. The songs are copied to the
 * server first; the local playlist is removed only once that worked.
 */
export async function shareLocalPlaylist(p: Playlist, friends: string[]) {
  const id = await createCollab(p.name, p.tracks, friends)
  usePlayer.getState().deletePlaylist(p.id)
  return id
}

/**
 * The position for a song moved to `index` in `order` (the list after the move):
 * halfway between its new neighbours, so only that one song changes.
 */
export function positionAt(order: CollabItem[], index: number) {
  const before = order[index - 1]?.position
  const after = order[index + 1]?.position
  if (before === undefined && after === undefined) return 1
  if (before === undefined) return after! - 1
  if (after === undefined) return before + 1
  return (before + after) / 2
}

/** Call `onChange` whenever anyone changes this playlist. Returns a stop function. */
export function watchCollab(id: string, onChange: () => void) {
  if (!supabase) return () => {}
  let t: ReturnType<typeof setTimeout> | undefined
  const soon = () => {
    clearTimeout(t)
    t = setTimeout(onChange, 300)
  }
  const ch = supabase
    .channel(`collab:${id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shared_playlist_items', filter: `playlist_id=eq.${id}` }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shared_playlists', filter: `id=eq.${id}` }, soon)
    .subscribe()
  return () => {
    clearTimeout(t)
    void supabase!.removeChannel(ch)
  }
}

if (supabase) {
  let was = ''
  useAccount.subscribe((a) => {
    const uid = a.status === 'in' ? (a.user?.id ?? '') : ''
    if (uid === was) return
    was = uid
    if (uid) void loadCollabs()
    else useCollabs.setState({ list: null })
  })
}
