use tauri::{
  plugin::{Builder, TauriPlugin},
  Manager, Runtime,
};

pub use models::*;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod commands;
mod error;
mod models;

pub use error::{Error, Result};

#[cfg(desktop)]
use desktop::NightRecorder;
#[cfg(mobile)]
use mobile::NightRecorder;

/// Extensions to [`tauri::App`], [`tauri::AppHandle`] and [`tauri::Window`] to access the night-recorder APIs.
pub trait NightRecorderExt<R: Runtime> {
  fn night_recorder(&self) -> &NightRecorder<R>;
}

impl<R: Runtime, T: Manager<R>> crate::NightRecorderExt<R> for T {
  fn night_recorder(&self) -> &NightRecorder<R> {
    self.state::<NightRecorder<R>>().inner()
  }
}

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
  Builder::new("night-recorder")
    .invoke_handler(tauri::generate_handler![commands::start, commands::status, commands::stop, commands::read_chunk, commands::discard, commands::print_report, commands::health_status, commands::read_health, commands::health_connect_status, commands::read_health_connect, commands::wake_alarm_status, commands::wake_alarm_request_authorization, commands::wake_alarm_schedule, commands::wake_alarm_cancel, commands::wake_alarm_list])
    .setup(|app, api| {
      #[cfg(mobile)]
      let night_recorder = mobile::init(app, api)?;
      #[cfg(desktop)]
      let night_recorder = desktop::init(app, api)?;
      app.manage(night_recorder);
      Ok(())
    })
    .build()
}
