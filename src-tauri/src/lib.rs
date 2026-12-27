#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    tauri::Builder::default()
        .plugin(tauri_plugin_night_recorder::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .run(tauri::generate_context!())
        .expect("Failed to start XrapaNet mobile");

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    desktop::run();
}
