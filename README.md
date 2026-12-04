<div align="center">

<img src="public/brand/og-image.png" alt="Spindle: every record you love, on every screen" width="760" />

# Spindle

**A private music player with full songs, live lyrics, karaoke and your library synced across phone, PC and tablet.**

[**Open Spindle →**](https://spindle.someshthakur.tech/) · in testing: become a tester on the site

![React](https://img.shields.io/badge/React_18-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3ECF8E?logo=supabase&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?logo=vercel&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white)

</div>

---

Spindle is built like an after-hours record store: a living colour field behind everything, a crate of records to dig through, album sleeves you can turn over, and a turntable you can scratch. Every song plays in full.

The name is the pin at the centre of a turntable that every record spins on. In the wordmark, the dot of the **i** is a tiny record that spins while music plays.

What changed, what broke and how it was fixed: read the **[dev log](DEVLOG.md)**.

## Features

**Listening**
- Full songs for almost anything, through YouTube's official player, matched to the right upload automatically
- Live lyrics, synced line by line, with a Hinglish switch that romanises Hindi, Punjabi, Bengali, Gujarati, Odia, Tamil, Telugu, Kannada and Malayalam
- Karaoke: lyrics fill in word by word, and vocals start off. Spindle finds a karaoke or instrumental version by itself (and readies the next songs' ahead of time), or removes vocals live for audio files
- A turntable player: drag the record to scrub, tap the deck to lift the needle
- **Autoplay** keeps the music going with similar songs when your queue runs out
- **Smart Shuffle** mixes recommended songs into a playlist, marked with ✦ so you can keep the ones you like

**Your library**
- Playlists with custom covers, drag to reorder, and list / grid / compact views
- **Recommended songs** under every playlist, from the artists it leans on
- Import from **Spotify, Apple Music and YouTube Music** by link or export file
- **Your stats**: minutes listened, top songs and artists, streaks, and a shareable stats card
- Downloads for offline listening (independent Audius tracks)

**Sharing**
- Share links with rich previews in WhatsApp, Discord, iMessage and X, like Spotify's
- Public share pages with 30-second previews and a way in to the full song
- **Story cards**: 1080×1920 images for Instagram, WhatsApp and Snapchat stories (cover, vinyl or lyrics looks)

**Everywhere**
- Invite-only accounts: GitHub for the owner, an ID and password for family and friends (added from `#/admin` → Family), and a library that syncs live between devices
- Installable on iPhone and Android with a built-in step-by-step guide (it even spots Instagram's in-app browser), opens offline, lock-screen and CarPlay Now Playing controls
- **Install it as an app** on phone or PC, and show what you're playing as your **Discord status** with the tiny Spindle Discord helper
- **Feedback** page for bug reports and ideas, with replies from the developer
- Search across iTunes and YouTube Music at once (press **/** or **Ctrl+K**)

## Tech

| Layer | What |
| --- | --- |
| App | React 18, TypeScript, Vite, Framer Motion, Zustand |
| Graphics | WebGL colour field, Canvas story cards, Web Audio visuals and vocal remover |
| Accounts & sync | Supabase (Postgres, Auth, Realtime) with row-level security |
| Hosting | Vercel at spindle.someshthakur.tech: the app plus functions for the importer, share pages and link-preview images; Supabase edge functions for testers and QR sign-in |
| Discord status | A tiny Rust tray helper (`discord-helper/`), fed over a local WebSocket |
| Music | YouTube IFrame API, iTunes Search, Audius, LRCLIB lyrics |

### How it fits together

```
src/
  api/          iTunes, YouTube lookup, Audius and lyrics clients
  components/   player, deck, share sheet, story maker, sign-in gate…
  lib/          sync engine, recommendations, autoplay, history & stats, story cards, offline
  pages/        Home, Browse, Search, Library, playlists, Stats, Settings, About…
  store/        the player and library state (persisted, synced)
server/         importer and share-page logic, shared by dev and Vercel
api/            Vercel functions: /api/import, /api/share (/s/:code), /api/og
discord-helper/ the Discord status tray helper (Rust)
.github/        CI, the old-address forwarder (GitHub Pages) and Discord helper releases
supabase/       database schema and branded email templates
public/         brand assets, service worker, privacy and terms pages
```

- **Sync** (`src/lib/sync.ts`): each library is one JSON document of keyed entries. Devices send only what changed; the database merges entry by entry (newest wins, deletions carry over), and Realtime tells the other devices to pull.
- **Playback** (`src/components/AudioEngine.tsx`): finds the YouTube upload for each song by asking several search mirrors at once and scoring title, artist and length, remembers the match (synced across devices) so replays start instantly, and preloads the next songs. Falls back to the iTunes preview; Audius tracks play as audio files.
- **Recommendations** (`src/lib/recommend.ts`): the popular songs of the artists a playlist leans on, with name lookups for songs from YouTube or Audius.

## Run it locally

```bash
npm install
npm run dev
```

Open http://localhost:5173. Without Supabase keys, accounts are switched off and everything is saved on the device, which is handy for working on the UI.

### Tests

```bash
npm test
```

Vitest covers stats, recommendations, share pages (including escaping), the importer's link checks and the database rules, which run against a real Postgres in memory (PGlite). GitHub Actions runs the type-check, tests and a build on every push.

### Environment

Create `.env.local` (never committed):

```
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_ANON_KEY=<publishable key>
VITE_AUTH_PROVIDERS=github            # sign-in buttons to show: github, google
VITE_DISCORD_INVITE=<optional>        # invite link for the community Discord, shown on Feedback and Settings
VITE_YT_API_KEY=<optional>            # YouTube Data API, only used if the free mirrors fail
```

The Supabase URL and publishable key are public by design; row-level security keeps every library private to its owner.

### Supabase setup

1. Create a project, then run [`supabase/schema.sql`](supabase/schema.sql) in the SQL Editor.
2. **Authentication → URL Configuration:** Site URL `https://spindle.someshthakur.tech/`, redirect URLs `https://spindle.someshthakur.tech/**`, `https://spindle-bice.vercel.app/**` and `http://localhost:5173/**`.
3. **Email:** keep *Confirm email* on, minimum password 8, 6-digit codes.
4. **Templates:** *Confirm signup* uses [`confirm-signup.html`](supabase/emails/confirm-signup.html) (subject `{{ .Token }} is your Spindle code`); *Reset password* uses [`reset-password.html`](supabase/emails/reset-password.html).
5. **SMTP:** connect a sender (Gmail with an app password, or Resend with your own domain). Supabase's built-in mailer only reaches your own team.
6. **GitHub / Google sign-in:** create an OAuth app with the callback `https://<project>.supabase.co/auth/v1/callback`, then paste its ID and secret under *Providers*.
7. **Admin inbox:** make yourself an admin so `#/admin` shows all feedback and crash reports:
   ```sql
   insert into public.admins select id from auth.users where email = 'you@example.com' on conflict do nothing;
   ```
8. **Discord alerts (optional):** in a Discord channel, *Edit channel → Integrations → Webhooks → New webhook → Copy webhook URL*, then save it. New feedback and new crashes post there:
   ```sql
   insert into private.settings values ('discord_webhook', 'https://discord.com/api/webhooks/…')
   on conflict (key) do update set value = excluded.value;
   ```

### Deploy

Every push to `main` goes live in two places:

- **Vercel** (https://spindle.someshthakur.tech): the app, plus the server jobs: reading playlist links (`/api/import`) and share links with rich previews (`/s/:code`). The domain is a CNAME on Namify pointing to Vercel. Only this address is listed in search (`public/sitemap.xml`, `public/robots.txt`); the `vercel.app` address and share links send `noindex`.
- **GitHub Pages** (the old address, https://someshthakur.tech/spindle/): only a forwarding page now ([`.github/workflows/pages.yml`](.github/workflows/pages.yml)), so old links, home-screen apps and QR codes land in the same place on the new address.

Paths to files in `public/` go through `src/lib/site.ts`, so the same code works from a folder (Pages) or the domain root (Vercel).

## On a computer, and Discord status

Spindle installs from Chrome or Edge as its own app (Settings → Get the app → Install Spindle). Because it runs in your browser, YouTube Premium works there and songs play without ads.

**Discord status:** [`discord-helper/`](discord-helper/) is a ~650 KB Windows tray program (a few MB of memory) that shows the song you're playing as your Discord status ("Listening to *song*" with cover art and a progress bar). Spindle sends it the song over a WebSocket on `127.0.0.1` once **Show on Discord** is switched on in Settings; only Spindle's own addresses may connect. Pushing a tag like `discord-helper-v1.0.0` builds it and publishes it as a release (`.github/workflows/discord-helper.yml`).

The earlier Tauri desktop app was removed: a separate browser engine can't use your YouTube Premium sign-in.

## Security

- Row-level security on every table: libraries are readable and writable only by their owner; shared links are readable by anyone with the code, without exposing who owns them.
- Database functions run with a fixed search path, and write functions are callable only when signed in.
- Signups are switched off: only accounts the owner adds can sign in, and family accounts can't see anyone else's library or the admin page.
- Every page asks search engines not to index it.
- No secrets in the repository: only the public Supabase URL and publishable key (they ship inside the app anyway); everything else lives in `.env.local`, Vercel and GitHub Actions secrets.
- Crashes are recorded to a write-only table (no one can read it from the site), capped in size and to 50 a day per person.

Found something? Please email the address on the [privacy page](https://spindle.someshthakur.tech/privacy) instead of opening a public issue.

## Keyboard

| Key | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Seek 5 seconds |
| Shift + ← / → | Previous / next song |
| ↑ / ↓ | Volume |
| M | Mute |
| F | Open / close the full player |
| / or Ctrl+K | Search |

## Credits

Songs stream from YouTube, Apple's iTunes previews and Audius; lyrics come from LRCLIB and lyrics.ovh. Spindle doesn't host or sell any music.

## Author

**Somesh Sanjay Thakur**, Full-Stack & AI Automation Dev. Crafting reactive web apps and autonomous agents with Next.js, React, Tailwind and Python. Shipping at the UX + LLM intersection.

[GitHub](https://github.com/Somesh-Thakur) · [LinkedIn](https://www.linkedin.com/in/somesh-thakur-30r07/) · [Instagram](https://www.instagram.com/itz__somesh_thakur/)

---

© Somesh Sanjay Thakur. All rights reserved.

## Live site and test site

| Branch | Where it goes | Who it's for |
| --- | --- | --- |
| `main` | https://spindle.someshthakur.tech | Everyone (testers, family). Releases only. |
| `dev` | Vercel preview for the `dev` branch (link in Vercel → Deployments, or on the commit's GitHub status) | Us, for trying new things. Shows a yellow "Test build" label. |

Work goes to `dev` first. Once it's good there, merge `dev` into `main` to release it.
Pushes to `dev` don't post to Discord, don't touch the live site, and do run the tests.

Both sites use the same Supabase database, so the test site works with real accounts.
Database changes are therefore not isolated: keep them additive (new tables and
functions), and try risky ones in the PGlite tests (`tests/database.test.ts`) first.
