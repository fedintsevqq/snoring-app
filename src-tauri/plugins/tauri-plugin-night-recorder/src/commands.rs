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
