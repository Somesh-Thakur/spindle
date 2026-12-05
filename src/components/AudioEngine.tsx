import { useEffect, useRef } from 'react'
import { findInstrumentals, findVideos } from '../api/youtube'
import { audio, ensureAudioGraph, needsAudioGraph, setVocalLevel } from '../lib/audio'
import { extractPalette } from '../lib/color'
import { offlineUrl } from '../lib/offline'
import { currentTime, getMode, seekTo, setMode, totalTime, type Mode } from '../lib/engine'
import { trackArt } from '../lib/format'
import type { Track } from '../lib/types'
import { isInline, rebuildPlayer, YT_STATE, yt, ytPlayer } from '../lib/yt'
import { DEFAULT_PALETTE, useCurrent, usePlayer } from '../store/player'
import { toast } from './Toast'
import { applyVolume } from '../lib/fade'
import { jamGate } from '../lib/jamGate'
import { useConnect } from '../lib/connectState'

const st = usePlayer.setState
const get = usePlayer.getState

// Candidate video IDs for the current track, tried in order if one won't embed.
let candidates: string[] = []
let loadToken = 0
// Which lookup source the current candidates came from (see findVideos).
let searchDepth = 0
// Karaoke: YouTube songs swap between the original upload and an instrumental one.
let originalId = ''
let variant: 'original' | 'instrumental' = 'original'
let instCandidates: string[] = []
// Where a swap should resume. Retries after an embed error can't ask the failed video.
let resumeAt = 0

const wantsInstrumental = () => get().karaoke && get().vocals < 0.5

function switchMode(m: Mode, fullLength: boolean) {
  setMode(m)
  st({ mode: m, fullLength })
}

function playAudio(t: Track, autoplay: boolean, fullLength: boolean) {
  yt.get()?.stopVideo?.()
  switchMode('audio', fullLength)
  audio.src = t.streamUrl
  st({ duration: t.preview ? 30 : t.duration, buffering: autoplay })
  if (autoplay) startAudio()
}

function startAudio() {
  if (needsAudioGraph(get().karaoke)) ensureAudioGraph()
  audio.play().catch((err) => {
    if (err?.name === 'NotAllowedError') st({ isPlaying: false })
  })
}

async function playVideo(id: string, autoplay: boolean, start = 0) {
  audio.pause()
  audio.removeAttribute('src')
  switchMode('yt', true)
  st({ videoStarted: false })
  const p = await ytPlayer(ytListener)
  const opts = { videoId: id, startSeconds: start }
  if (autoplay) p.loadVideoById(opts)
  else p.cueVideoById(opts)
}

/**
 * Background mode (iPhone): carry on the current song in iPhone's own video
 * player, from the same spot, so it can float and keep playing after you leave.
 */
export async function enterBackgroundMode() {
  if (getMode() !== 'yt' || !isInline() || switching) return false
  const id = yt.get()?.getVideoData?.()?.video_id as string | undefined
  if (!id) return false
  const at = currentTime()
  switching = true
  try {
    // iPhone opens its own player only when the video itself is tapped, so the
    // song waits, paused, in a panel with YouTube's play button.
    yt.get()?.pauseVideo?.()
    st({ videoStarted: false, buffering: false, isPlaying: false })
    const p = await rebuildPlayer(false, bgPanel())
    p?.cueVideoById({ videoId: id, startSeconds: at })
  } finally {
    switching = false
  }
  return true
}

let switching = false

/** The panel that holds the video while background mode waits for a tap. */
function bgPanel() {
  document.querySelector('.bg-mode')?.remove()
  const panel = document.createElement('div')
  panel.className = 'bg-mode'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', 'Background mode')
  const box = document.createElement('div')
  box.className = 'bg-mode-box'
  const title = document.createElement('p')
  title.className = 'bg-mode-title'
  title.textContent = 'Tap the video to start'
  const hint = document.createElement('p')
  hint.className = 'bg-mode-hint'
  hint.textContent = 'It opens in iPhone’s player. Swipe home and it keeps playing in a small window, even with the screen off.'
  const frame = document.createElement('div')
  frame.className = 'bg-mode-frame'
  const cancel = document.createElement('button')
  cancel.className = 'bg-mode-cancel'
  cancel.textContent = 'Cancel'
  cancel.onclick = () => void leaveBackgroundMode()
  box.append(title, hint, frame, cancel)
  panel.append(box)
  document.body.append(panel)
  return frame
}

/**
 * Back from background mode: the normal player again, same song, same spot.
 * It comes back paused: a new player can't always start without a tap, and a
 * paused song is better than one stuck loading.
 */
async function leaveBackgroundMode(fallbackAt?: number) {
  if (isInline() || switching) return
  const id = yt.get()?.getVideoData?.()?.video_id as string | undefined
  const at = currentTime() || fallbackAt || 0
  switching = true
  try {
    st({ videoStarted: false, buffering: false, isPlaying: false })
    const p = await rebuildPlayer(true)
    document.querySelector('.bg-mode')?.remove()
    if (id && getMode() === 'yt') p?.cueVideoById({ videoId: id, startSeconds: at })
  } finally {
    switching = false
  }
}

// Coming back to Spindle ends background mode.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !isInline()) setTimeout(() => void leaveBackgroundMode(), 400)
})

/** Swap the current YouTube song to (or from) its instrumental, keeping the position. */
async function setVariant(inst: boolean, start = currentTime()) {
  const t = get().current()
  if (!t) return
  resumeAt = start
  const token = loadToken
  if (!inst) {
    variant = 'original'
    st({ instrumental: 'off' })
    if (originalId) playVideo(originalId, get().isPlaying, start)
    return
  }
  st({ instrumental: 'loading' })
  const ids = await findInstrumentals(t)
  if (token !== loadToken) return
  if (!ids.length) {
    // Vocals stay off as the setting, so the next song tries again on its own.
    st({ instrumental: 'missing' })
    toast('No karaoke version of this song, so it plays with vocals. The next one tries again.')
    if (getMode() !== 'yt' && originalId) playVideo(originalId, get().isPlaying, start)
    return
  }
  variant = 'instrumental'
  instCandidates = ids
  st({ instrumental: 'on' })
  playVideo(ids[0], get().isPlaying, start)
}

/** No internet and this song isn't saved on the device. */
function offlineSkip() {
  st({ resolving: false, buffering: false, isPlaying: false })
  toast("You're offline. Songs you've downloaded still play.")
}

/** Fallback when no video exists or none of them will embed. */
function fallBack(t: Track) {
  candidates = []
  if (t.source === 'itunes') {
    toast("Couldn't find the full song. Playing a 30-second preview.")
    playAudio(t, get().isPlaying, false)
  } else {
    toast("This track couldn't be played. Skipping to the next one.")
    setTimeout(() => get().next(true), 600)
  }
}

const ytListener = {
  onReady: () => {
    const s = get()
    applyVolume()
    if (s.muted) yt.get()?.mute()
  },
  onState: (state: number) => {
    if (getMode() !== 'yt') return
    if (state === YT_STATE.ENDED) get().next(true)
    else if (state === YT_STATE.PLAYING) {
      st({ buffering: false, isPlaying: true, videoStarted: true, duration: totalTime(get().duration) })
      // Background mode started: the panel steps aside (the video must stay on the page).
      if (!isInline()) document.querySelector('.bg-mode')?.classList.add('is-live')
      // Remember the video that worked; it syncs, so every device starts this song without searching.
      const t = get().current()
      if (t && !t.videoId && variant === 'original' && originalId && get().ytMatches[t.id] !== originalId) {
        st({ ytMatches: { ...get().ytMatches, [t.id]: originalId } })
      }
    }
    else if (state === YT_STATE.BUFFERING) st({ buffering: true })
    else if (state === YT_STATE.PAUSED) {
      // Only a pause of the song that's actually playing means "the listener paused".
      // Switching songs pauses the old video first; that must not stop the new one.
      if (get().resolving || !get().videoStarted) return
      st({ buffering: false, isPlaying: false })
      // Closing iPhone's own player without leaving Spindle: back to the normal one.
      if (!isInline() && document.visibilityState === 'visible') void leaveBackgroundMode()
    }
  },
  onError: () => {
    if (getMode() !== 'yt') return
    if (variant === 'instrumental') {
      instCandidates.shift()
      if (instCandidates[0]) return playVideo(instCandidates[0], true, resumeAt)
      variant = 'original'
      st({ instrumental: 'missing' })
      toast("The karaoke version won't play here, so this one plays with vocals.")
      if (originalId) playVideo(originalId, true, resumeAt)
      return
    }
    candidates.shift()
    const t = get().current()
    if (!t) return
    if (candidates[0]) return playVideo((originalId = candidates[0]), get().isPlaying)
    // Every match refused to embed (some labels block it). Try the next search source.
    if (searchDepth < 2) {
      searchDepth++
      const token = loadToken
      findVideos(t, searchDepth).then((ids) => {
        if (token !== loadToken) return
        candidates = ids
        if (ids[0]) playVideo((originalId = ids[0]), get().isPlaying)
        else fallBack(t)
      })
    } else fallBack(t)
  },
}

/** Bridges the store and the two playback backends. Renders nothing. */
export function AudioEngine() {
  const track = useCurrent()
  const isPlaying = usePlayer((s) => s.isPlaying)
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  const replayNonce = usePlayer((s) => s.replayNonce)
  const loadedId = useRef<string>()

  // Pick a source whenever the track changes.
  useEffect(() => {
    if (!track) {
      audio.removeAttribute('src')
      switchMode('none', false)
      return
    }
    if (loadedId.current === track.id) return
    loadedId.current = track.id
    const token = ++loadToken
    st({ currentTime: 0, duration: track.duration, lyricOffset: 0 })

    if (track.source === 'audius') {
      // Saved for offline: play the copy on this device.
      offlineUrl(track.id).then((local) => {
        if (token !== loadToken) return
        if (local) playAudio({ ...track, streamUrl: local }, get().isPlaying, true)
        else if (!navigator.onLine) offlineSkip()
        else playAudio(track, get().isPlaying, true)
      })
      return
    }
    if (!navigator.onLine) return offlineSkip()
    st({ resolving: true, buffering: get().isPlaying, instrumental: 'off' })
    yt.get()?.pauseVideo?.()
    audio.pause()
    searchDepth = 0
    variant = 'original'
    // Songs found on YouTube Music already know their video, and songs played before remember theirs.
    const known = track.videoId ?? get().ytMatches[track.id]
    ;(known ? Promise.resolve([known]) : findVideos(track)).then((ids) => {
      if (token !== loadToken) return
      st({ resolving: false })
      candidates = ids
      originalId = ids[0] ?? ''
      if (!ids[0]) fallBack(track)
      else if (wantsInstrumental()) setVariant(true, 0)
      else playVideo(ids[0], get().isPlaying)
    })
    // With a remembered match, look up the alternatives quietly in case that video won't play.
    if (known && !track.videoId) {
      findVideos(track).then((more) => {
        if (token !== loadToken) return
        for (const id of more) if (!candidates.includes(id)) candidates.push(id)
      })
    }
  }, [track])

  // Karaoke vocals: live processing for direct audio, instrumental swap for YouTube.
  const karaoke = usePlayer((s) => s.karaoke)
  const vocals = usePlayer((s) => s.vocals)
  const mode = usePlayer((s) => s.mode)
  const resolving = usePlayer((s) => s.resolving)
  useEffect(() => {
    if (mode === 'audio') setVocalLevel(karaoke ? vocals : 1)
    else setVocalLevel(1)
    if (mode !== 'yt' || resolving) return
    const want = wantsInstrumental()
    const inst = get().instrumental
    // 'missing' is for this song only: a new song resets it to 'off' and tries again.
    if (want !== (variant === 'instrumental') && inst !== 'loading' && !(want && inst === 'missing')) setVariant(want)
  }, [karaoke, vocals, mode, resolving])

  useEffect(() => {
    if (!track || get().resolving) return
    const m = getMode()
    if (m === 'yt') {
      const p = yt.get()
      if (!p?.getPlayerState) return
      const s = p.getPlayerState()
      if (isPlaying && s !== YT_STATE.PLAYING && s !== YT_STATE.BUFFERING) p.playVideo()
      if (!isPlaying && s === YT_STATE.PLAYING) p.pauseVideo()
    } else if (m === 'audio') {
      if (isPlaying) startAudio()
      else audio.pause()
    }
  }, [isPlaying, track])

  useEffect(() => {
    if (!replayNonce) return
    seekTo(0)
    if (get().isPlaying) getMode() === 'yt' ? yt.get()?.playVideo() : startAudio()
  }, [replayNonce])

  useEffect(() => {
    // Volume times the fade between songs (lib/fade.ts).
    applyVolume()
    audio.muted = muted
    const p = yt.get()
    if (p?.setVolume) muted ? p.mute() : p.unMute()
  }, [volume, muted])

  // Ambient palette from artwork.
  useEffect(() => {
    let alive = true
    if (!track) {
      st({ palette: DEFAULT_PALETTE })
      return
    }
    extractPalette(trackArt(track, 100)).then((p) => alive && st({ palette: p }))
    return () => {
      alive = false
    }
  }, [track?.id])

  // The embed has no timeupdate event, so poll it.
  useEffect(() => {
    const id = setInterval(() => {
      if (getMode() === 'yt') st({ currentTime: currentTime() })
    }, 250)
    return () => clearInterval(id)
  }, [])

  // <audio> events → store.
  useEffect(() => {
    const onTime = () => getMode() === 'audio' && st({ currentTime: audio.currentTime })
    const onMeta = () => isFinite(audio.duration) && st({ duration: audio.duration })
    const onEnd = () => get().next(true)
    const onWait = () => st({ buffering: true })
    const onPlaying = () => st({ buffering: false })
    const onPause = () => {
      if (get().resolving) return // switching songs, not a listener pause
      if (!audio.ended && get().isPlaying && audio.paused && audio.readyState > 2 && getMode() === 'audio') st({ isPlaying: false })
    }
    const onError = () => {
      if (!audio.src || getMode() !== 'audio') return
      st({ buffering: false })
      toast("This track couldn't be played. Skipping to the next one.")
      setTimeout(() => get().next(true), 600)
    }
    const events: [string, () => void][] = [
      ['timeupdate', onTime],
      ['loadedmetadata', onMeta],
      ['ended', onEnd],
      ['waiting', onWait],
      ['playing', onPlaying],
      ['canplay', onPlaying],
      ['pause', onPause],
      ['error', onError],
    ]
    events.forEach(([e, f]) => audio.addEventListener(e, f))
    return () => events.forEach(([e, f]) => audio.removeEventListener(e, f))
  }, [])

  // Media Session: lock screen, hardware keys, OS media overlay.
  useEffect(() => {
    if (!('mediaSession' in navigator) || !track) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: [256, 512].map((s) => ({ src: trackArt(track, s), sizes: `${s}x${s}`, type: 'image/jpeg' })),
    })
    navigator.mediaSession.setActionHandler('play', () => get().setPlaying(true))
    navigator.mediaSession.setActionHandler('pause', () => get().setPlaying(false))
    navigator.mediaSession.setActionHandler('nexttrack', () => get().next())
    navigator.mediaSession.setActionHandler('previoustrack', () => get().prev())
    navigator.mediaSession.setActionHandler('seekto', (d) => d.seekTime != null && seek(d.seekTime))
    navigator.mediaSession.setActionHandler('seekbackward', (d) => seek(currentTime() - (d.seekOffset ?? 10)))
    navigator.mediaSession.setActionHandler('seekforward', (d) => seek(currentTime() + (d.seekOffset ?? 10)))
  }, [track?.id])

  // Lock-screen scrubber and play state. Position is refreshed every few seconds;
  // the OS moves the bar in between from the playback rate.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.playbackState = track ? (isPlaying ? 'playing' : 'paused') : 'none'
    const update = () => {
      const d = totalTime(get().duration)
      const p = Math.min(currentTime(), d)
      if (!track || !(d > 0) || !isFinite(p)) return
      try {
        navigator.mediaSession.setPositionState({ duration: d, position: Math.max(0, p), playbackRate: isPlaying ? 1 : 0 })
      } catch {
        /* not supported here */
      }
    }
    update()
    if (!isPlaying) return
    const id = setInterval(update, 5000)
    return () => clearInterval(id)
  }, [isPlaying, track?.id, replayNonce])

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, select, [contenteditable]')) return
      const s = get()
      if (e.code === 'Space') {
        e.preventDefault()
        s.toggle()
      } else if (e.key === 'ArrowRight' && e.shiftKey) s.next()
      else if (e.key === 'ArrowLeft' && e.shiftKey) s.prev()
      else if (e.key === 'ArrowRight') seek(currentTime() + 5)
      else if (e.key === 'ArrowLeft') seek(currentTime() - 5)
      else if (e.key === 'ArrowUp') (e.preventDefault(), s.setVolume(s.volume + 0.05))
      else if (e.key === 'ArrowDown') (e.preventDefault(), s.setVolume(s.volume - 0.05))
      else if (e.key.toLowerCase() === 'm') s.toggleMute()
      else if (e.key.toLowerCase() === 'f' && s.current()) s.setFull(!s.fullOpen)
      else if (e.key === 'Escape' && s.fullOpen) s.setFull(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return null
}

export function seek(sec: number) {
  // The remote for another device: that one seeks.
  const remote = useConnect.getState()
  if (remote.target) return remote.remoteSeek?.(Math.max(0, sec))
  const d = totalTime(get().duration)
  const t = Math.max(0, Math.min(d - 0.5, sec))
  seekTo(t)
  st({ currentTime: t })
  jamGate.seeked(t)
}
