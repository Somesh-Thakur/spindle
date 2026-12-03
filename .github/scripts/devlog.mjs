// Spindle's dev log (src/lib/devlog.json) outside the app.
//   node .github/scripts/devlog.mjs md        rewrite DEVLOG.md for GitHub (npm run devlog)
//   node .github/scripts/devlog.mjs discord   post entries that are new since the last
//                                             commit to Discord (devlog.yml runs this)
// Discord needs DISCORD_DEVLOG_WEBHOOK, or uses DISCORD_ANNOUNCE_WEBHOOK when there
// isn't one; with neither, it explains and exits quietly.
import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SITE = 'https://spindle.someshthakur.tech/'
const PAGE = `${SITE}#/devlog`
const TAGS = { feature: '✨ Feature', fix: '🐛 Fix', behind: '🛠️ Behind the scenes' }
const COLORS = { feature: 0xff3b5c, fix: 0x14b8a6, behind: 0x7a5cff }

const date = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** DEVLOG.md from the entries, newest first. */
export function renderMarkdown(entries) {
  const out = [
    '# Spindle dev log',
    '',
    `Every update to [Spindle](${SITE}), what went wrong along the way, and how it was fixed. Also in the app (the bell) and on Discord.`,
    '',
    '<!-- Written by `npm run devlog` from src/lib/devlog.json. Edit that file, not this one. -->',
    '',
  ]
  for (const e of entries) {
    out.push(`## ${e.title}`, '', `*${date(e.date)} · ${TAGS[e.tag]}*`, '', e.summary, '')
    if (e.problem) out.push(`**What went wrong:** ${e.problem}`, '')
    if (e.fix) out.push(`**How it was fixed:** ${e.fix}`, '')
  }
  return out.join('\n')
}

const embedFor = (e) => ({
  title: `${TAGS[e.tag]}: ${e.title}`,
  url: PAGE,
  description: [e.summary, e.problem && `**What went wrong**\n${e.problem}`, e.fix && `**How it was fixed**\n${e.fix}`].filter(Boolean).join('\n\n'),
  color: COLORS[e.tag],
  footer: { text: `Spindle dev log · ${date(e.date)}` },
})

async function post(hook, embeds) {
  const res = await fetch(hook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'Spindle dev log', avatar_url: `${SITE}brand/spindle-icon-512.png`, embeds }),
  })
  if (!res.ok) throw new Error(`Discord said ${res.status}: ${await res.text()}`)
}

async function discord() {
  const hook = process.env.DISCORD_DEVLOG_WEBHOOK || process.env.DISCORD_ANNOUNCE_WEBHOOK
  if (!hook) {
    console.log('::notice::No DISCORD_DEVLOG_WEBHOOK or DISCORD_ANNOUNCE_WEBHOOK secret, so nothing was posted.')
    return
  }
  const now = JSON.parse(readFileSync('src/lib/devlog.json', 'utf8'))
  let before = null
  try {
    before = JSON.parse(execSync('git show HEAD~1:src/lib/devlog.json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    /* the dev log is new in this commit */
  }
  if (!before) {
    // The first time: one post introducing the whole log, not one per entry.
    await post(hook, [
      {
        title: '🔔 The Spindle dev log is here',
        url: PAGE,
        description: `Every update so far, what went wrong along the way and how it was fixed, in the app behind the bell.\n\n${now
          .slice(0, 12)
          .map((e) => `• **${e.title}** (${date(e.date)})`)
          .join('\n')}${now.length > 12 ? `\n…and ${now.length - 12} more` : ''}\n\n**[Read the dev log](${PAGE})**`,
        color: 0xff3b5c,
      },
    ])
    console.log(`Posted the introduction with ${now.length} entries.`)
    return
  }
  const known = new Set(before.map((e) => e.id))
  const fresh = now.filter((e) => !known.has(e.id)).reverse() // oldest first, so Discord reads in order
  if (!fresh.length) return console.log('No new dev log entries.')
  // Discord takes up to 10 embeds a message.
  for (let i = 0; i < fresh.length; i += 10) await post(hook, fresh.slice(i, i + 10).map(embedFor))
  console.log(`Posted ${fresh.length} new ${fresh.length === 1 ? 'entry' : 'entries'}.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const kind = process.argv[2]
  if (kind === 'md') {
    writeFileSync('DEVLOG.md', renderMarkdown(JSON.parse(readFileSync('src/lib/devlog.json', 'utf8'))))
    console.log('Wrote DEVLOG.md')
  } else if (kind === 'discord') {
    await discord().catch((e) => {
      console.error(`::error::${e.message}`)
      process.exit(1)
    })
  } else {
    console.error('Say "md" or "discord".')
    process.exit(1)
  }
}
