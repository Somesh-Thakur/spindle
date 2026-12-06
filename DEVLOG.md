# Spindle dev log

Every update to [Spindle](https://spindle.someshthakur.tech/), what went wrong along the way, and how it was fixed. Also in the app (the bell) and on Discord.

<!-- Written by `npm run devlog` from src/lib/devlog.json. Edit that file, not this one. -->

## Jam: listen together

*6 December 2026 · ✨ Feature*

Start a Jam and everyone who joins hears the same song at the same time, on their own phone or computer. Anyone in it can play, pause, skip, move the timeline and add songs.

**What went wrong:** Listening with friends meant sending links and pressing play at the same moment. Friends could see what you played, but not hear it with you.

**How it was fixed:** Tap the Jam button (on the phone home screen, in Library, on the Friends page, or in the full player). It starts straight away and shows a QR code and a link. Friends open it, tap Tap to listen, and play in step with you. The host can turn off Let everyone control the music, so others can only add songs. Up to 20 people can join. Members see each other's names, never emails. A Jam ends when the host ends it, or after 12 hours. On iPhone, joining needs one tap before the sound starts.

## Background mode on iPhone

*4 December 2026 · ✨ Feature*

Full songs can now keep playing after you leave Spindle on iPhone, in a small floating window, even with the screen off.

**What went wrong:** On iPhone, full songs stopped as soon as you went to the home screen or locked the phone, because they play in YouTube's player inside the page.

**How it was fixed:** In the full player, tap the Background mode button, then tap the video. It opens in iPhone's own player from the same spot. Swipe home and it keeps playing in a small window, and moves on to the next song by itself. Come back to Spindle and you are in the normal player again, paused where you left off. The lock screen shows play, pause and skip 10 seconds; next and previous are not available there yet.

## Shared playlists, with notes on songs

*4 December 2026 · ✨ Feature*

Build a playlist together with friends. Everyone in it can add, move and remove songs, leave a short note on any song, and see who added what. Changes show up for everyone straight away.

**What went wrong:** Playlists only lived in your own library, so the only way to make one with friends was to send links back and forth.

**How it was fixed:** Start one from Library (New shared playlist), or open any of your playlists and choose Build with friends. Shared playlists appear in every song’s Add to playlist menu. Each song is saved on its own, so two people adding at the same moment never lose each other’s songs. Only friends can be added. If the person who made it leaves, the next person takes over, and the last one out deletes it.

## Friends

*3 December 2026 · ✨ Feature*

Add friends with an invite link or QR code, and see what they are playing. Tap a friend’s song to play it yourself.

**What went wrong:** Listening on Spindle was always alone. There was no way to see what the people you know are into, or to pass a song along without copying a link.

**How it was fixed:** A new Friends page (sidebar, or the people icon on the phone home screen). Each invite link works once and runs out after 3 days. Showing what you play is off until you turn it on, only friends you added can see it, and turning it off clears it straight away. You can remove or block a friend at any time, and blocked people cannot add you again. Friends see the name on your account, never your email.

## Saved AI playlists vanishing, and 4 hour playlists coming out short

*3 December 2026 · 🐛 Fix*

A playlist saved from Make a playlist could disappear after a refresh, and a request like "4 hour road trip" sometimes gave a normal-length playlist instead.

**What went wrong:** Making a playlist looks up dozens of songs, and every lookup is cached in the browser's storage. When storage filled up, saving the library failed silently. After a refresh the playlist was missing from this device, and sync took that as a deletion and removed it from the account too. Separately, the playlist length came only from the AI, which sometimes forgot it.

**How it was fixed:** Saving the library now clears old cached lookups to make room. When the app starts, anything that synced before but is missing on this device is pulled back from the account instead of being deleted. The length is also read straight from what you typed (hours, minutes or a number of songs), so 4 hours means 4 hours.

## Stage: kinetic lyrics for a second screen

*3 December 2026 · ✨ Feature*

A full-screen lyrics mode styled like hand-made kinetic typography videos. Each line becomes a block with one huge key word, small linking words and sometimes an outlined word, plus a small drawing for words like love, night or rain (in Hindi too). The lines are spread across a big canvas at different angles, and a camera flies, turns and zooms to each one as it's sung. It can pop out into its own window for another monitor.

**What went wrong:** Lyric videos like this are made by hand in animation software, one song at a time. Spindle has to do it live for any song, and YouTube doesn't let a website hear the audio, so it can't react to the actual beat. The first try also left the first words of a long line stuck in a corner, because each block is sized for the whole line before it's sung.

**How it was fixed:** Spindle works out the layout from the lyrics themselves: which words are small, which is the key word, how fast the words come (fast songs get harder, quicker moves). The camera now follows the row being sung down a long line. The pop-out window plays nothing itself; the main Spindle window sends it the lyrics and the position in the song a few times a second.

## A quick weekly check-in

*3 December 2026 · ✨ Feature*

About once a week, a few minutes into a visit, testers get a 20-second check-in: pick a face from Bad to Love it, add a line if you like, and send. The sidebar footer got tidier too.

**What went wrong:** Almost nobody opens a feedback page on their own, so most of what testers noticed never reached the developer.

**How it was fixed:** The check-in comes to you instead, at a random-ish time each week and never on top of another screen. "Not now" asks again in a few days.

## Wrapped titles no longer split in half

*3 December 2026 · 🐛 Fix*

Big words in Wrapped, like the title and your listening type, now shrink to fit the screen instead of breaking across two lines.

**What went wrong:** The big titles stretch wider as they animate in. On some screens a long word grew past the edge and the browser split it, so "Wrapped" showed up as "WRAP" over "PED". The share cards could do the same with a long name.

**How it was fixed:** Spindle now measures the widest word at its final, stretched size and scales the text down just enough to fit, again whenever the window changes size. The share cards do the same before drawing.

## Make a playlist with AI

*3 December 2026 · ✨ Feature*

Describe a playlist in your own words, like “a 4 hour road trip with 80s and 90s Bollywood”, and Spindle builds it. It works out the length from what you ask, so a 4 hour trip really is 4 hours, not 30 songs.

**What went wrong:** The first real test found only 29 of 68 suggested songs and stopped at 2½ hours. Gemini was overloaded so a weaker backup answered, naming the wrong singers and adding 2010s songs to an 80s/90s playlist. A few covers and mashups slipped in too.

**How it was fixed:** Spindle now asks Gemini again, then tries Gemini Flash-Lite before any backup. The AI gives every song’s release year, and songs outside the era you asked for are dropped. Matching skips remixes, mashups, sped-up and Jhankar versions, and accepts a song under any of its singers. Every suggestion is still checked against real songs, so nothing made up gets in.

## Spindle Wrapped, remade

*3 December 2026 · ✨ Feature*

Fifteen slides with a soundtrack of your own songs: your first song, biggest day, month by month, listening type, sound and era, a collectible top-artist card, a countdown and a quiz to guess your number one.

**What went wrong:** Most listening on Spindle is YouTube songs, which come with no genre, release year or preview clip. Only 23% of minutes had any of them, so the genre and era slides were nearly empty and there was nothing to play behind the story.

**How it was fixed:** Wrapped looks up your 40 most-played songs on iTunes once and remembers the answers on your device, which fills in genres, years and preview clips for the songs that matter most.

## Scroll animations on the live site

*3 December 2026 · 🐛 Fix*

The decades timeline and the big section titles animate as you scroll again.

**What went wrong:** On the live site the decades timeline looked stuck loading and section titles sat at 5% opacity. It worked perfectly while developing, which hid the cause for a while.

**How it was fixed:** The animation library looked for the scrolling area before it existed in the built site (the development version mounts everything twice, which covered this up). Spindle now tracks scrolling itself once the page is ready.

## The installed app looks like Spindle

*3 December 2026 · ✨ Feature*

Installed on a computer, Spindle has its own title bar, shows the playing song in the window title, and Settings fit any window size.

**What went wrong:** In a window around 900 pixels wide, Settings was squeezed into a narrow column and the app looked like a plain web page in a frame.

**How it was fixed:** Settings now lays itself out by the space it has rather than the screen size, and the window’s title bar area is drawn by Spindle.

## Goodbye desktop app, hello Discord helper

*3 December 2026 · 🛠️ Behind the scenes*

The old desktop app is gone. Install Spindle from the browser instead, and get the tiny Spindle Discord helper (664 KB) to show what you’re playing on Discord.

**What went wrong:** Songs stopped playing inside the desktop app, and even when they worked, YouTube Premium couldn’t carry over, so ads came back.

**How it was fixed:** The browser already has your YouTube sign-in, so installing the site keeps Premium. The only thing the desktop app did that a browser can’t was the Discord status, so that became a small tray helper that uses almost no memory.

## spindle.someshthakur.tech

*3 December 2026 · 🛠️ Behind the scenes*

Spindle moved to its own address, and Google can now find the landing page. Old links forward automatically, keeping where they pointed.

**What went wrong:** Google Search Console first said the sitemap “is HTML”, because the old address served the app instead of the file.

**How it was fixed:** The sitemap and robots file now live on the new address, and Google accepted both.

## Testers, a landing page and QR sign-in

*2 December 2026 · ✨ Feature*

Anyone can ask to become a tester and gets a welcome email with their Spindle ID. Sign in on a computer by scanning a QR code with your phone, like WhatsApp. Testers who don’t listen for 14 days are emailed and removed, to keep spots open.

**What went wrong:** On the first landing page you couldn’t type in the tester form at all, and the section buttons sent you to a blank page.

**How it was fixed:** The form had been switched off while sign-ups were closed; now it always takes typing. The buttons used page links that the app read as routes, so they now just scroll.

## Making an old tablet a smooth speaker

*30 November 2026 · 🐛 Fix*

Spindle Speaker turns an old Android tablet into a speaker you control from your phone, with a lock-screen clock and the screen off when nothing’s playing.

**What went wrong:** On the tablet, Spindle kept the processor busy 88% of the time and scrolling stuttered more than half the time. Lyrics and karaoke crawled, and the battery dropped 5% in 20 minutes.

**How it was fixed:** Animations that redrew the whole page every frame now update a few times a second, saving waits until things are quiet, and smooth transitions are off on the tablet. It went from 88% busy to about 30%, and stuttering from 58% to under 6%.

## Spindle Connect

*29 November 2026 · ✨ Feature*

Play on another device, like a tablet speaker or a laptop, and use the one in your hand as the remote.

**What went wrong:** The tablet sat on “Waiting for internet” after joining Wi-Fi, and lost track of being a speaker after signing in.

**How it was fixed:** The speaker app reloads as soon as the network comes back, and it recognises itself by the app rather than a link that sign-in replaced.

## Made for you, Wrapped and fades

*22 November 2026 · ✨ Feature*

Daily mixes built from what you play, following artists, the first Spindle Wrapped, reordering Up next, and songs that fade into each other.

**What went wrong:** Shared links showed a blank preview card, and fades between songs didn’t finish smoothly.

**How it was fixed:** Many covers come as WebP images, which the card maker couldn’t draw, so it now asks for JPEG. Fades now finish before the next song starts instead of cutting off.

## No ads with YouTube Premium

*19 November 2026 · 🐛 Fix*

Spindle uses YouTube’s normal player, so if you have YouTube Premium in your browser, you get no ads.

**What went wrong:** The privacy-enhanced YouTube player doesn’t know who you are, so it played ads even for Premium members.

**How it was fixed:** Switched to the normal player. Spindle still never sees your YouTube account.

## Faster, private, and karaoke that works

*15 November 2026 · ✨ Feature*

Songs start faster, karaoke finds far more songs, Punjabi lyrics display properly, and family accounts sign in with an ID and password.

**What went wrong:** Karaoke often found no version at all, and on slow connections the app sometimes opened as the tiny mini player.

**How it was fixed:** Karaoke searches more ways at once and starts with vocals off, and the next songs are prepared before you reach them.

## Following YouTube’s rules

*26 October 2026 · 🛠️ Behind the scenes*

Spindle plays songs through YouTube’s own player and follows its rules, and the privacy policy was rewritten in plain language.

**What went wrong:** Playing YouTube with no video showing at all isn’t allowed.

**How it was fixed:** The video is always there (small, and you can show it any time), and Spindle never downloads or copies music.

## Phone app, story cards and feedback

*24 October 2026 · ✨ Feature*

Spindle installs on phones, shares songs as Instagram and WhatsApp story cards, and has a Feedback inbox that the developer answers.

**What went wrong:** Story cards made on the server failed for many songs, and on iPhone the app left a strip at the top and squeezed buttons.

**How it was fixed:** Cards are drawn on your own device now, so every song works instantly, and the layout uses the whole iPhone screen.

## Spindle begins

*23 October 2026 · 🛠️ Behind the scenes*

The first version: full songs, synced lyrics and karaoke, playlist imports from Spotify, Apple Music and YouTube, and one library on every device.

**What went wrong:** Importing playlists broke on the live server on day one.

**How it was fixed:** A one-line fix to how the import code loaded on Vercel, and imports have worked since.
