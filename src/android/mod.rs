pub mod fft;
#[cfg(target_os = "android")]
pub mod jni_bridge;
pub mod mobile_ui;

use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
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
    pub oauth_query: Mutex<Option<String>>,
}

impl Default for SharedState {
    fn default() -> Self {
        Self {
            media: Mutex::new(MediaSnapshot::default()),
            fft_engine: Mutex::new(fft::SpectrumEngine::new()),
            last_real_fft_ms: AtomicU64::new(0),
            permissions: Mutex::new(PermissionStatus::default()),
            oauth_query: Mutex::new(None),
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

    // Media clock heartbeat (matches Windows media.rs 250ms cadence so synced lyrics stay locked)
    thread::spawn(|| {
        let mut last_sent_title = String::new();
        let mut last_sent_playing = false;
        loop {
            thread::sleep(Duration::from_millis(250));
            if let Some(app) = app_handle() {
                let snapshot = {
                    let guard = state().media.lock().unwrap();
                    let mut n = guard.now.clone();
                    if n.playing && n.dur > 0.0 {
                        let elapsed = guard.updated_at.elapsed().as_secs_f64();
                        n.pos = (n.pos + elapsed).min(n.dur);
                    }
                    n
                };

                if snapshot.playing
                    || snapshot.title != last_sent_title
                    || snapshot.playing != last_sent_playing
                {
                    last_sent_title = snapshot.title.clone();
                    last_sent_playing = snapshot.playing;
                    let _ = app.emit("now", &snapshot);
                }
            }
        }
    });

    // 30Hz audio spectrum thread: uses live Android Visualizer FFT when active,
    // or smoothly synthesizes reactive motion-graphic energy when DRM/permissions block capture.
    thread::spawn(|| {
        let start = Instant::now();
        let mut quiet_frames: u32 = 0;
        loop {
            thread::sleep(Duration::from_millis(33));
            let Some(app) = app_handle() else {
                continue;
            };

            let playing = state().media.lock().unwrap().now.playing;
            let real_age = now_millis().saturating_sub(state().last_real_fft_ms.load(Ordering::Relaxed));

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

pub fn update_permissions(notification_access: bool, audio_permission: bool, visualizer_active: bool) {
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

pub fn complete_oauth(query: String) {
    *state().oauth_query.lock().unwrap() = Some(query);
}

fn token_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("spotify_refresh_token.dat"))
}

// ============================================================================
// Halftone IPC Commands (exact contract compatibility with ui/*.js)
// ============================================================================

#[tauri::command]
pub fn cover() -> Response {
    let bytes = state().media.lock().unwrap().cover_bytes.clone();
    Response::new(bytes)
}

#[tauri::command]
pub fn control(action: String, pos: Option<f64>) -> Result<(), String> {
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

    #[cfg(target_os = "android")]
    {
        jni_bridge::open_external_url(&url)?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = url;
    }

    // Wait up to 3 minutes for the halftone://callback deep link to arrive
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

// Desktop-only commands kept as clean stubs so ui/*.js never hits missing-command errors

#[tauri::command]
pub fn window(_action: String) -> Result<(), String> {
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

#[tauri::command]
pub fn update_find() -> Result<Option<String>, String> {
    Ok(None)
}

#[tauri::command]
pub fn update_now() -> Result<(), String> {
    Ok(())
}

// Android-specific permission & setup commands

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
