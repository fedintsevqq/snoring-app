use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::models::*;

pub fn init<R: Runtime, C: DeserializeOwned>(
  app: &AppHandle<R>,
  _api: PluginApi<R, C>,
) -> crate::Result<NightRecorder<R>> {
  Ok(NightRecorder(app.clone()))
}

/// Access to the night-recorder APIs.
pub struct NightRecorder<R: Runtime>(AppHandle<R>);

impl<R: Runtime> NightRecorder<R> {
    pub fn start(&self) -> crate::Result<RecorderStatus> { Err(crate::Error::Unsupported) }
    pub fn status(&self) -> crate::Result<RecorderStatus> { Err(crate::Error::Unsupported) }
    pub fn stop(&self) -> crate::Result<RecorderStatus> { Err(crate::Error::Unsupported) }
    pub fn read_chunk(&self, _payload: ReadChunkRequest) -> crate::Result<Chunk> { Err(crate::Error::Unsupported) }
    pub fn discard(&self, _payload: DiscardRequest) -> crate::Result<Empty> { Err(crate::Error::Unsupported) }
    pub fn print_report(&self, _payload: PrintReportRequest) -> crate::Result<Empty> { Err(crate::Error::Unsupported) }

    pub async fn health_status(&self) -> crate::Result<HealthAvailability> {
        Ok(HealthAvailability { state: "unavailable".into() })
    }
    pub async fn read_health(&self, _payload: HealthNightRequest) -> crate::Result<HealthNightResult> {
        Ok(HealthNightResult::unavailable())
    }

    pub async fn health_connect_status(&self) -> crate::Result<HealthAvailability> {
        Ok(HealthAvailability { state: "unavailable".into() })
    }
    pub async fn read_health_connect(&self, _payload: HealthNightRequest) -> crate::Result<HealthNightResult> {
        Ok(HealthNightResult::unavailable())
    }
}
