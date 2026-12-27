const COMMANDS: &[&str] = &["start", "status", "stop", "read_chunk", "discard", "print_report", "health_status", "read_health", "health_connect_status", "read_health_connect", "wake_alarm_status", "wake_alarm_request_authorization", "wake_alarm_schedule", "wake_alarm_cancel", "wake_alarm_list"];

fn main() {
  tauri_plugin::Builder::new(COMMANDS)
    .android_path("android")
    .ios_path("ios")
    .build();
}
