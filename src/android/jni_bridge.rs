use super::{
    complete_oauth, emit_update_progress, update_cover, update_gyro, update_insets, update_media,
    update_permissions, update_real_fft,
};
use jni::objects::{GlobalRef, JByteArray, JClass, JFloatArray, JObject, JString, JValue};
use jni::sys::{jboolean, jdouble, jfloat, jint, JNI_FALSE, JNI_TRUE};
use jni::{JNIEnv, JavaVM};
use std::sync::{Mutex, OnceLock};

struct BridgeHandle {
    vm: JavaVM,
    bridge_obj: GlobalRef,
}

static BRIDGE: OnceLock<Mutex<Option<BridgeHandle>>> = OnceLock::new();

fn bridge_slot() -> &'static Mutex<Option<BridgeHandle>> {
    BRIDGE.get_or_init(|| Mutex::new(None))
}

pub fn is_attached() -> bool {
    bridge_slot().lock().unwrap().is_some()
}

fn jstring_to_string(env: &mut JNIEnv, s: JString) -> String {
    if s.is_null() {
        return String::new();
    }
    env.get_string(&s)
        .map(|js| js.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn take_java_exception(env: &mut JNIEnv) -> Option<String> {
    if !env.exception_check().unwrap_or(false) {
        return None;
    }
    let exc = env.exception_occurred().ok();
    let _ = env.exception_describe();
    let _ = env.exception_clear();
    if let Some(t) = exc {
        if let Ok(val) = env.call_method(&t, "toString", "()Ljava/lang/String;", &[]) {
            if let Ok(obj) = val.l() {
                let msg = jstring_to_string(env, JString::from(obj));
                if !msg.is_empty() {
                    return Some(msg);
                }
            }
        }
    }
    Some("Unhandled Java exception".into())
}

fn with_bridge<F, T>(f: F) -> Result<T, String>
where
    F: FnOnce(&mut JNIEnv, &JObject) -> Result<T, String>,
{
    let guard = bridge_slot().lock().unwrap();
    let Some(handle) = guard.as_ref() else {
        return Err("Android bridge is not attached yet.".into());
    };
    let mut env = handle
        .vm
        .attach_current_thread()
        .map_err(|e| format!("JNI attach failed: {e}"))?;
    let res = f(&mut env, handle.bridge_obj.as_obj());
    if let Some(java_err) = take_java_exception(&mut env) {
        log::error!("JNI Java exception: {java_err}");
        return Err(java_err);
    }
    res
}

// ============================================================================
// Rust -> Kotlin calls
// ============================================================================

pub fn set_immersive(enabled: bool) -> Result<(), String> {
    with_bridge(|env, obj| {
        env.call_method(
            obj,
            "setImmersive",
            "(Z)V",
            &[JValue::Bool(if enabled { JNI_TRUE } else { JNI_FALSE })],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn set_gyro_enabled(enabled: bool) -> Result<(), String> {
    with_bridge(|env, obj| {
        env.call_method(
            obj,
            "setGyroEnabled",
            "(Z)V",
            &[JValue::Bool(if enabled { JNI_TRUE } else { JNI_FALSE })],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn get_widget_config() -> Result<String, String> {
    with_bridge(|env, obj| {
        let res = env
            .call_method(obj, "getWidgetConfig", "()Ljava/lang/String;", &[])
            .map_err(|e| e.to_string())?;
        let json_obj = res.l().map_err(|e| e.to_string())?;
        Ok(jstring_to_string(env, JString::from(json_obj)))
    })
}

pub fn set_widget_config(layout: &str, bg_style: &str, show_controls: bool) -> Result<(), String> {
    with_bridge(|env, obj| {
        let j_layout = env.new_string(layout).map_err(|e| e.to_string())?;
        let j_bg = env.new_string(bg_style).map_err(|e| e.to_string())?;
        env.call_method(
            obj,
            "setWidgetConfig",
            "(Ljava/lang/String;Ljava/lang/String;Z)V",
            &[
                JValue::Object(&j_layout),
                JValue::Object(&j_bg),
                JValue::Bool(if show_controls { JNI_TRUE } else { JNI_FALSE }),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn pin_widget(size: &str) -> Result<String, String> {
    with_bridge(|env, obj| {
        let j_size = env.new_string(size).map_err(|e| e.to_string())?;
        let res = env
            .call_method(
                obj,
                "pinWidget",
                "(Ljava/lang/String;)Ljava/lang/String;",
                &[JValue::Object(&j_size)],
            )
            .map_err(|e| e.to_string())?;
        let msg_obj = res.l().map_err(|e| e.to_string())?;
        Ok(jstring_to_string(env, JString::from(msg_obj)))
    })
}

pub fn check_for_update(current_version: &str) -> Result<String, String> {
    with_bridge(|env, obj| {
        let j_ver = env.new_string(current_version).map_err(|e| e.to_string())?;
        let res = env
            .call_method(
                obj,
                "checkForUpdate",
                "(Ljava/lang/String;)Ljava/lang/String;",
                &[JValue::Object(&j_ver)],
            )
            .map_err(|e| e.to_string())?;
        let json_obj = res.l().map_err(|e| e.to_string())?;
        Ok(jstring_to_string(env, JString::from(json_obj)))
    })
}

pub fn install_pending_update() -> Result<(), String> {
    with_bridge(|env, obj| {
        let res = env
            .call_method(obj, "installPendingUpdate", "()Ljava/lang/String;", &[])
            .map_err(|e| e.to_string())?;
        let err_obj = res.l().map_err(|e| e.to_string())?;
        let err_msg = jstring_to_string(env, JString::from(err_obj));
        if err_msg.is_empty() {
            Ok(())
        } else {
            Err(err_msg)
        }
    })
}

pub fn dispatch_control(action: &str, pos: Option<f64>) -> Result<(), String> {
    with_bridge(|env, obj| {
        let j_action = env.new_string(action).map_err(|e| e.to_string())?;
        env.call_method(
            obj,
            "dispatchControl",
            "(Ljava/lang/String;D)V",
            &[
                JValue::Object(&j_action),
                JValue::Double(pos.unwrap_or(-1.0)),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn media_volume(set: Option<f32>) -> Option<f32> {
    with_bridge(|env, obj| {
        let arg = set.unwrap_or(-1.0);
        let res = env
            .call_method(obj, "mediaVolume", "(F)F", &[JValue::Float(arg)])
            .map_err(|e| e.to_string())?;
        let val = res.f().map_err(|e| e.to_string())?;
        if val < 0.0 || !val.is_finite() {
            Ok(None)
        } else {
            Ok(Some(val.clamp(0.0, 1.0)))
        }
    })
    .ok()
    .flatten()
}

pub fn open_external_url(url: &str) -> Result<(), String> {
    with_bridge(|env, obj| {
        let j_url = env.new_string(url).map_err(|e| e.to_string())?;
        env.call_method(
            obj,
            "openExternalUrl",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&j_url)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn save_media_card(name: &str, bytes: &[u8]) -> Result<(), String> {
    with_bridge(|env, obj| {
        let j_name = env.new_string(name).map_err(|e| e.to_string())?;
        let j_bytes = env.byte_array_from_slice(bytes).map_err(|e| e.to_string())?;
        let res = env
            .call_method(
                obj,
                "saveMediaCard",
                "(Ljava/lang/String;[B)Ljava/lang/String;",
                &[JValue::Object(&j_name), JValue::Object(&j_bytes)],
            )
            .map_err(|e| e.to_string())?;
        let err_obj = res.l().map_err(|e| e.to_string())?;
        let err_msg = jstring_to_string(env, JString::from(err_obj));
        if err_msg.is_empty() {
            Ok(())
        } else {
            Err(err_msg)
        }
    })
}

pub fn open_saved_cards() -> Result<(), String> {
    with_bridge(|env, obj| {
        env.call_method(obj, "openSavedCards", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn open_notification_settings() -> Result<(), String> {
    with_bridge(|env, obj| {
        env.call_method(obj, "openNotificationSettings", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn request_audio_permission() -> Result<(), String> {
    with_bridge(|env, obj| {
        env.call_method(obj, "requestAudioPermission", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn refresh_permissions() -> Result<(), String> {
    with_bridge(|env, obj| {
        env.call_method(obj, "pushPermissionStatus", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn force_refresh_media() -> Result<(), String> {
    with_bridge(|env, obj| {
        env.call_method(obj, "forceRefreshMedia", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

// ============================================================================
// Kotlin -> Rust JNI Entrypoints (package com.saurav.halftone, object HalftoneBridge)
// ============================================================================

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeRegisterBridge(
    env: JNIEnv,
    _class: JClass,
    bridge_obj: JObject,
) {
    let Ok(vm) = env.get_java_vm() else {
        log::error!("Failed to acquire JavaVM in nativeRegisterBridge");
        return;
    };
    let Ok(global) = env.new_global_ref(bridge_obj) else {
        log::error!("Failed to create GlobalRef in nativeRegisterBridge");
        return;
    };
    *bridge_slot().lock().unwrap() = Some(BridgeHandle {
        vm,
        bridge_obj: global,
    });
    log::info!("HalftoneBridge attached to Rust JNI successfully");
}

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeOnMediaUpdate(
    mut env: JNIEnv,
    _class: JClass,
    app: JString,
    title: JString,
    artist: JString,
    album: JString,
    playing: jboolean,
    pos: jdouble,
    dur: jdouble,
    seekable: jboolean,
    shuffle_state: jint,
    repeat_mode: JString,
) {
    let app_str = jstring_to_string(&mut env, app);
    let title_str = jstring_to_string(&mut env, title);
    let artist_str = jstring_to_string(&mut env, artist);
    let album_str = jstring_to_string(&mut env, album);
    let repeat_str = jstring_to_string(&mut env, repeat_mode);

    let shuffle = match shuffle_state {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    };
    let repeat = if repeat_str.is_empty() {
        None
    } else {
        Some(repeat_str)
    };

    update_media(
        app_str,
        title_str,
        artist_str,
        album_str,
        playing == JNI_TRUE,
        pos,
        dur,
        seekable == JNI_TRUE,
        shuffle,
        repeat,
    );
}

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeOnCoverUpdate(
    env: JNIEnv,
    _class: JClass,
    bytes: JByteArray,
) {
    if bytes.is_null() {
        update_cover(Vec::new());
        return;
    }
    let data = env.convert_byte_array(bytes).unwrap_or_default();
    update_cover(data);
}

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeOnFftUpdate(
    env: JNIEnv,
    _class: JClass,
    bands: JFloatArray,
) {
    if bands.is_null() {
        return;
    }
    let len = env.get_array_length(&bands).unwrap_or(0).max(0) as usize;
    if len == 0 {
        return;
    }
    let mut buf = vec![0.0f32; len];
    if env.get_float_array_region(&bands, 0, &mut buf).is_ok() {
        update_real_fft(&buf);
    }
}

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeOnGyroUpdate(
    _env: JNIEnv,
    _class: JClass,
    gx: jfloat,
    gy: jfloat,
    gz: jfloat,
) {
    update_gyro(gx, gy, gz);
}

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeOnPermissionUpdate(
    _env: JNIEnv,
    _class: JClass,
    notif_enabled: jboolean,
    audio_granted: jboolean,
    vis_active: jboolean,
) {
    update_permissions(
        notif_enabled == JNI_TRUE,
        audio_granted == JNI_TRUE,
        vis_active == JNI_TRUE,
    );
}

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeOnInsetsUpdate(
    _env: JNIEnv,
    _class: JClass,
    top_dp: jint,
    bottom_dp: jint,
    left_dp: jint,
    right_dp: jint,
) {
    update_insets(top_dp, bottom_dp, left_dp, right_dp);
}

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeOnDeepLink(
    mut env: JNIEnv,
    _class: JClass,
    query: JString,
) {
    let q = jstring_to_string(&mut env, query);
    if !q.is_empty() {
        complete_oauth(q);
    }
}

#[no_mangle]
pub extern "system" fn Java_com_saurav_halftone_HalftoneBridge_nativeOnUpdateProgress(
    mut env: JNIEnv,
    _class: JClass,
    percent: jint,
    message: JString,
) {
    let msg = jstring_to_string(&mut env, message);
    emit_update_progress(percent, msg);
}
