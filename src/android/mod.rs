pub mod fft;
#[cfg(target_os = "android")]
pub mod jni_bridge;
pub mod mobile_ui;

use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager};

pub const BANDS: usize = 48;

#[derive(Clone, Debug, Serialize)]
pub struct Now {
    pub app: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub playing: bool,
    pub pos: f64,
    pub dur: f64,
    pub seekable: bool,
    pub shuffle: Option<bool>,
    pub repeat: Option<String>,
    pub cover: i32,
}

impl Default for Now {
    fn default() -> Self {
        Self {
            app: String::new(),
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            playing: false,
            pos: 0.0,
            dur: 0.0,
            seekable: false,
            shuffle: None,
            repeat: None,
            cover: -1,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionStatus {
    pub notification_access: bool,
    pub audio_permission: bool,
    pub visualizer_active: bool,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct SafeAreaInsets {
    pub top: i32,
    pub bottom: i32,
    pub left: i32,
    pub right: i32,
}

impl Default for SafeAreaInsets {
    fn default() -> Self {
        Self {
            top: 38,
            bottom: 20,
            left: 0,
            right: 0,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetConfig {
    pub layout: String,
    pub bg_style: String,
    pub show_controls: bool,
    #[serde(default)]
    pub widget_count: i32,
}

impl Default for WidgetConfig {
    fn default() -> Self {
        Self {
            layout: "both".into(),
            bg_style: "amoled".into(),
            show_controls: true,
            widget_count: 0,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub percent: i32,
    pub message: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateCheckPayload {
    ok: bool,
    #[serde(default)]
    update_version: String,
    #[serde(default)]
    error: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    pub bridge_attached: bool,
    pub notification_access: bool,
    pub audio_permission: bool,
    pub visualizer_active: bool,
    pub sandbox_mode: bool,
    pub active_app: String,
    pub active_title: String,
    pub active_artist: String,
    pub playing: bool,
    pub pos: f64,
    pub dur: f64,
    pub cover_bytes_len: usize,
    pub insets: SafeAreaInsets,
}

pub struct MediaSnapshot {
    pub now: Now,
    pub updated_at: Instant,
    pub cover_counter: i32,
    pub cover_hash: u64,
    pub cover_bytes: Vec<u8>,
}

impl Default for MediaSnapshot {
    fn default() -> Self {
        Self {
            now: Now::default(),
            updated_at: Instant::now(),
            cover_counter: -1,
            cover_hash: 0,
            cover_bytes: Vec::new(),
        }
    }
}

pub struct SharedState {
    pub media: Mutex<MediaSnapshot>,
    pub fft_engine: Mutex<fft::SpectrumEngine>,
    pub last_real_fft_ms: AtomicU64,
    pub permissions: Mutex<PermissionStatus>,
    pub insets: Mutex<SafeAreaInsets>,
    pub oauth_query: Mutex<Option<String>>,
    pub sandbox_active: AtomicBool,
    pub immersive: AtomicBool,
    pub gyro_x: AtomicU32,
    pub gyro_y: AtomicU32,
    pub gyro_z: AtomicU32,
    pub gyro_dirty: AtomicBool,
    pub widget_cfg: Mutex<WidgetConfig>,
}

impl Default for SharedState {
    fn default() -> Self {
        Self {
            media: Mutex::new(MediaSnapshot::default()),
            fft_engine: Mutex::new(fft::SpectrumEngine::new()),
            last_real_fft_ms: AtomicU64::new(0),
            permissions: Mutex::new(PermissionStatus::default()),
            insets: Mutex::new(SafeAreaInsets::default()),
            oauth_query: Mutex::new(None),
            sandbox_active: AtomicBool::new(false),
            immersive: AtomicBool::new(false),
            gyro_x: AtomicU32::new(0f32.to_bits()),
            gyro_y: AtomicU32::new(0f32.to_bits()),
            gyro_z: AtomicU32::new(0f32.to_bits()),
            gyro_dirty: AtomicBool::new(false),
            widget_cfg: Mutex::new(WidgetConfig::default()),
        }
    }
}

static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static STATE: OnceLock<SharedState> = OnceLock::new();

pub fn state() -> &'static SharedState {
    STATE.get_or_init(SharedState::default)
}

pub fn app_handle() -> Option<&'static AppHandle> {
    APP_HANDLE.get()
}

pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn init(handle: AppHandle) {
    let _ = APP_HANDLE.set(handle);
    let _ = STATE.get_or_init(SharedState::default);

    thread::spawn(|| {
        let mut last_sent_title = String::new();
        let mut last_sent_playing = false;
        let mut last_sent_cover: i32 = -2;
        loop {
            thread::sleep(Duration::from_millis(250));
            if let Some(app) = app_handle() {
                let snapshot = current_interpolated_now();
                if snapshot.playing
                    || snapshot.title != last_sent_title
                    || snapshot.playing != last_sent_playing
                    || snapshot.cover != last_sent_cover
                {
                    last_sent_title = snapshot.title.clone();
                    last_sent_playing = snapshot.playing;
                    last_sent_cover = snapshot.cover;
                    let _ = app.emit("now", &snapshot);
                }
            }
        }
    });

    thread::spawn(|| {
        let start = Instant::now();
        let mut quiet_frames: u32 = 0;
        loop {
            thread::sleep(Duration::from_millis(33));
            let Some(app) = app_handle() else {
                continue;
            };

            let playing = state().media.lock().unwrap().now.playing;
            let real_age =
                now_millis().saturating_sub(state().last_real_fft_ms.load(Ordering::Relaxed));

            let out = {
                let mut engine = state().fft_engine.lock().unwrap();
                if real_age < 350 {
                    quiet_frames = 0;
                    Some(engine.current_smoothed())
                } else if playing {
                    quiet_frames = 0;
                    Some(engine.fallback_groove(start.elapsed().as_secs_f32()))
                } else {
                    quiet_frames = quiet_frames.saturating_add(1);
                    if quiet_frames <= 12 {
                        Some(engine.decay_to_zero())
                    } else {
                        None
                    }
                }
            };

            if let Some(bands) = out {
                let _ = app.emit("fft", bands);
            }
        }
    });

    thread::spawn(|| {
        let mut last = [0.0f32; 3];
        loop {
            thread::sleep(Duration::from_millis(16));
            let Some(app) = app_handle() else {
                continue;
            };
            if !state().gyro_dirty.swap(false, Ordering::Relaxed) {
                continue;
            }
            let cur = read_gyro();
            let moved = (cur[0] - last[0]).abs() > 0.0015
                || (cur[1] - last[1]).abs() > 0.0015
                || (cur[2] - last[2]).abs() > 0.0015
                || (cur == [0.0, 0.0, 0.0] && last != [0.0, 0.0, 0.0]);
            if moved {
                last = cur;
                let _ = app.emit("gyro", cur);
            }
        }
    });
}

pub fn update_gyro(gx: f32, gy: f32, gz: f32) {
    let x = if gx.is_finite() { gx.clamp(-1.0, 1.0) } else { 0.0 };
    let y = if gy.is_finite() { gy.clamp(-1.0, 1.0) } else { 0.0 };
    let z = if gz.is_finite() { gz.clamp(-1.0, 1.0) } else { 0.0 };
    let st = state();
    st.gyro_x.store(x.to_bits(), Ordering::Relaxed);
    st.gyro_y.store(y.to_bits(), Ordering::Relaxed);
    st.gyro_z.store(z.to_bits(), Ordering::Relaxed);
    st.gyro_dirty.store(true, Ordering::Relaxed);
}

pub fn read_gyro() -> [f32; 3] {
    let st = state();
    [
        f32::from_bits(st.gyro_x.load(Ordering::Relaxed)),
        f32::from_bits(st.gyro_y.load(Ordering::Relaxed)),
        f32::from_bits(st.gyro_z.load(Ordering::Relaxed)),
    ]
}

pub fn current_interpolated_now() -> Now {
    let guard = state().media.lock().unwrap();
    let mut n = guard.now.clone();
    if n.playing && n.dur > 0.0 {
        let elapsed = guard.updated_at.elapsed().as_secs_f64();
        n.pos = (n.pos + elapsed).min(n.dur);
    }
    n
}

pub fn update_media(
    app_name: String,
    title: String,
    artist: String,
    album: String,
    playing: bool,
    pos: f64,
    dur: f64,
    seekable: bool,
    shuffle: Option<bool>,
    repeat: Option<String>,
) {
    if state().sandbox_active.load(Ordering::Relaxed) && app_name != "Sandbox Test" {
        return;
    }

    let emitted = {
        let mut guard = state().media.lock().unwrap();
        let same_track = guard.now.title == title && guard.now.artist == artist;
        if !same_track && title.is_empty() {
            guard.cover_bytes.clear();
            guard.cover_hash = 0;
            guard.cover_counter = -1;
        }
        guard.now = Now {
            app: app_name,
            title,
            artist,
            album,
            playing,
            pos: pos.max(0.0),
            dur: dur.max(0.0),
            seekable,
            shuffle,
            repeat,
            cover: guard.cover_counter,
        };
        guard.updated_at = Instant::now();
        guard.now.clone()
    };

    if let Some(app) = app_handle() {
        let _ = app.emit("now", &emitted);
    }
}

pub fn update_cover(bytes: Vec<u8>) {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    let hash = hasher.finish();

    let emitted = {
        let mut guard = state().media.lock().unwrap();
        if bytes.is_empty() {
            if guard.cover_bytes.is_empty() {
                return;
            }
            guard.cover_bytes.clear();
            guard.cover_hash = 0;
            guard.cover_counter = -1;
            guard.now.cover = -1;
        } else {
            if guard.cover_hash == hash && !guard.cover_bytes.is_empty() {
                return;
            }
            guard.cover_bytes = bytes;
            guard.cover_hash = hash;
            guard.cover_counter = if guard.cover_counter < 0 {
                1
            } else {
                guard.cover_counter.wrapping_add(1).max(1)
            };
            guard.now.cover = guard.cover_counter;
        }
        guard.now.clone()
    };

    if let Some(app) = app_handle() {
        let _ = app.emit("now", &emitted);
    }
}

pub fn update_real_fft(raw_bands: &[f32]) {
    state()
        .last_real_fft_ms
        .store(now_millis(), Ordering::Relaxed);
    let mut engine = state().fft_engine.lock().unwrap();
    engine.ingest_bands(raw_bands);
}

pub fn update_permissions(
    notification_access: bool,
    audio_permission: bool,
    visualizer_active: bool,
) {
    let status = PermissionStatus {
        notification_access,
        audio_permission,
        visualizer_active,
    };
    *state().permissions.lock().unwrap() = status.clone();
    if let Some(app) = app_handle() {
        let _ = app.emit("android-permissions", &status);
    }
}

pub fn update_insets(top: i32, bottom: i32, left: i32, right: i32) {
    let insets = SafeAreaInsets {
        top: top.max(0),
        bottom: bottom.max(0),
        left: left.max(0),
        right: right.max(0),
    };
    *state().insets.lock().unwrap() = insets;
    if let Some(app) = app_handle() {
        let _ = app.emit("android-insets", &insets);
    }
}

pub fn emit_update_progress(percent: i32, message: String) {
    if let Some(app) = app_handle() {
        let _ = app.emit("android-update-progress", UpdateProgress { percent, message });
    }
}

pub fn complete_oauth(query: String) {
    *state().oauth_query.lock().unwrap() = Some(query);
}

fn parse_update_check_json(raw: &str) -> Result<Option<String>, String> {
    let payload: UpdateCheckPayload =
        serde_json::from_str(raw).map_err(|e| format!("Invalid update response: {e}"))?;
    if !payload.ok {
        return Err(if payload.error.is_empty() {
            "Failed to check GitHub releases.".into()
        } else {
            payload.error
        });
    }
    if payload.update_version.trim().is_empty() {
        Ok(None)
    } else {
        Ok(Some(payload.update_version))
    }
}

fn parse_widget_config_json(raw: &str) -> WidgetConfig {
    serde_json::from_str(raw).unwrap_or_default()
}

fn token_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("spotify_refresh_token.dat"))
}

pub fn extract_loopback_port(url: &str) -> Option<u16> {
    let query = url.split_once('?')?.1;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=')?;
        if k == "redirect_uri" {
            let decoded = percent_decode(v);
            let rest = decoded
                .strip_prefix("http://127.0.0.1:")
                .or_else(|| decoded.strip_prefix("http://localhost:"))?;
            let port_str: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            return port_str.parse::<u16>().ok();
        }
    }
    None
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(val) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(val);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn spawn_local_oauth_listener(port: u16) -> Option<()> {
    let listener = TcpListener::bind(("127.0.0.1", port)).ok()?;
    let _ = listener.set_nonblocking(true);
    thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(180);
        while Instant::now() < deadline {
            if state().oauth_query.lock().unwrap().is_some() {
                return;
            }
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                    let mut buf = [0u8; 4096];
                    if let Ok(n) = stream.read(&mut buf) {
                        let req = String::from_utf8_lossy(&buf[..n]);
                        if let Some(first_line) = req.lines().next() {
                            if let Some(path) = first_line.split_whitespace().nth(1) {
                                if let Some((_, query)) = path.split_once('?') {
                                    complete_oauth(query.to_string());
                                    let body = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><body style='background:#000;color:#f0ad6b;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0;text-align:center'><div><h2>Halftone Connected</h2><p style='color:#ccc'>Return to the Halftone app.</p></div></body>";
                                    let resp = format!(
                                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                        body.len(),
                                        body
                                    );
                                    let _ = stream.write_all(resp.as_bytes());
                                    return;
                                }
                            }
                        }
                    }
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(100));
                }
                Err(_) => return,
            }
        }
    });
    Some(())
}

fn generate_sandbox_cover_bmp() -> Vec<u8> {
    let w: u32 = 64;
    let h: u32 = 64;
    let pixel_bytes = w * h * 3;
    let file_size = 54 + pixel_bytes;
    let mut bmp = Vec::with_capacity(file_size as usize);

    bmp.extend_from_slice(b"BM");
    bmp.extend_from_slice(&file_size.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&54u32.to_le_bytes());

    bmp.extend_from_slice(&40u32.to_le_bytes());
    bmp.extend_from_slice(&(w as i32).to_le_bytes());
    bmp.extend_from_slice(&(h as i32).to_le_bytes());
    bmp.extend_from_slice(&1u16.to_le_bytes());
    bmp.extend_from_slice(&24u16.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&pixel_bytes.to_le_bytes());
    bmp.extend_from_slice(&2835i32.to_le_bytes());
    bmp.extend_from_slice(&2835i32.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());

    for y in 0..h {
        for x in 0..w {
            let dx = x as f32 - 32.0;
            let dy = y as f32 - 32.0;
            let dist = (dx * dx + dy * dy).sqrt();
            let ring = ((dist * 0.45).sin() * 0.5 + 0.5).powf(1.5);
            let glow = (1.0 - (dist / 36.0)).clamp(0.0, 1.0);
            let r = (24.0 + glow * 216.0 + ring * 15.0).clamp(0.0, 255.0) as u8;
            let g = (18.0 + glow * 140.0 + ring * 25.0).clamp(0.0, 255.0) as u8;
            let b = (28.0 + glow * 64.0 + (1.0 - glow) * 40.0).clamp(0.0, 255.0) as u8;
            bmp.push(b);
            bmp.push(g);
            bmp.push(r);
        }
    }
    bmp
}

// ============================================================================
// Halftone IPC Commands
// ============================================================================

#[tauri::command]
pub fn cover() -> Response {
    let bytes = state().media.lock().unwrap().cover_bytes.clone();
    Response::new(bytes)
}

#[tauri::command]
pub fn control(action: String, pos: Option<f64>) -> Result<(), String> {
    if state().sandbox_active.load(Ordering::Relaxed) {
        let mut guard = state().media.lock().unwrap();
        match action.as_str() {
            "toggle" => {
                if guard.now.playing {
                    let elapsed = guard.updated_at.elapsed().as_secs_f64();
                    guard.now.pos = (guard.now.pos + elapsed).min(guard.now.dur);
                }
                guard.now.playing = !guard.now.playing;
                guard.updated_at = Instant::now();
            }
            "play" => {
                guard.now.playing = true;
                guard.updated_at = Instant::now();
            }
            "pause" => {
                let elapsed = guard.updated_at.elapsed().as_secs_f64();
                guard.now.pos = (guard.now.pos + elapsed).min(guard.now.dur);
                guard.now.playing = false;
                guard.updated_at = Instant::now();
            }
            "seek" => {
                if let Some(p) = pos {
                    guard.now.pos = p.clamp(0.0, guard.now.dur.max(1.0));
                    guard.updated_at = Instant::now();
                }
            }
            _ => {}
        }
        let emitted = guard.now.clone();
        drop(guard);
        if let Some(app) = app_handle() {
            let _ = app.emit("now", &emitted);
        }
        return Ok(());
    }

    #[cfg(target_os = "android")]
    {
        jni_bridge::dispatch_control(&action, pos)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (action, pos);
        Ok(())
    }
}

#[tauri::command]
pub fn volume(_app: Option<String>, set: Option<f32>) -> Option<f32> {
    let clamped = set.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0));
    #[cfg(target_os = "android")]
    {
        jni_bridge::media_volume(clamped)
    }
    #[cfg(not(target_os = "android"))]
    {
        clamped.or(Some(0.75))
    }
}

#[tauri::command]
pub fn own(title: String, pos: f64, dur: f64, playing: bool) {
    if !title.is_empty() {
        let mut guard = state().media.lock().unwrap();
        guard.now.title = title;
        guard.now.pos = pos.max(0.0);
        guard.now.dur = dur.max(0.0);
        guard.now.playing = playing;
        guard.updated_at = Instant::now();
    }
}

#[tauri::command]
pub fn open(url: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        jni_bridge::open_external_url(&url)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = url;
        Ok(())
    }
}

#[tauri::command]
pub async fn sign_in(url: String) -> Result<String, String> {
    *state().oauth_query.lock().unwrap() = None;

    if let Some(port) = extract_loopback_port(&url) {
        let _ = spawn_local_oauth_listener(port);
    }

    #[cfg(target_os = "android")]
    {
        jni_bridge::open_external_url(&url)?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = url;
    }

    for _ in 0..900 {
        if let Some(q) = state().oauth_query.lock().unwrap().take() {
            return Ok(q);
        }
        thread::sleep(Duration::from_millis(200));
    }
    Err("Sign-in timed out. Please try again.".into())
}

#[tauri::command]
pub fn token(app: AppHandle, value: Option<String>) -> Result<Option<String>, String> {
    let path = token_path(&app)?;
    match value {
        Some(v) if v.is_empty() => {
            let _ = fs::remove_file(&path);
            Ok(None)
        }
        Some(v) => {
            fs::write(&path, v.as_bytes()).map_err(|e| e.to_string())?;
            Ok(Some(v))
        }
        None => match fs::read_to_string(&path) {
            Ok(s) if !s.trim().is_empty() => Ok(Some(s)),
            _ => Ok(None),
        },
    }
}

#[tauri::command]
pub fn save_card(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let name = request
        .headers()
        .get("name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("halftone-card.png")
        .to_string();

    let bytes: Vec<u8> = match request.body() {
        InvokeBody::Raw(data) => data.clone(),
        InvokeBody::Json(_) => return Err("Expected raw binary media card payload".into()),
    };

    #[cfg(target_os = "android")]
    {
        let _ = app;
        jni_bridge::save_media_card(&name, &bytes)
    }
    #[cfg(not(target_os = "android"))]
    {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        fs::write(dir.join(name), bytes).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn show_cards() -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        jni_bridge::open_saved_cards()
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(())
    }
}

// ============================================================================
// In-App GitHub Releases Updater (connected to monkey8D8luffy/halftone)
// ============================================================================

#[tauri::command]
pub async fn update_find() -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        let current = env!("CARGO_PKG_VERSION").to_string();
        let raw = tauri::async_runtime::spawn_blocking(move || {
            jni_bridge::check_for_update(&current)
        })
        .await
        .map_err(|e| format!("Update worker failed: {e}"))??;
        parse_update_check_json(&raw)
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub async fn update_now() -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        tauri::async_runtime::spawn_blocking(jni_bridge::install_pending_update)
            .await
            .map_err(|e| format!("Update install worker failed: {e}"))?
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(())
    }
}

// ============================================================================
// Window / Immersive Fullscreen command
// ============================================================================

#[tauri::command]
pub fn window(action: String) -> Result<(), String> {
    let next = match action.as_str() {
        "focus-on" => Some(true),
        "focus-off" => Some(false),
        "fullscreen" => Some(!state().immersive.load(Ordering::Relaxed)),
        _ => None,
    };

    if let Some(immersive) = next {
        state().immersive.store(immersive, Ordering::Relaxed);
        #[cfg(target_os = "android")]
        {
            let _ = jni_bridge::set_immersive(immersive);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn widget_at() -> Option<(f64, f64)> {
    None
}

#[tauri::command]
pub fn wallpaper(_on: bool) -> Result<String, String> {
    Err("Desktop wallpaper mode is Windows-only.".into())
}

#[tauri::command]
pub fn paper(_copy: Option<bool>) -> Response {
    Response::new(Vec::new())
}

#[tauri::command]
pub fn wall_keys(_x: f64, _y: f64, _wide: f64, _high: f64) {}

#[tauri::command]
pub fn startup(_set: Option<bool>) -> Result<bool, String> {
    Ok(false)
}

#[tauri::command]
pub fn presence(_id: String, _activity: Option<serde_json::Value>) -> Result<(), String> {
    Ok(())
}

// ============================================================================
// Android-specific permission, safe-area, gyro, widget, diagnostics & sandbox
// ============================================================================

#[tauri::command]
pub fn android_widget_config() -> WidgetConfig {
    #[cfg(target_os = "android")]
    {
        if let Ok(raw) = jni_bridge::get_widget_config() {
            let parsed = parse_widget_config_json(&raw);
            *state().widget_cfg.lock().unwrap() = parsed.clone();
            return parsed;
        }
    }
    state().widget_cfg.lock().unwrap().clone()
}

#[tauri::command]
pub fn android_set_widget_config(
    layout: String,
    bg_style: String,
    show_controls: bool,
) -> Result<(), String> {
    {
        let mut guard = state().widget_cfg.lock().unwrap();
        guard.layout = layout.clone();
        guard.bg_style = bg_style.clone();
        guard.show_controls = show_controls;
    }
    #[cfg(target_os = "android")]
    {
        jni_bridge::set_widget_config(&layout, &bg_style, show_controls)
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(())
    }
}

#[tauri::command]
pub fn android_pin_widget(size: String) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        jni_bridge::pin_widget(&size)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = size;
        Ok("Widget pinning is available on Android.".into())
    }
}

#[tauri::command]
pub fn android_set_gyro(enabled: bool) -> Result<(), String> {
    if !enabled {
        update_gyro(0.0, 0.0, 0.0);
    }
    #[cfg(target_os = "android")]
    {
        jni_bridge::set_gyro_enabled(enabled)
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(())
    }
}

#[tauri::command]
pub fn android_permission_status() -> PermissionStatus {
    #[cfg(target_os = "android")]
    {
        let _ = jni_bridge::refresh_permissions();
    }
    state().permissions.lock().unwrap().clone()
}

#[tauri::command]
pub fn android_open_notification_settings() -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        jni_bridge::open_notification_settings()
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(())
    }
}

#[tauri::command]
pub fn android_request_audio_permission() -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        jni_bridge::request_audio_permission()
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(())
    }
}

#[tauri::command]
pub fn android_insets() -> SafeAreaInsets {
    *state().insets.lock().unwrap()
}

#[tauri::command]
pub fn android_refresh_media() -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        jni_bridge::force_refresh_media()
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(())
    }
}

#[tauri::command]
pub fn android_diagnostics() -> Diagnostics {
    #[cfg(target_os = "android")]
    {
        let _ = jni_bridge::refresh_permissions();
        let _ = jni_bridge::force_refresh_media();
    }

    let perms = state().permissions.lock().unwrap().clone();
    let insets = *state().insets.lock().unwrap();
    let now = current_interpolated_now();
    let cover_bytes_len = state().media.lock().unwrap().cover_bytes.len();

    #[cfg(target_os = "android")]
    let bridge_attached = jni_bridge::is_attached();
    #[cfg(not(target_os = "android"))]
    let bridge_attached = false;

    Diagnostics {
        bridge_attached,
        notification_access: perms.notification_access,
        audio_permission: perms.audio_permission,
        visualizer_active: perms.visualizer_active,
        sandbox_mode: state().sandbox_active.load(Ordering::Relaxed),
        active_app: now.app,
        active_title: now.title,
        active_artist: now.artist,
        playing: now.playing,
        pos: now.pos,
        dur: now.dur,
        cover_bytes_len,
        insets,
    }
}

#[tauri::command]
pub fn android_sandbox_test(enable: bool) -> Result<(), String> {
    state().sandbox_active.store(enable, Ordering::Relaxed);
    if enable {
        update_cover(generate_sandbox_cover_bmp());
        update_media(
            "Sandbox Test".into(),
            "Blinding Lights".into(),
            "The Weeknd".into(),
            "After Hours".into(),
            true,
            28.0,
            200.0,
            true,
            Some(false),
            Some("off".into()),
        );
    } else {
        update_cover(Vec::new());
        update_media(
            String::new(),
            String::new(),
            String::new(),
            String::new(),
            false,
            0.0,
            0.0,
            false,
            None,
            None,
        );
        #[cfg(target_os = "android")]
        {
            let _ = jni_bridge::force_refresh_media();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_loopback_port_encoded_and_plain() {
        let encoded = "https://accounts.spotify.com/authorize?client_id=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A43821%2Fcallback&state=xyz";
        assert_eq!(extract_loopback_port(encoded), Some(43821));

        let plain = "https://accounts.spotify.com/authorize?redirect_uri=http://localhost:8888/cb";
        assert_eq!(extract_loopback_port(plain), Some(8888));

        let custom = "https://accounts.spotify.com/authorize?redirect_uri=halftone://callback";
        assert_eq!(extract_loopback_port(custom), None);
    }

    #[test]
    fn test_update_check_json_parsing() {
        let newer = r#"{"ok":true,"updateVersion":"0.5.12","apkUrl":"https://example.com/a.apk"}"#;
        assert_eq!(parse_update_check_json(newer).unwrap(), Some("0.5.12".into()));

        let latest = r#"{"ok":true,"updateVersion":"","apkUrl":""}"#;
        assert_eq!(parse_update_check_json(latest).unwrap(), None);

        let err = r#"{"ok":false,"error":"No releases"}"#;
        assert_eq!(parse_update_check_json(err).unwrap_err(), "No releases");
    }

    #[test]
    fn test_widget_config_parsing() {
        let raw = r#"{"layout":"kinetic","bgStyle":"clear","showControls":false,"widgetCount":2}"#;
        let cfg = parse_widget_config_json(raw);
        assert_eq!(cfg.layout, "kinetic");
        assert_eq!(cfg.bg_style, "clear");
        assert!(!cfg.show_controls);
        assert_eq!(cfg.widget_count, 2);
    }

    #[test]
    fn test_gyro_clamping_and_storage() {
        update_gyro(2.5, -1.8, f32::NAN);
        assert_eq!(read_gyro(), [1.0, -1.0, 0.0]);
        update_gyro(0.25, -0.5, 0.1);
        assert_eq!(read_gyro(), [0.25, -0.5, 0.1]);
    }

    #[test]
    fn test_media_and_cover_pipeline() {
        let bmp = generate_sandbox_cover_bmp();
        assert_eq!(&bmp[0..2], b"BM");
        assert_eq!(bmp.len(), 54 + 64 * 64 * 3);

        update_cover(bmp);
        update_media(
            "Spotify".into(),
            "Blinding Lights".into(),
            "The Weeknd".into(),
            "After Hours".into(),
            true,
            12.5,
            200.0,
            true,
            Some(false),
            Some("off".into()),
        );

        let snap = current_interpolated_now();
        assert_eq!(snap.app, "Spotify");
        assert_eq!(snap.title, "Blinding Lights");
        assert!(snap.playing);
        assert!(snap.cover >= 1);
        assert!(snap.pos >= 12.5);
    }

    #[test]
    fn test_fft_engine_48_bands_and_decay() {
        let mut engine = fft::SpectrumEngine::new();
        let groove = engine.fallback_groove(1.25);
        assert_eq!(groove.len(), BANDS);
        assert!(groove.iter().any(|&v| v > 0.05));
        assert!(groove.iter().all(|&v| v >= 0.0 && v <= 1.0));

        let mut decayed = vec![1.0; BANDS];
        for _ in 0..40 {
            decayed = engine.decay_to_zero();
        }
        assert!(decayed.iter().all(|&v| v == 0.0));
    }
}
