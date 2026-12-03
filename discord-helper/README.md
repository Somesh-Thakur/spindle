# Spindle Discord status

A tiny Windows tray program that shows the song you're playing on Spindle as your
Discord status. Spindle (in Chrome or Edge, where YouTube Premium works) sends the
current song over a WebSocket on `127.0.0.1:47285` (`src/lib/discordHelper.ts`), and
this passes it to the Discord app. Only Spindle's own addresses may connect.

- Build: `cargo build --release` (a ~650 KB .exe, a few MB of memory while running).
- Release: push a tag `discord-helper-vX.Y.Z` (`.github/workflows/discord-helper.yml`),
  then update `HELPER_DOWNLOAD` in `src/lib/discordHelper.ts` if the version changed.
- Tray menu: what's showing, Open Spindle, Start with Windows (on by default), Quit.

It replaces the old Tauri desktop app (removed; it couldn't use YouTube Premium).
