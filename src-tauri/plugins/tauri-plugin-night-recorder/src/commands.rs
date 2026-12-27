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
