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

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthNightRequest {
    pub start_ms: f64,
    pub end_ms: f64,
    pub confirmed: bool,
    pub include_breathing_disturbances: Option<bool>,
    pub include_blood_pressure: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct HealthAvailability { pub state: String }

#[derive(Debug, Deserialize, Serialize)]
#[serde(untagged)]
pub enum HealthValue { Numeric(f64), Text(String), BloodPressure { systolic: f64, diastolic: f64 } }

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthNightSample {
    pub kind: String,
    pub start_ms: f64,
    pub end_ms: f64,
    pub value: HealthValue,
    pub source: String,
    pub origin: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clipped: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthNightResult {
    pub state: String,
    pub samples: Vec<HealthNightSample>,
    pub truncated: bool,
    pub failed_kinds: Vec<String>,
}

impl HealthNightResult {
    pub fn unavailable() -> Self {
        Self { state: "unavailable".into(), samples: vec![], truncated: false, failed_kinds: vec![] }
    }
}
