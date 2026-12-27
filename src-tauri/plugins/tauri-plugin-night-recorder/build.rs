const COMMANDS: &[&str] = &["start", "status", "stop", "read_chunk", "discard"];

fn main() {
  tauri_plugin::Builder::new(COMMANDS)
    .android_path("android")
    .ios_path("ios")
    .build();
}
