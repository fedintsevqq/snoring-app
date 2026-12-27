use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecorderStatus {
    pub session_id: Option<String>,
    pub state: String,
    pub chunks: u32,
    pub duration_ms: u64,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadChunkRequest {
    pub session_id: String,
    pub index: u32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    pub wav_base64: String,
    pub duration_ms: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscardRequest {
    pub session_id: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Empty {}

#[derive(Debug, Deserialize, Serialize)]
pub struct PrintReportRequest { pub html: String }
