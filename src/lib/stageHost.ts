// The main window's side of the Stage pop-out (stage.html). The pop-out plays
// nothing: it says hello every few seconds, and while it does, this side sends it
// the song, its lyrics (already in Hinglish when the listener prefers that), the
// colours, and the position in the song. Its play/next buttons come back here.
import { lyrics } from '../api/lyrics'
import { currentTime } from './engine'
import { hasIndic, toHinglish } from './hinglish'
import { usePlayer } from '../store/player'
import type { LyricLine } from '../api/lyrics'
import type { StagePalette, StageSong } from '../components/Stage'

export const STAGE_CHANNEL = 'spindle-stage'

export interface StageSongMsg {
  song: StageSong | null
  lines: LyricLine[]
  synced: boolean
  loading: boolean
  palette: StagePalette
}

export interface StageClockMsg {
  time: number
  at: number
  playing: boolean
  offset: number
}

export type StageMsg = { kind: 'song'; data: StageSongMsg } | { kind: 'clock'; data: StageClockMsg }
export type StageCmd = 'hello' | 'toggle' | 'next' | 'prev'

export function startStageHost() {
  if (typeof BroadcastChannel === 'undefined') return
  const ch = new BroadcastChannel(STAGE_CHANNEL)
  let seen = 0 // last hello from a pop-out
  const open = () => Date.now() - seen < 8000

  let songKey = ''
  let msg: StageSongMsg | null = null

  const clock = () => {
    const s = usePlayer.getState()
    ch.postMessage({ kind: 'clock', data: { time: currentTime(), at: Date.now(), playing: s.isPlaying, offset: s.lyricOffset } } satisfies StageMsg)
  }

  const refreshSong = async (force = false) => {
    const s = usePlayer.getState()
    const t = s.current()
    const key = `${t?.id ?? ''}|${s.lyricsNonce}|${s.hinglish}|${s.fullLength}|${s.palette.accent}`
    if (key === songKey && !force) return
    songKey = key
    const palette = { base: s.palette.base, accent: s.palette.accent, glow: s.palette.glow }
    const song = t ? { id: t.id, title: t.title, artist: t.artist, genre: t.genre } : null
    if (!t) {
      msg = { song, lines: [], synced: false, loading: false, palette }
      return ch.postMessage({ kind: 'song', data: msg } satisfies StageMsg)
    }
    ch.postMessage({ kind: 'song', data: { song, lines: [], synced: false, loading: true, palette } } satisfies StageMsg)
    const data = await lyrics(t).catch(() => null)
    if (key !== songKey) return // the song changed while we waited
    const src = data?.lines ?? []
    const hindi = src.some((l) => hasIndic(l.text))
    const lines = hindi && s.hinglish ? src.map((l) => ({ ...l, text: toHinglish(l.text) })) : src
    msg = { song, lines, synced: !!data?.synced && s.fullLength, loading: false, palette }
    ch.postMessage({ kind: 'song', data: msg } satisfies StageMsg)
    clock()
  }

  let wasPlaying = usePlayer.getState().isPlaying
  usePlayer.subscribe((s) => {
    if (!open()) return
    void refreshSong()
    if (s.isPlaying !== wasPlaying) {
      wasPlaying = s.isPlaying
      clock()
    }
  })
  setInterval(() => open() && clock(), 1000)

  // A pop-out says hello every few seconds; `fresh` on its first, when it needs everything.
  ch.onmessage = ({ data }: MessageEvent<{ cmd?: StageCmd; fresh?: boolean }>) => {
    const cmd = data?.cmd
    if (!cmd) return
    const s = usePlayer.getState()
    if (cmd === 'hello') {
      const first = !open()
      seen = Date.now()
      if (first || !msg) void refreshSong(true)
      else if (data.fresh) ch.postMessage({ kind: 'song', data: msg } satisfies StageMsg)
      if (first || data.fresh) clock()
    } else if (cmd === 'toggle') s.toggle()
    else if (cmd === 'next') s.next()
    else if (cmd === 'prev') s.prev()
  }
}
