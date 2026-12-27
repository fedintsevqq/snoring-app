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

// Optional alarm IPC. Fields are deliberately separate from recording settings.
fn present_wake_field<'de, D, T>(deserializer: D) -> std::result::Result<Option<T>, D::Error>
where D: serde::Deserializer<'de>, T: Deserialize<'de> {
    T::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WakeAlarmStatusRequest {
    #[serde(default, deserialize_with = "present_wake_field", skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, deserialize_with = "present_wake_field", skip_serializing_if = "Option::is_none")]
    pub time: Option<String>,
    #[serde(default, deserialize_with = "present_wake_field", skip_serializing_if = "Option::is_none")]
    pub repeat_days: Option<Vec<u8>>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WakeAlarmConfirmation { pub confirmed: bool }

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WakeAlarmScheduleRequest {
    pub id: String,
    pub time: String,
    pub repeat_days: Vec<u8>,
    pub confirmed: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WakeAlarmCancelRequest { pub id: String, pub confirmed: bool }

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WakeAlarmListRequest {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WakeAlarmMode { AlarmKit, LegacyReminder, AndroidExactAlarm, Unavailable }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WakeAlarmAuthorization { NotDetermined, Authorized, Denied, Insufficient, Unavailable }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WakeAlarmState { Idle, Scheduled, ReminderScheduled, Conflict, Failed, PermissionRequired, Cancelled, Unavailable }

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WakeAlarmStatus {
    pub mode: WakeAlarmMode,
    pub authorization: WakeAlarmAuthorization,
    pub state: WakeAlarmState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_count: Option<u32>,
}
impl WakeAlarmStatus {
    pub fn unavailable() -> Self {
        Self { mode: WakeAlarmMode::Unavailable, authorization: WakeAlarmAuthorization::Unavailable,
            state: WakeAlarmState::Unavailable, pending_count: None }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WakeAlarmEntry {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat_days: Option<Vec<u8>>,
    pub state: WakeAlarmState,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WakeAlarmList {
    pub mode: WakeAlarmMode,
    pub authorization: WakeAlarmAuthorization,
    pub state: WakeAlarmState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_count: Option<u32>,
    pub alarms: Vec<WakeAlarmEntry>,
}
impl WakeAlarmList {
    pub fn unavailable() -> Self {
        Self { mode: WakeAlarmMode::Unavailable, authorization: WakeAlarmAuthorization::Unavailable,
            state: WakeAlarmState::Unavailable, pending_count: None, alarms: vec![] }
    }
}
