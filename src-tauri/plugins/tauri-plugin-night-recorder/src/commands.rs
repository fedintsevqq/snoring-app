use tauri::{AppHandle, command, Runtime};
use crate::{models::*, NightRecorderExt, Result};

#[command]
pub(crate) async fn start<R: Runtime>(app: AppHandle<R>) -> Result<RecorderStatus> {
    app.night_recorder().start()
}
#[command]
pub(crate) async fn status<R: Runtime>(app: AppHandle<R>) -> Result<RecorderStatus> {
    app.night_recorder().status()
}
#[command]
pub(crate) async fn stop<R: Runtime>(app: AppHandle<R>) -> Result<RecorderStatus> {
    app.night_recorder().stop()
}
#[command]
pub(crate) async fn read_chunk<R: Runtime>(app: AppHandle<R>, payload: ReadChunkRequest) -> Result<Chunk> {
    app.night_recorder().read_chunk(payload)
}
#[command]
pub(crate) async fn discard<R: Runtime>(app: AppHandle<R>, payload: DiscardRequest) -> Result<Empty> {
    app.night_recorder().discard(payload)
}

#[command]
pub(crate) async fn print_report<R: Runtime>(app: AppHandle<R>, payload: PrintReportRequest) -> Result<Empty> {
    if payload.html.len() > 1024 * 1024 { return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "Report exceeds size limit").into()); }
    app.night_recorder().print_report(payload)
}

#[command]
pub(crate) async fn health_status<R: Runtime>(app: AppHandle<R>) -> Result<HealthAvailability> {
    app.night_recorder().health_status().await
}
fn validate_health_range(payload: &HealthNightRequest) -> Result<()> {
    if !payload.confirmed || !payload.start_ms.is_finite() || !payload.end_ms.is_finite() ||
        payload.start_ms <= 0.0 || payload.end_ms <= payload.start_ms ||
        payload.end_ms - payload.start_ms > 86_400_000.0 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "Invalid HealthKit night range or confirmation").into());
    }
    Ok(())
}
#[command]
pub(crate) async fn read_health<R: Runtime>(app: AppHandle<R>, payload: HealthNightRequest) -> Result<HealthNightResult> {
    validate_health_range(&payload)?;
    app.night_recorder().read_health(payload).await
}

#[command]
pub(crate) async fn health_connect_status<R: Runtime>(app: AppHandle<R>) -> Result<HealthAvailability> {
    app.night_recorder().health_connect_status().await
}
#[command]
pub(crate) async fn read_health_connect<R: Runtime>(app: AppHandle<R>, payload: HealthNightRequest) -> Result<HealthNightResult> {
    validate_health_range(&payload)?;
    app.night_recorder().read_health_connect(payload).await
}
