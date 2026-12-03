// The AI playlist maker. A listener describes a playlist in their own words; an AI
// model writes the song list (titles and artists only). The site then finds each
// song itself and drops any it can't find, so a made-up song never reaches anyone.
//
// Several free AI services are tried in order, so one being busy or out of free
// requests doesn't stop it: Gemini (Flash, then Flash-Lite), Groq, OpenRouter's free models, then Cloudflare
// Workers AI. Each is used only when its key is set in the function's secrets
// (GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, CLOUDFLARE_API_TOKEN with
// CLOUDFLARE_ACCOUNT_ID); GEMINI_MODELS and the *_MODEL secrets change the models.
//
// Long playlists are made in rounds: the first reply says how long the playlist
// should be (minutes or songs) and the site asks for more until it's that long.
import { admin, caller, cors, json } from '../_shared/common.ts'

/** AI requests per listener per day (one long playlist takes a few). Admins have no limit. */
const PER_DAY = 40
/** Songs asked for in one reply. More would make replies slow and cut off. */
const PER_ROUND = 60
const MAX_PROMPT = 400
const TIMEOUT_MS = 45_000

interface Provider {
  name: string
  url: string
  key?: string
  model: string
  extra?: Record<string, unknown>
}

// Gemini knows film and regional music best, so two of its models go first (each
// has its own free quota): Flash, then Flash-Lite when Flash is busy.
const GEMINI_MODELS = (Deno.env.get('GEMINI_MODELS') || 'gemini-flash-latest,gemini-flash-lite-latest')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean)

const providers = (): Provider[] =>
  [
    ...GEMINI_MODELS.map((model) => ({
      name: `gemini:${model}`,
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      key: Deno.env.get('GEMINI_API_KEY'),
      model,
      extra: { response_format: { type: 'json_object' } },
    })),
    {
      name: 'groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: Deno.env.get('GROQ_API_KEY'),
      model: Deno.env.get('GROQ_MODEL') || 'openai/gpt-oss-120b',
      extra: {
        response_format: { type: 'json_object' },
        reasoning_effort: 'low',
      },
    },
    {
      name: 'openrouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: Deno.env.get('OPENROUTER_API_KEY'),
      model: Deno.env.get('OPENROUTER_MODEL') || 'openrouter/free',
    },
    {
      name: 'cloudflare',
      url: `https://api.cloudflare.com/client/v4/accounts/${Deno.env.get('CLOUDFLARE_ACCOUNT_ID')}/ai/v1/chat/completions`,
      key: Deno.env.get('CLOUDFLARE_ACCOUNT_ID') ? Deno.env.get('CLOUDFLARE_API_TOKEN') : undefined,
      model: Deno.env.get('CLOUDFLARE_MODEL') || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    },
  ].filter((p) => p.key)

const SYSTEM = `You are Spindle's playlist maker. You write song lists for a music player.
Rules:
- Only real, released songs that you are confident exist. For "artist" list every main singer or artist, comma separated (for film songs, all the singers, e.g. "Arijit Singh, Alka Yagnik").
- Follow the request closely: language, decades, mood, artists, activity.
- If the listener names example songs, include them, but treat them only as examples of the feel: every other song must still match the decades and language they asked for.
- Give each song its original release year.
- Mix well-known songs with a few deeper cuts. No duplicates, no remixes or covers unless asked.
- Order them so the playlist flows (for a trip or workout, think about energy over time).
- If the request is not about music, or asks for anything hateful or sexual involving minors, reply {"error":"not a playlist request"}.
- Reply with JSON only.`

const firstAsk = (prompt: string, taste: string[]) => `Request: ${prompt}
${taste.length ? `The listener's favourite artists, only to guide taste where the request leaves room: ${taste.join(', ')}\n` : ''}
Decide how long the playlist should be. If the request gives a play time, set "minutes" to it. If it gives a number of songs, set "count". Otherwise choose a sensible "count" (usually 25 to 40).
If the request names an era (e.g. "80s and 90s"), set "years" to its first and last year, else null.
Reply as {"name": short catchy playlist name, "description": one sentence, "minutes": number or null, "count": number or null, "years": {"from": number, "to": number} or null, "songs": [{"title": "...", "artist": "...", "year": number}]}.
Give at most ${PER_ROUND} songs in this reply; for a long playlist you'll be asked for more.`

const moreAsk = (prompt: string, have: string[], need: number, years: Years | null) => `Request: ${prompt}
The playlist already has these songs (do not repeat any):
${have.join('\n')}
Give ${need} more songs that fit the same request, continuing the flow.${years ? ` Every new song must be released between ${years.from} and ${years.to}.` : ''}
Reply as {"songs": [{"title": "...", "artist": "...", "year": number}]}.`

interface Song {
  title: string
  artist: string
}

interface Years {
  from: number
  to: number
}

function yearsOf(v: unknown): Years | null {
  const y = v as { from?: unknown; to?: unknown } | null
  const from = Number(y?.from)
  const to = Number(y?.to)
  return from >= 1900 && to >= from && to <= 2100 ? { from, to } : null
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** The JSON object in a reply, even with text or code fences around it. */
function parse(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')

/**
 * The songs in a reply. With an era, songs from outside it are dropped (a year
 * either side is allowed), except ones the listener named themselves.
 */
function songsOf(v: unknown, years: Years | null, prompt: string): Song[] {
  if (!Array.isArray(v)) return []
  const asked = fold(prompt)
  return v
    .filter((s) => {
      const year = Number(s?.year)
      if (!years || !year) return true
      if (year >= years.from - 1 && year <= years.to + 1) return true
      return typeof s?.title === 'string' && asked.includes(fold(s.title))
    })
    .map((s) => ({ title: clip(s?.title, 120), artist: clip(s?.artist, 120) }))
    .filter((s) => s.title && s.artist)
    .slice(0, PER_ROUND + 10)
}

const num = (v: unknown, max: number) => (typeof v === 'number' && v > 0 ? Math.min(Math.round(v), max) : null)

/** Ask once more after a moment when the service is only briefly overloaded. */
async function ask(p: Provider, user: string): Promise<Record<string, unknown>> {
  try {
    return await askOnce(p, user)
  } catch (e) {
    if (!/ 503:/.test(String((e as Error).message))) throw e
    await new Promise((r) => setTimeout(r, 1500))
    return await askOnce(p, user)
  }
}

async function askOnce(p: Provider, user: string): Promise<Record<string, unknown>> {
  const res = await fetch(p.url, {
    method: 'POST',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${p.key}`,
      'Content-Type': 'application/json',
      ...(p.name === 'openrouter'
        ? {
            'HTTP-Referer': 'https://spindle.someshthakur.tech',
            'X-Title': 'Spindle',
          }
        : {}),
    },
    body: JSON.stringify({
      model: p.model,
      temperature: 0.8,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: user },
      ],
      ...p.extra,
    }),
  })
  if (!res.ok) throw new Error(`${p.name} ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const j = await res.json()
  const out = parse(j?.choices?.[0]?.message?.content ?? '')
  if (!out) throw new Error(`${p.name}: no JSON in reply`)
  return out
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return json(req, { error: 'POST only' }, 405)

  const user = await caller(req)
  if (!user) return json(req, { error: 'Sign in to make playlists.' }, 401)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json(req, { error: 'Bad request.' }, 400)
  }
  const prompt = clip(body.prompt, MAX_PROMPT)
  if (prompt.length < 3) return json(req, { error: 'Describe the playlist you want.' }, 400)
  const more = body.action === 'more'

  const list = providers()
  if (!list.length) return json(req, { error: 'The playlist maker isn’t set up yet.' }, 503)

  // One use per AI request, checked and counted in one step.
  const db = admin()
  const { data: allowed, error: useErr } = await db.rpc('ai_use', {
    p_user: user.id,
    p_limit: PER_DAY,
  })
  if (useErr) return json(req, { error: 'Couldn’t check your limit. Try again.' }, 500)
  if (!allowed)
    return json(
      req,
      {
        error: `You’ve made a lot of playlists today. The playlist maker is free for ${PER_DAY} requests a day; try again tomorrow.`,
      },
      429,
    )

  let message: string
  if (more) {
    const have = (Array.isArray(body.have) ? body.have : [])
      .map((s) => clip(s, 160))
      .filter(Boolean)
      .slice(0, 400)
    const need = Math.max(5, Math.min(PER_ROUND, Number(body.need) || 20))
    message = moreAsk(prompt, have, need, yearsOf(body.years))
  } else {
    const taste = (Array.isArray(body.taste) ? body.taste : [])
      .map((s) => clip(s, 60))
      .filter(Boolean)
      .slice(0, 10)
    message = firstAsk(prompt, taste)
  }

  const failures: string[] = []
  for (const p of list) {
    try {
      const out = await ask(p, message)
      if (typeof out.error === 'string')
        return json(
          req,
          {
            error: 'That doesn’t sound like a playlist. Try describing the music you want.',
          },
          422,
        )
      const years = more ? yearsOf(body.years) : yearsOf(out.years)
      const songs = songsOf(out.songs, years, prompt)
      if (!songs.length) throw new Error(`${p.name}: no songs`)
      if (failures.length) console.warn('ai-playlist: fell back to', p.name, failures)
      return json(req, {
        by: p.name,
        songs,
        ...(more
          ? {}
          : {
              name: clip(out.name, 60) || 'Your playlist',
              description: clip(out.description, 200),
              minutes: num(out.minutes, 1200),
              count: num(out.count, 500),
              years,
            }),
      })
    } catch (e) {
      failures.push(String((e as Error).message ?? e))
    }
  }
  console.error('ai-playlist: every provider failed', failures)
  return json(req, { error: 'The AI is busy right now. Try again in a minute.' }, 503)
})
