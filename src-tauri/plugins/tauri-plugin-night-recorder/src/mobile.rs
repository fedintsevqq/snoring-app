use serde::de::DeserializeOwned;
use tauri::{
  plugin::{PluginApi, PluginHandle},
  AppHandle, Runtime,
};

use crate::models::*;

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_night_recorder);

// initializes the Kotlin or Swift plugin classes
pub fn init<R: Runtime, C: DeserializeOwned>(
  _app: &AppHandle<R>,
  api: PluginApi<R, C>,
) -> crate::Result<NightRecorder<R>> {
  #[cfg(target_os = "android")]
  let handle = api.register_android_plugin("com.plugin.night_recorder", "ExamplePlugin")?;
  #[cfg(target_os = "ios")]
  let handle = api.register_ios_plugin(init_plugin_night_recorder)?;
  Ok(NightRecorder(handle))
}

/// Access to the night-recorder APIs.
pub struct NightRecorder<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> NightRecorder<R> {
    pub fn start(&self) -> crate::Result<RecorderStatus> {
        self.0.run_mobile_plugin("start", Empty {}).map_err(Into::into)
    }
    pub fn status(&self) -> crate::Result<RecorderStatus> {
        self.0.run_mobile_plugin("status", Empty {}).map_err(Into::into)
    }
    pub fn stop(&self) -> crate::Result<RecorderStatus> {
        self.0.run_mobile_plugin("stop", Empty {}).map_err(Into::into)
    }
    pub fn read_chunk(&self, payload: ReadChunkRequest) -> crate::Result<Chunk> {
        self.0.run_mobile_plugin("readChunk", payload).map_err(Into::into)
    }
    pub fn discard(&self, payload: DiscardRequest) -> crate::Result<Empty> {
        self.0.run_mobile_plugin("discard", payload).map_err(Into::into)
    }
    pub fn print_report(&self, payload: PrintReportRequest) -> crate::Result<Empty> { self.0.run_mobile_plugin("printReport", payload).map_err(Into::into) }
}
