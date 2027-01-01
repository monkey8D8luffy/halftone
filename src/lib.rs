mod android;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "android")]
    {
        android_logger::init_once(
            android_logger::Config::default()
                .with_max_level(log::LevelFilter::Info)
                .with_tag("HalftoneRust"),
        );
    }

    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            android::init(handle);

            let builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .initialization_script(android::mobile_ui::ANDROID_INIT_SCRIPT);

            #[cfg(not(target_os = "android"))]
            let builder = builder.title("Halftone").inner_size(420.0, 860.0);

            builder.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            android::cover,
            android::control,
            android::volume,
            android::own,
            android::open,
            android::sign_in,
            android::token,
            android::save_card,
            android::show_cards,
            android::window,
            android::widget_at,
            android::wallpaper,
            android::paper,
            android::wall_keys,
            android::startup,
            android::presence,
            android::update_find,
            android::update_now,
            android::android_permission_status,
            android::android_open_notification_settings,
            android::android_request_audio_permission,
            android::android_insets,
            android::android_diagnostics,
            android::android_refresh_media,
            android::android_sandbox_test,
            android::android_set_gyro,
            android::android_widget_config,
            android::android_set_widget_config,
            android::android_pin_widget,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Halftone");
}
