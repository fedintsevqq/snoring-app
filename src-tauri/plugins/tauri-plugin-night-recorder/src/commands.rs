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

fn invalid_wake_request(code: &'static str) -> crate::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidInput, code).into()
}
fn validate_wake_confirmation(confirmed: bool) -> Result<()> {
    if !confirmed { return Err(invalid_wake_request("confirmationRequired")); }
    Ok(())
}
fn validate_wake_id(id: &str) -> Result<()> {
    let bytes = id.as_bytes();
    if bytes.len() != 36 || id == "00000000-0000-0000-0000-000000000000" ||
        !bytes.iter().enumerate().all(|(index, b)| {
            if matches!(index, 8 | 13 | 18 | 23) { *b == b'-' }
            else { b.is_ascii_digit() || (b'a'..=b'f').contains(b) }
        }) { return Err(invalid_wake_request("invalidConfiguration")); }
    Ok(())
}
fn validate_wake_rule(id: &str, time: &str, days: &[u8]) -> Result<()> {
    validate_wake_id(id)?;
    let b = time.as_bytes();
    if b.len() != 5 || b[2] != b':' || ![0, 1, 3, 4].iter().all(|i| b[*i].is_ascii_digit()) ||
        (b[0] - b'0') * 10 + b[1] - b'0' > 23 || (b[3] - b'0') * 10 + b[4] - b'0' > 59 ||
        days.is_empty() || days.len() > 7 { return Err(invalid_wake_request("invalidConfiguration")); }
    let mut seen: u8 = 0;
    for &day in days {
        if day > 6 || (seen & (1 << day)) != 0 { return Err(invalid_wake_request("invalidConfiguration")); }
        seen |= 1 << day;
    }
    Ok(())
}
fn validate_wake_status(payload: &WakeAlarmStatusRequest) -> Result<()> {
    match (&payload.id, &payload.time, &payload.repeat_days) {
        (None, None, None) => Ok(()),
        (Some(id), Some(time), Some(days)) => validate_wake_rule(id, time, days),
        _ => Err(invalid_wake_request("invalidConfiguration")),
    }
}

#[command]
pub(crate) async fn wake_alarm_status<R: Runtime>(app: AppHandle<R>, payload: WakeAlarmStatusRequest) -> Result<WakeAlarmStatus> {
    validate_wake_status(&payload)?;
    app.night_recorder().wake_alarm_status(payload).await
}
#[command]
pub(crate) async fn wake_alarm_request_authorization<R: Runtime>(app: AppHandle<R>, payload: WakeAlarmConfirmation) -> Result<WakeAlarmStatus> {
    validate_wake_confirmation(payload.confirmed)?;
    app.night_recorder().wake_alarm_request_authorization(payload).await
}
#[command]
pub(crate) async fn wake_alarm_schedule<R: Runtime>(app: AppHandle<R>, payload: WakeAlarmScheduleRequest) -> Result<WakeAlarmStatus> {
    validate_wake_confirmation(payload.confirmed)?;
    validate_wake_rule(&payload.id, &payload.time, &payload.repeat_days)?;
    app.night_recorder().wake_alarm_schedule(payload).await
}
#[command]
pub(crate) async fn wake_alarm_cancel<R: Runtime>(app: AppHandle<R>, payload: WakeAlarmCancelRequest) -> Result<WakeAlarmStatus> {
    validate_wake_confirmation(payload.confirmed)?;
    validate_wake_id(&payload.id)?;
    app.night_recorder().wake_alarm_cancel(payload).await
}
#[command]
pub(crate) async fn wake_alarm_list<R: Runtime>(app: AppHandle<R>, payload: WakeAlarmListRequest) -> Result<WakeAlarmList> {
    app.night_recorder().wake_alarm_list(payload).await
}

#[cfg(test)]
mod wake_tests {
    use super::*;
    const ID: &str = "f28c7770-9c36-4af0-9fa0-560095a3ca15";
    #[test]
    fn wake_rules_reject_malformed_or_duplicate_fields() {
        for id in ["", "00000000-0000-0000-0000-000000000000", "f28c7770-9c36-4af0-9fa0-560095a3ca1Z", "../other"] {
            assert!(validate_wake_id(id).is_err());
        }
        for time in ["24:00", "07:60", "7:30", "07:30\n", "xx:xx"] {
            assert!(validate_wake_rule(ID, time, &[0]).is_err());
        }
        for days in [&[][..], &[0,0], &[7], &[255], &[0,1,2,3,4,5,6,0]] {
            assert!(validate_wake_rule(ID, "07:30", days).is_err());
        }
        assert!(validate_wake_rule(ID, "00:00", &[0,6]).is_ok());
        assert!(validate_wake_rule(ID, "23:59", &[0,1,2,3,4,5,6]).is_ok());
        assert!(validate_wake_confirmation(false).is_err());
    }
    #[test]
    fn wake_status_is_all_or_none() {
        assert!(validate_wake_status(&WakeAlarmStatusRequest { id: None, time: None, repeat_days: None }).is_ok());
        assert!(validate_wake_status(&WakeAlarmStatusRequest { id: Some(ID.into()), time: None, repeat_days: None }).is_err());
    }
}
