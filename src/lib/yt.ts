// Thin wrapper around YouTube's official IFrame Player API.

declare global {
  interface Window {
    YT?: any
    onYouTubeIframeAPIReady?: () => void
  }
}

export const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const

type Listener = { onState: (s: number) => void; onError: (code: number) => void; onReady: () => void }

let ready: Promise<any> | null = null
let player: any = null

function loadApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  return new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      prev?.()
      resolve(window.YT)
    }
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    document.head.appendChild(s)
  })
}

/**
 * Background mode (iPhone): the player is rebuilt so the video plays in
 * iPhone's own full-screen player (playsinline 0). From there, going to the home
 * screen turns it into a floating window that keeps playing, even with the
 * screen off. The page can't do this to the normal player: it lives in
 * YouTube's frame. Back in the app, the normal player returns.
 */
let inline = true
let lastListener: Listener | null = null

/**
 * Rebuild the player, inline or in iPhone's own player. Resolves with the new
 * player. `host` is where it goes (the video dock by default): iPhone only opens
 * its own player when the video itself is tapped, so background mode puts it
 * somewhere it can be seen and tapped.
 */
export async function rebuildPlayer(asInline: boolean, host?: Element | null) {
  if (!lastListener) return null
  inline = asInline
  try {
    player?.destroy?.()
  } catch {
    /* already gone */
  }
  player = null
  ready = null
  // YouTube swapped our placeholder for its iframe; destroy() took that away.
  document.getElementById('yt-player')?.remove()
  const slot = document.createElement('div')
  slot.id = 'yt-player'
  ;(host ?? document.querySelector('.vdock-frame'))?.append(slot)
  return ytPlayer(lastListener)
}

export const isInline = () => inline

/** Creates the single player inside `#yt-player` (rendered by VideoDock). */
export function ytPlayer(listener: Listener): Promise<any> {
  lastListener = listener
  ready ??= loadApi().then(
    (YT) =>
      new Promise((resolve) => {
        player = new YT.Player('yt-player', {
          // The normal YouTube player (not privacy mode), so a listener signed in to
          // YouTube Premium in this browser gets their Premium: no ads.
          host: 'https://www.youtube.com',
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 1, controls: inline ? 0 : 1, disablekb: inline ? 1 : 0, modestbranding: 1, playsinline: inline ? 1 : 0, rel: 0, iv_load_policy: 3, fs: inline ? 0 : 1 },
          events: {
            onReady: () => {
              listener.onReady()
              resolve(player)
            },
            onStateChange: (e: any) => listener.onState(e.data),
            onError: (e: any) => listener.onError(e.data),
          },
        })
      }),
  )
  return ready
}

export const yt = {
  get: () => player,
  time: (): number => player?.getCurrentTime?.() ?? 0,
  duration: (): number => player?.getDuration?.() ?? 0,
}
