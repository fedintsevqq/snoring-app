#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

static EXPORT_ID: AtomicU64 = AtomicU64::new(1);

struct ExportSession {
    final_path: PathBuf,
    temporary_path: PathBuf,
    file: File,
}

#[derive(Default)]
struct ExportSessions(Mutex<HashMap<String, ExportSession>>);

#[derive(Default)]
struct SleepAssertion(Mutex<Option<u32>>);

#[derive(Default)]
struct DisplayAssertion(Mutex<Option<u32>>);

#[tauri::command]
fn prevent_system_sleep(state: State<'_, SleepAssertion>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::{ffi::CString, ffi::c_void, os::raw::c_char};
        type CFStringRef = *const c_void;
        type CFAllocatorRef = *const c_void;

        #[link(name = "CoreFoundation", kind = "framework")]
        extern "C" {
            static kCFAllocatorDefault: CFAllocatorRef;
            fn CFStringCreateWithCString(allocator: CFAllocatorRef, text: *const c_char, encoding: u32) -> CFStringRef;
            fn CFRelease(value: *const c_void);
        }
        #[link(name = "IOKit", kind = "framework")]
        extern "C" {
            fn IOPMAssertionCreateWithName(assertion_type: CFStringRef, level: u32, reason: CFStringRef, assertion_id: *mut u32) -> i32;
        }

        let mut stored = state.0.lock().map_err(|_| "Не удалось получить блокировку питания".to_string())?;
        if stored.is_some() { return Ok(()); }
        let assertion_name = CString::new("PreventUserIdleSystemSleep").unwrap();
        let reason_text = CString::new("ХрапаНет записывает ночное аудио").unwrap();
        let mut assertion_id = 0_u32;
        // kCFStringEncodingUTF8 = 0x08000100; 255 is kIOPMAssertionLevelOn.
        let result = unsafe {
            let kind = CFStringCreateWithCString(kCFAllocatorDefault, assertion_name.as_ptr(), 0x08000100);
            let reason = CFStringCreateWithCString(kCFAllocatorDefault, reason_text.as_ptr(), 0x08000100);
            if kind.is_null() || reason.is_null() {
                if !kind.is_null() { CFRelease(kind); }
                if !reason.is_null() { CFRelease(reason); }
                return Err("Не удалось подготовить macOS power assertion".to_string());
            }
            let status = IOPMAssertionCreateWithName(kind, 255, reason, &mut assertion_id);
            CFRelease(kind);
            CFRelease(reason);
            status
        };
        if result != 0 { return Err(format!("macOS не разрешила удержать систему бодрствующей (код {result})")); }
        *stored = Some(assertion_id);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = state;
        Err("Предотвращение сна пока поддерживается только на macOS".to_string())
    }
}

#[tauri::command]
fn allow_system_sleep(state: State<'_, SleepAssertion>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "IOKit", kind = "framework")]
        extern "C" {
            fn IOPMAssertionRelease(assertion_id: u32) -> i32;
        }
        let mut stored = state.0.lock().map_err(|_| "Не удалось получить блокировку питания".to_string())?;
        if let Some(id) = *stored {
            let status = unsafe { IOPMAssertionRelease(id) };
            if status != 0 { return Err(format!("Не удалось снять блокировку сна (код {status})")); }
            *stored = None;
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = state;
        Ok(())
    }
}

#[tauri::command]
fn prevent_display_sleep(state: State<'_, DisplayAssertion>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::{ffi::CString, ffi::c_void, os::raw::c_char};
        type CFStringRef = *const c_void;
        type CFAllocatorRef = *const c_void;

        #[link(name = "CoreFoundation", kind = "framework")]
        extern "C" {
            static kCFAllocatorDefault: CFAllocatorRef;
            fn CFStringCreateWithCString(allocator: CFAllocatorRef, text: *const c_char, encoding: u32) -> CFStringRef;
            fn CFRelease(value: *const c_void);
        }
        #[link(name = "IOKit", kind = "framework")]
        extern "C" {
            fn IOPMAssertionCreateWithName(assertion_type: CFStringRef, level: u32, reason: CFStringRef, assertion_id: *mut u32) -> i32;
        }

        let mut stored = state.0.lock().map_err(|_| "Не удалось получить блокировку экрана".to_string())?;
        if stored.is_some() { return Ok(()); }
        let assertion_name = CString::new("PreventUserIdleDisplaySleep").unwrap();
        let reason_text = CString::new("Спокойная сцена перед сном").unwrap();
        let mut assertion_id = 0_u32;
        let result = unsafe {
            let kind = CFStringCreateWithCString(kCFAllocatorDefault, assertion_name.as_ptr(), 0x08000100);
            let reason = CFStringCreateWithCString(kCFAllocatorDefault, reason_text.as_ptr(), 0x08000100);
            if kind.is_null() || reason.is_null() {
                if !kind.is_null() { CFRelease(kind); }
                if !reason.is_null() { CFRelease(reason); }
                return Err("Не удалось подготовить блокировку экрана macOS".to_string());
            }
            let status = IOPMAssertionCreateWithName(kind, 255, reason, &mut assertion_id);
            CFRelease(kind);
            CFRelease(reason);
            status
        };
        if result != 0 { return Err(format!("macOS не разрешила удержать экран (код {result})")); }
        *stored = Some(assertion_id);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = state;
        Err("Удержание экрана поддерживается только на macOS".to_string())
    }
}

#[tauri::command]
fn allow_display_sleep(state: State<'_, DisplayAssertion>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "IOKit", kind = "framework")]
        extern "C" {
            fn IOPMAssertionRelease(assertion_id: u32) -> i32;
        }
        let mut stored = state.0.lock().map_err(|_| "Не удалось получить блокировку экрана".to_string())?;
        if let Some(id) = *stored {
            let status = unsafe { IOPMAssertionRelease(id) };
            if status != 0 { return Err(format!("Не удалось снять блокировку экрана (код {status})")); }
            *stored = None;
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = state;
        Ok(())
    }
}

fn choose_export_path(default_name: &str) -> Result<Option<PathBuf>, String> {
    if default_name.is_empty()
        || default_name.contains('/')
        || default_name.contains('\\')
        || default_name.chars().any(char::is_control)
    {
        return Err("Недопустимое имя файла экспорта".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let script = r#"on run argv
            set selectedFile to choose file name with prompt "Выберите место сохранения файла" default name (item 1 of argv)
            return POSIX path of selectedFile
        end run"#;
        let output = Command::new("/usr/bin/osascript")
            .arg("-e")
            .arg(script)
            .arg(default_name)
            .output()
            .map_err(|error| format!("Не удалось открыть диалог сохранения macOS: {error}"))?;
        if !output.status.success() {
            let error = String::from_utf8_lossy(&output.stderr);
            if error.contains("(-128)") || error.contains("User canceled") {
                return Ok(None);
            }
            return Err(format!("Не удалось выбрать место сохранения: {}", error.trim()));
        }
        let path = String::from_utf8(output.stdout)
            .map_err(|_| "macOS вернула некорректный путь сохранения".to_string())?;
        let path = path.trim();
        if path.is_empty() {
            return Err("Не выбрана папка для сохранения".to_string());
        }
        Ok(Some(PathBuf::from(path)))
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = default_name;
        Err("Нативный выбор папки поддерживается только в версии для macOS".to_string())
    }
}

#[tauri::command]
fn begin_export_file(
    default_name: String,
    sessions: State<'_, ExportSessions>,
) -> Result<Option<String>, String> {
    let Some(final_path) = choose_export_path(&default_name)? else {
        return Ok(None);
    };
    let parent = final_path
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("/"));
    let id = format!(
        "{}-{}-{}",
        std::process::id(),
        EXPORT_ID.fetch_add(1, Ordering::Relaxed),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_nanos()
    );
    let temporary_path = parent.join(format!(".xrapa-export-{id}.partial"));
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary_path)
        .map_err(|error| format!("Не удалось создать временный файл: {error}"))?;
    let mut stored = match sessions.0.lock() {
        Ok(stored) => stored,
        Err(_) => {
            drop(file);
            let _ = fs::remove_file(&temporary_path);
            return Err("Не удалось получить блокировку экспорта".to_string());
        }
    };
    stored.insert(
        id.clone(),
        ExportSession {
            final_path,
            temporary_path,
            file,
        },
    );
    Ok(Some(id))
}

#[tauri::command]
fn write_export_chunk(
    session_id: String,
    bytes: Vec<u8>,
    sessions: State<'_, ExportSessions>,
) -> Result<(), String> {
    if bytes.len() > 512 * 1024 {
        return Err("Слишком большой блок экспорта".to_string());
    }
    let mut stored = sessions
        .0
        .lock()
        .map_err(|_| "Не удалось получить блокировку экспорта".to_string())?;
    let session = stored
        .get_mut(&session_id)
        .ok_or_else(|| "Сеанс экспорта не найден".to_string())?;
    session
        .file
        .write_all(&bytes)
        .map_err(|error| format!("Не удалось записать аудио: {error}"))
}

#[tauri::command]
fn finish_export_file(
    session_id: String,
    sessions: State<'_, ExportSessions>,
) -> Result<(), String> {
    let session = sessions
        .0
        .lock()
        .map_err(|_| "Не удалось получить блокировку экспорта".to_string())?
        .remove(&session_id)
        .ok_or_else(|| "Сеанс экспорта не найден".to_string())?;
    let ExportSession {
        final_path,
        temporary_path,
        file,
    } = session;
    if let Err(error) = file.sync_all() {
        drop(file);
        let _ = fs::remove_file(&temporary_path);
        return Err(format!("Не удалось завершить запись файла: {error}"));
    }
    drop(file);
    fs::rename(&temporary_path, &final_path).map_err(|error| {
        let _ = fs::remove_file(&temporary_path);
        format!("Не удалось сохранить файл в выбранную папку: {error}")
    })
}

#[tauri::command]
fn cancel_export_file(
    session_id: String,
    sessions: State<'_, ExportSessions>,
) -> Result<(), String> {
    let session = sessions
        .0
        .lock()
        .map_err(|_| "Не удалось получить блокировку экспорта".to_string())?
        .remove(&session_id);
    if let Some(session) = session {
        let path = session.temporary_path.clone();
        drop(session);
        match fs::remove_file(path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Не удалось удалить временный файл: {error}")),
        }
    }
    Ok(())
}


fn recordings_directory(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Не удалось определить папку данных приложения: {error}"))?
        .join("Recordings");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Не удалось создать папку аудиозаписей: {error}"))?;
    Ok(directory)
}

fn safe_recording_id(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

#[tauri::command]
fn begin_recording_mirror(
    recording_id: String,
    mime_type: String,
    app: AppHandle,
    sessions: State<'_, ExportSessions>,
) -> Result<String, String> {
    if !safe_recording_id(&recording_id) {
        return Err("Недопустимый идентификатор записи".to_string());
    }
    let extension = if mime_type.contains("ogg") {
        "ogg"
    } else if mime_type.contains("mp4") {
        "m4a"
    } else {
        "webm"
    };
    let final_path = recordings_directory(&app)?
        .join(format!("recording-{recording_id}.{extension}"));
    let session_id = format!(
        "mirror-{}-{}",
        EXPORT_ID.fetch_add(1, Ordering::Relaxed),
        std::process::id()
    );
    let temporary_path = final_path.with_extension(format!("{extension}.partial"));
    match fs::remove_file(&temporary_path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("Не удалось очистить незавершённую копию: {error}")),
    }
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary_path)
        .map_err(|error| format!("Не удалось создать локальную копию аудио: {error}"))?;
    sessions
        .0
        .lock()
        .map_err(|_| "Не удалось получить блокировку экспорта".to_string())?
        .insert(
            session_id.clone(),
            ExportSession {
                final_path,
                temporary_path,
                file,
            },
        );
    Ok(session_id)
}

fn mirror_id(name: &str) -> Option<&str> {
    let (id, extension) = name.strip_prefix("recording-")?.rsplit_once('.')?;
    if safe_recording_id(id) && matches!(extension, "webm" | "ogg" | "m4a") {
        Some(id)
    } else {
        None
    }
}

#[test]
fn mirror_names_exclude_unrelated_files() {
    let id = "550e8400-e29b-41d4-a716-446655440000";
    for ext in ["webm", "ogg", "m4a"] {
        assert_eq!(mirror_id(&format!("recording-{id}.{ext}")), Some(id));
    }
    for name in ["notes.txt", "recording-personal.webm", "other.m4a"] {
        assert_eq!(mirror_id(name), None);
    }
    assert_eq!(mirror_id(&format!("recording-{id}.webm.partial")), None);
    assert_eq!(mirror_id(&format!("recording-{}.ogg", "a".repeat(36))), None);
}

#[tauri::command]
fn list_recording_mirrors(app: AppHandle) -> Result<Vec<String>, String> {
    let directory = recordings_directory(&app)?;
    let mut ids = Vec::new();
    for entry in fs::read_dir(directory).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry.file_type().map_err(|error| error.to_string())?.is_file() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if let Some(id) = mirror_id(&name) {
            ids.push(id.to_string());
        }
    }
    Ok(ids)
}

#[tauri::command]
fn open_recordings_folder(app: AppHandle) -> Result<(), String> {
    let directory = recordings_directory(&app)?;
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg(&directory)
            .status()
            .map_err(|error| format!("Не удалось открыть папку в Finder: {error}"))?;
        if !status.success() {
            return Err("Finder не смог открыть папку аудиозаписей".to_string());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = directory;
        Err("Открытие системной папки доступно в приложении для macOS".to_string())
    }
}

#[tauri::command]
fn delete_recording_mirror(recording_id: String, app: AppHandle) -> Result<(), String> {
    if !safe_recording_id(&recording_id) {
        return Err("Недопустимый идентификатор записи".to_string());
    }
    let directory = recordings_directory(&app)?;
    for extension in ["webm", "ogg", "m4a"] {
        let path = directory.join(format!("recording-{recording_id}.{extension}"));
        match fs::remove_file(path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Не удалось удалить копию аудио: {error}")),
        }
    }
    Ok(())
}

#[tauri::command]
fn clear_recording_mirrors(app: AppHandle) -> Result<(), String> {
    let directory = recordings_directory(&app)?;
    for entry in fs::read_dir(directory).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue; };
        let base = name.strip_suffix(".partial").unwrap_or(name);
        if mirror_id(base).is_some() && entry.file_type().map_err(|error| error.to_string())?.is_file() {
            fs::remove_file(entry.path())
                .map_err(|error| format!("Не удалось удалить файл аудиозаписи: {error}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
fn open_filevault_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg("x-apple.systempreferences:com.apple.preference.security?FileVault")
            .status()
            .map_err(|error| format!("Не удалось открыть настройки FileVault: {error}"))?;
        if !status.success() {
            return Err("macOS не смогла открыть панель FileVault".to_string());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Настройки FileVault доступны только на macOS".to_string())
    }
}


#[derive(Default)]
struct McpBroker {
    pending: Mutex<HashMap<String, SyncSender<serde_json::Value>>>,
    frontend_ready: AtomicBool,
    frontend_error: Mutex<Option<String>>,
}

#[derive(serde::Deserialize)]
struct McpSocketRequest {
    id: String,
    method: String,
    #[serde(default)]
    params: serde_json::Value,
}

#[tauri::command]
fn mcp_frontend_ready(broker: State<'_, McpBroker>) {
    if let Ok(mut error) = broker.frontend_error.lock() {
        *error = None;
    }
    broker.frontend_ready.store(true, Ordering::Release);
}

#[tauri::command]
fn mcp_frontend_failed(error: String, broker: State<'_, McpBroker>) {
    if let Ok(mut last_error) = broker.frontend_error.lock() {
        *last_error = Some(error.chars().take(500).collect());
    }
    broker.frontend_ready.store(false, Ordering::Release);
}

#[tauri::command]
fn mcp_respond(
    request_id: String,
    result: serde_json::Value,
    broker: State<'_, McpBroker>,
) -> Result<(), String> {
    let sender = broker
        .pending
        .lock()
        .map_err(|_| "Не удалось получить блокировку MCP".to_string())?
        .remove(&request_id)
        .ok_or_else(|| "Запрос MCP уже завершён или истёк".to_string())?;
    sender
        .send(result)
        .map_err(|_| "MCP-клиент отключился до получения ответа".to_string())
}

#[cfg(target_os = "macos")]
fn start_mcp_socket(app: AppHandle, broker: AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::UnixListener;

    let directory = app.path().app_data_dir()?.join("mcp");
    fs::create_dir_all(&directory)?;
    let socket_path = directory.join("control.sock");
    if socket_path.exists() {
        fs::remove_file(&socket_path)?;
    }
    let listener = UnixListener::bind(&socket_path)?;
    fs::set_permissions(&socket_path, fs::Permissions::from_mode(0o600))?;
    std::thread::Builder::new()
        .name("xrapa-mcp-local-socket".to_string())
        .spawn(move || {
            for connection in listener.incoming() {
                match connection {
                    Ok(stream) => {
                        let app = app.clone();
                        let broker = broker.clone();
                        std::thread::spawn(move || handle_mcp_client(stream, app, broker));
                    }
                    Err(_) => break,
                }
            }
        })?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn handle_mcp_client(
    mut stream: std::os::unix::net::UnixStream,
    app: AppHandle,
    broker: AppHandle,
) {
    use std::time::{SystemTime, UNIX_EPOCH};

    let _ = stream.set_read_timeout(Some(Duration::from_secs(50)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    let Ok(reader_stream) = stream.try_clone() else { return; };
    let mut reader = BufReader::new(reader_stream).take(1_000_001);
    let mut line = String::new();
    if reader.read_line(&mut line).is_err() || line.len() > 1_000_000 || !line.ends_with('\n') {
        return;
    }
    let request: McpSocketRequest = match serde_json::from_str(&line) {
        Ok(request) => request,
        Err(_) => return,
    };
    if request.id.is_empty() || request.id.len() > 128 || request.method.len() > 80 { return; }
    let broker_state = broker.state::<McpBroker>();
    if !broker_state.frontend_ready.load(Ordering::Acquire) {
        let listener_error = broker_state
            .frontend_error
            .lock()
            .ok()
            .and_then(|error| error.clone());
        let message = listener_error.unwrap_or_else(|| {
            "App UI MCP listener is not ready. Keep the app open and retry after its interface finishes loading.".to_string()
        });
        let response = serde_json::json!({
            "id": request.id,
            "error": message
        });
        let _ = serde_json::to_writer(&mut stream, &response);
        let _ = stream.write_all(b"\n");
        let _ = stream.flush();
        return;
    }
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let request_id = format!("{}-{nonce}", request.id);
    let (sender, receiver) = mpsc::sync_channel(1);
    let broker_state = broker.state::<McpBroker>();
    let Ok(mut pending) = broker_state.pending.lock() else { return; };
    pending.insert(request_id.clone(), sender);
    drop(pending);
    let payload = serde_json::json!({
        "id": request_id,
        "method": request.method,
        "params": request.params,
    });
    if let Err(error) = app.emit("xrapa://mcp-request", payload) {
        let broker_state = broker.state::<McpBroker>();
        if let Ok(mut pending) = broker_state.pending.lock() {
            pending.remove(&request_id);
        }
        let response = serde_json::json!({
            "id": request.id,
            "error": format!("Failed to dispatch MCP command to the app UI: {error}")
        });
        let _ = serde_json::to_writer(&mut stream, &response);
        let _ = stream.write_all(b"\n");
        let _ = stream.flush();
        return;
    }
    let response = match receiver.recv_timeout(Duration::from_secs(45)) {
        Ok(result) => serde_json::json!({ "id": request.id, "result": result }),
        Err(_) => {
            let broker_state = broker.state::<McpBroker>();
            if let Ok(mut pending) = broker_state.pending.lock() {
                pending.remove(&request_id);
            }
            serde_json::json!({ "id": request.id, "error": "App command timed out." })
        }
    };
    let _ = serde_json::to_writer(&mut stream, &response);
    let _ = stream.write_all(b"\n");
    let _ = stream.flush();
}

fn main() {
    tauri::Builder::default()
        .manage(SleepAssertion::default())
        .manage(DisplayAssertion::default())
        .manage(ExportSessions::default())
        .manage(McpBroker::default())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            start_mcp_socket(app.handle().clone(), app.handle().clone())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            prevent_system_sleep,
            allow_system_sleep,
            prevent_display_sleep,
            allow_display_sleep,
            begin_export_file,
            begin_recording_mirror,
            list_recording_mirrors,
            open_recordings_folder,
            delete_recording_mirror,
            clear_recording_mirrors,
            mcp_frontend_ready,
            mcp_frontend_failed,
            mcp_respond,
            write_export_chunk,
            finish_export_file,
            cancel_export_file,
            open_filevault_settings
        ])
        .run(tauri::generate_context!())
        .expect("ошибка запуска приложения ХрапаНет");
}
