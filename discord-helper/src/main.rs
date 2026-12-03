// Spindle's Discord helper: shows the song you're playing on Spindle as your
// Discord status ("Listening to Spindle"), like Spotify does.
//
// Spindle runs in the browser (installed as an app), where YouTube Premium works.
// A web page can't reach the Discord app on your computer, so this small program
// sits in the tray: Spindle sends it the current song over a WebSocket on this
// computer only (127.0.0.1), and it passes it to Discord. No window, no browser
// engine: a few MB of memory, and asleep until something changes.
#![cfg_attr(windows, windows_subsystem = "windows")]

use discord_rich_presence::activity::{Activity, ActivityType, Assets, Button, StatusDisplayType, Timestamps};
use discord_rich_presence::{DiscordIpc, DiscordIpcClient};
use serde::Deserialize;
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tao::event::Event;
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon, TrayIconBuilder};
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::http::StatusCode;
use tungstenite::Message;

const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Where Spindle connects (src/lib/discordHelper.ts uses the same number).
const PORT: u16 = 47285;
/// Only Spindle may set your status: other websites are turned away.
const ALLOWED: &[&str] = &["https://spindle.someshthakur.tech", "https://spindle-bice.vercel.app", "http://localhost:5173", "http://localhost:5189"];
const SITE: &str = "https://spindle.someshthakur.tech/";
const LOGO: &str = "https://spindle.someshthakur.tech/brand/spindle-icon-512.png";
/// The Discord application whose name shows as "Listening to …" (public, not a secret).
const DISCORD_APP_ID: &str = match option_env!("SPINDLE_DISCORD_APP_ID") {
    Some(id) => id,
    None => "1563529699844558880",
};

/// What Spindle reports about the current song.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct NowPlaying {
    title: String,
    artist: String,
    album: Option<String>,
    art: Option<String>,
    /// Seconds into the song, and its length.
    position: f64,
    duration: f64,
    playing: bool,
}

#[derive(Deserialize)]
struct Report {
    track: Option<NowPlaying>,
}

/// Messages for the tray (it lives on the main thread).
enum Ui {
    Status(String),
    Menu(MenuEvent),
}

// ---------- Discord ----------

fn clip(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max - 1).collect();
    out.push('…');
    out
}

/// Discord wants 2–128 characters.
fn field(s: &str) -> String {
    let s = clip(s, 128);
    if s.chars().count() < 2 {
        format!("{s}  ")
    } else {
        s
    }
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn show_song(client: &mut DiscordIpcClient, t: &NowPlaying) -> Result<(), discord_rich_presence::error::Error> {
    let title = field(&t.title);
    let artist = field(&t.artist);
    let album = t.album.as_deref().map(field).unwrap_or_else(|| title.clone());
    let art = t.art.as_deref().filter(|a| a.starts_with("https://") && a.len() <= 256).unwrap_or(LOGO);
    let start = now_ms() - (t.position * 1000.0) as i64;
    let mut times = Timestamps::new().start(start);
    if t.duration > 0.0 {
        times = times.end(start + (t.duration * 1000.0) as i64);
    }
    client.set_activity(
        Activity::new()
            .activity_type(ActivityType::Listening)
            // Always "Spindle", whatever the Discord application is called or cached as.
            .name("Spindle")
            // "Listening to <song>" in the member list, like Spotify.
            .status_display_type(StatusDisplayType::Details)
            .details(&title)
            .state(&artist)
            .assets(Assets::new().large_image(art).large_text(&album).small_image(LOGO).small_text("Spindle"))
            .timestamps(times)
            .buttons(vec![Button::new("Listen on Spindle", SITE)]),
    )
}

/// Owns the connection to the Discord app: connects when there's a song to show,
/// retries when Discord starts later, and always shows the latest song.
fn discord_worker(rx: Receiver<Option<NowPlaying>>, ui: EventLoopProxy<Ui>) {
    let status = |s: String| {
        let _ = ui.send_event(Ui::Status(s));
    };
    let mut client: Option<DiscordIpcClient> = None;
    let mut latest: Option<NowPlaying> = None;
    let mut last_try = Instant::now() - Duration::from_secs(60);
    loop {
        match rx.recv_timeout(Duration::from_secs(20)) {
            Ok(next) => latest = next,
            Err(RecvTimeoutError::Timeout) if client.is_some() || latest.as_ref().map_or(true, |t| !t.playing) => continue,
            Err(RecvTimeoutError::Timeout) => {} // Playing but Discord wasn't open: try again.
            Err(RecvTimeoutError::Disconnected) => break,
        }
        // Only the newest update matters after a burst (seeking, skipping).
        while let Ok(next) = rx.try_recv() {
            latest = next;
        }
        if client.is_none() {
            if latest.as_ref().map_or(true, |t| !t.playing) {
                status("Waiting for a song on Spindle".into());
                continue;
            }
            if last_try.elapsed() < Duration::from_secs(15) {
                continue;
            }
            last_try = Instant::now();
            let mut c = DiscordIpcClient::new(DISCORD_APP_ID);
            if c.connect().is_err() {
                status("Discord isn't open".into());
                continue;
            }
            client = Some(c);
        }
        let c = client.as_mut().expect("connected above");
        let sent = match &latest {
            Some(t) if t.playing => show_song(c, t).map(|_| status(clip(&format!("Showing: {} – {}", t.title, t.artist), 60))),
            _ => c.clear_activity().map(|_| status("Waiting for a song on Spindle".into())),
        };
        if sent.is_err() {
            let _ = c.close();
            client = None;
            status("Discord isn't open".into());
        }
    }
    if let Some(mut c) = client {
        let _ = c.clear_activity();
        let _ = c.close();
    }
}

// ---------- Spindle's connection ----------

/// Accepts Spindle's WebSocket. Only Spindle's own addresses may connect.
fn serve(listener: TcpListener, discord: Sender<Option<NowPlaying>>) {
    for stream in listener.incoming().flatten() {
        let discord = discord.clone();
        thread::spawn(move || handle(stream, discord));
    }
}

fn handle(stream: TcpStream, discord: Sender<Option<NowPlaying>>) {
    let check = |req: &Request, res: Response| -> Result<Response, ErrorResponse> {
        let origin = req.headers().get("origin").and_then(|o| o.to_str().ok()).unwrap_or("");
        if ALLOWED.contains(&origin) {
            Ok(res)
        } else {
            let mut no = ErrorResponse::new(Some("Only Spindle can set your Discord status.".into()));
            *no.status_mut() = StatusCode::FORBIDDEN;
            Err(no)
        }
    };
    let Ok(mut ws) = tungstenite::accept_hdr(stream, check) else { return };
    let _ = ws.send(Message::text(format!("{{\"helper\":\"spindle-discord\",\"version\":\"{VERSION}\"}}")));
    let mut sent_any = false;
    loop {
        match ws.read() {
            Ok(Message::Text(text)) => {
                if let Ok(report) = serde_json::from_str::<Report>(&text) {
                    sent_any = true;
                    let _ = discord.send(report.track);
                }
            }
            Ok(Message::Close(_)) | Err(_) => break,
            Ok(_) => {}
        }
    }
    // Spindle closed (tab or app shut): stop showing the song.
    if sent_any {
        let _ = discord.send(None);
    }
}

// ---------- Starting with Windows ----------

#[cfg(windows)]
mod autostart {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;
    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const NAME: &str = "Spindle Discord status";
    const OWN: &str = r"Software\Spindle\DiscordHelper";

    pub fn enabled() -> bool {
        RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey_with_flags(RUN, KEY_READ)
            .and_then(|k| k.get_value::<String, _>(NAME))
            .is_ok()
    }

    pub fn set(on: bool) {
        let Ok(run) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN, KEY_WRITE) else { return };
        if on {
            if let Ok(exe) = std::env::current_exe() {
                let _ = run.set_value(NAME, &format!("\"{}\"", exe.display()));
            }
        } else {
            let _ = run.delete_value(NAME);
        }
    }

    /// On by default the first time it runs; after that, whatever was chosen in the tray.
    pub fn first_run() {
        let Ok((own, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(OWN) else { return };
        if own.get_value::<u32, _>("configured").is_err() {
            set(true);
            let _ = own.set_value("configured", &1u32);
        } else if enabled() {
            set(true); // Keeps the path right if the .exe was moved.
        }
    }
}

#[cfg(not(windows))]
mod autostart {
    pub fn enabled() -> bool {
        false
    }
    pub fn set(_: bool) {}
    pub fn first_run() {}
}

fn open(url: &str) {
    #[cfg(windows)]
    let _ = std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn();
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(url).spawn();
}

fn tray_icon() -> Option<Icon> {
    let decoder = png::Decoder::new(&include_bytes!("../assets/tray.png")[..]);
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).ok()?;
    buf.truncate(info.buffer_size());
    let rgba = match info.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::Rgb => buf.chunks(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        _ => return None,
    };
    Icon::from_rgba(rgba, info.width, info.height).ok()
}

fn main() {
    // One helper at a time: the port is the lock. If it's taken, one is already running.
    let Ok(listener) = TcpListener::bind(("127.0.0.1", PORT)) else { return };
    autostart::first_run();

    let event_loop = EventLoopBuilder::<Ui>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let (discord, rx) = mpsc::channel();
    let worker_proxy = proxy.clone();
    thread::spawn(move || discord_worker(rx, worker_proxy));
    thread::spawn(move || serve(listener, discord));
    let menu_proxy = proxy.clone();
    MenuEvent::set_event_handler(Some(move |e| {
        let _ = menu_proxy.send_event(Ui::Menu(e));
    }));

    let status = MenuItem::new("Waiting for a song on Spindle", false, None);
    let open_spindle = MenuItem::new("Open Spindle", true, None);
    let startup = CheckMenuItem::new("Start with Windows", cfg!(windows), autostart::enabled(), None);
    let quit = MenuItem::new("Quit", true, None);
    let menu = Menu::new();
    let _ = menu.append_items(&[
        &MenuItem::new(format!("Spindle Discord status {VERSION}"), false, None),
        &status,
        &PredefinedMenuItem::separator(),
        &open_spindle,
        &startup,
        &PredefinedMenuItem::separator(),
        &quit,
    ]);

    let mut tray = None;
    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            // The tray icon is made once the loop runs (required on some systems).
            Event::NewEvents(tao::event::StartCause::Init) => {
                let mut builder = TrayIconBuilder::new().with_menu(Box::new(menu.clone())).with_tooltip("Spindle Discord status");
                if let Some(icon) = tray_icon() {
                    builder = builder.with_icon(icon);
                }
                tray = builder.build().ok();
            }
            Event::UserEvent(Ui::Status(s)) => {
                status.set_text(&s);
                if let Some(t) = &tray {
                    let _ = t.set_tooltip(Some(format!("Spindle Discord status: {s}")));
                }
            }
            Event::UserEvent(Ui::Menu(e)) => {
                if e.id == open_spindle.id() {
                    open(SITE);
                } else if e.id == startup.id() {
                    autostart::set(startup.is_checked());
                } else if e.id == quit.id() {
                    tray.take();
                    *flow = ControlFlow::Exit;
                }
            }
            _ => {}
        }
    });
}
