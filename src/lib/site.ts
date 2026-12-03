// Where Spindle lives: https://spindle.someshthakur.tech, on Vercel, which also runs
// the server jobs (playlist links at /api/import, share previews at /s/<code>).
// The old address, someshthakur.tech/spindle on GitHub Pages, forwards here
// (.github/workflows/pages.yml). Built with BASE "/" and no server origin, so it uses itself.

/** The folder the app is served from: "/spindle/" on GitHub Pages, "/" elsewhere. */
export const BASE = import.meta.env.BASE_URL

/** A file shipped with the app (public/), at the right folder on any host. */
export const at = (path: string) => BASE + path.replace(/^\//, '')

/** Where /api/import and /s/<code> live. */
export const SERVER = (import.meta.env.VITE_SERVER_ORIGIN as string | undefined) || location.origin

/** Where share links point: Spindle's own address on Vercel, which can draw link previews. */
export const SHARE_ORIGIN = import.meta.env.DEV ? SERVER : 'https://spindle.someshthakur.tech'
