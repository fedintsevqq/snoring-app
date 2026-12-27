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

    pub async fn health_status(&self) -> crate::Result<HealthAvailability> {
        #[cfg(target_os = "ios")]
        { self.0.run_mobile_plugin_async("healthStatus", Empty {}).await.map_err(Into::into) }
        #[cfg(not(target_os = "ios"))]
        { Ok(HealthAvailability { state: "unavailable".into() }) }
    }
    pub async fn read_health(&self, payload: HealthNightRequest) -> crate::Result<HealthNightResult> {
        #[cfg(target_os = "ios")]
        { self.0.run_mobile_plugin_async("readHealth", payload).await.map_err(Into::into) }
        #[cfg(not(target_os = "ios"))]
        { let _ = payload; Ok(HealthNightResult::unavailable()) }
    }

    pub async fn health_connect_status(&self) -> crate::Result<HealthAvailability> {
        #[cfg(target_os = "android")]
        { self.0.run_mobile_plugin_async("healthConnectStatus", Empty {}).await.map_err(Into::into) }
        #[cfg(not(target_os = "android"))]
        { Ok(HealthAvailability { state: "unavailable".into() }) }
    }
    pub async fn read_health_connect(&self, payload: HealthNightRequest) -> crate::Result<HealthNightResult> {
        #[cfg(target_os = "android")]
        { self.0.run_mobile_plugin_async("readHealthConnect", payload).await.map_err(Into::into) }
        #[cfg(not(target_os = "android"))]
        { let _ = payload; Ok(HealthNightResult::unavailable()) }
    }

    pub async fn wake_alarm_status(&self, payload: WakeAlarmStatusRequest) -> crate::Result<WakeAlarmStatus> {
        self.0.run_mobile_plugin_async("wakeAlarmStatus", payload).await.map_err(Into::into)
    }

    pub async fn wake_alarm_request_authorization(&self, payload: WakeAlarmConfirmation) -> crate::Result<WakeAlarmStatus> {
        self.0.run_mobile_plugin_async("wakeAlarmRequestAuthorization", payload).await.map_err(Into::into)
    }

    pub async fn wake_alarm_schedule(&self, payload: WakeAlarmScheduleRequest) -> crate::Result<WakeAlarmStatus> {
        self.0.run_mobile_plugin_async("wakeAlarmSchedule", payload).await.map_err(Into::into)
    }

    pub async fn wake_alarm_cancel(&self, payload: WakeAlarmCancelRequest) -> crate::Result<WakeAlarmStatus> {
        self.0.run_mobile_plugin_async("wakeAlarmCancel", payload).await.map_err(Into::into)
    }

    pub async fn wake_alarm_list(&self, payload: WakeAlarmListRequest) -> crate::Result<WakeAlarmList> {
        self.0.run_mobile_plugin_async("wakeAlarmList", payload).await.map_err(Into::into)
    }
}
