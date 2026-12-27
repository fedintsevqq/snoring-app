use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::State;

static EXPORT_ID: AtomicU64 = AtomicU64::new(1);

struct ExportSession {
    final_path: PathBuf,
    temporary_path: PathBuf,
    file: File,
}

#[derive(Default)]
struct ExportSessions(Mutex<HashMap<String, ExportSession>>);

impl Drop for ExportSessions {
    fn drop(&mut self) {
        let sessions = match self.0.get_mut() {
            Ok(sessions) => sessions,
            Err(poisoned) => poisoned.into_inner(),
        };
        for (_, session) in sessions.drain() {
            let path = session.temporary_path.clone();
            drop(session);
            let _ = fs::remove_file(path);
        }
    }
}

#[derive(Default)]
struct SleepAssertion(Mutex<Option<u32>>);

#[derive(Default)]
struct DisplayAssertion(Mutex<Option<u32>>);

#[cfg(any(target_os = "windows", test))]
fn windows_execution_flags(system: bool, display: bool) -> u32 {
    const ES_CONTINUOUS: u32 = 0x8000_0000;
    const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
    const ES_DISPLAY_REQUIRED: u32 = 0x0000_0002;
    ES_CONTINUOUS
        | (if system { ES_SYSTEM_REQUIRED } else { 0 })
        | (if display { ES_DISPLAY_REQUIRED } else { 0 })
}

#[cfg(target_os = "windows")]
fn windows_power(system: Option<bool>, display: Option<bool>) -> Result<(), String> {
    use std::sync::{mpsc, OnceLock};
    type Request = (Option<bool>, Option<bool>, mpsc::Sender<Result<(), String>>);
    static WORKER: OnceLock<mpsc::Sender<Request>> = OnceLock::new();
    let worker = WORKER.get_or_init(|| {
        let (sender, receiver) = mpsc::channel::<Request>();
        std::thread::spawn(move || {
            #[link(name = "kernel32")]
            extern "system" { fn SetThreadExecutionState(es_flags: u32) -> u32; }
            let (mut current_system, mut current_display) = (false, false);
            while let Ok((system, display, reply)) = receiver.recv() {
                let next_system = system.unwrap_or(current_system);
                let next_display = display.unwrap_or(current_display);
                let flags = windows_execution_flags(next_system, next_display);
                if unsafe { SetThreadExecutionState(flags) } == 0 { let _ = reply.send(Err("Windows power request failed.".into())); }
                else {
                    current_system = next_system; current_display = next_display;
                    let _ = reply.send(Ok(()));
                }
            }
            unsafe { SetThreadExecutionState(windows_execution_flags(false, false)); }
        });
        sender
    });
    let (reply, result) = mpsc::channel();
    worker.send((system, display, reply)).map_err(|_| "Windows power worker unavailable".to_string())?;
    result.recv_timeout(std::time::Duration::from_secs(3)).map_err(|_| "Windows power request timed out".to_string())?
}

#[cfg(target_os = "linux")]
fn linux_power(active: bool) -> Result<(), String> {
    use std::io::{BufRead, BufReader};
    use std::process::{Child, Stdio};
    use std::sync::{mpsc, OnceLock};
    static INHIBITOR: OnceLock<Mutex<Option<Child>>> = OnceLock::new();
    let mut slot = INHIBITOR.get_or_init(|| Mutex::new(None)).lock().map_err(|_| "Linux inhibitor lock unavailable".to_string())?;
    if let Some(child) = slot.as_mut() {
        if active && matches!(child.try_wait(), Ok(None)) { return Ok(()); }
        // Close stdin to let the child release its idle inhibitor normally.
        drop(child.stdin.take());
        for _ in 0..10 {
            if matches!(child.try_wait(), Ok(Some(_))) { break; }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if matches!(child.try_wait(), Ok(None)) { let _ = child.kill(); }
        let _ = child.wait();
        *slot = None;
    }
    if !active { return Ok(()); }
    let mut child = Command::new("systemd-inhibit")
        .args(["--what=idle:sleep", "--mode=block", "--who=XrapaNet", "--why=Local audio recording", "/bin/sh", "-c", "echo READY; cat >/dev/null"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_| "Linux idle inhibitor unavailable.".to_string())?;
    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill(); let _ = child.wait(); return Err("Linux inhibitor handshake unavailable.".into());
    };
    let (send, receive) = mpsc::channel();
    std::thread::spawn(move || {
        let mut line = String::new();
        let ok = BufReader::new(stdout).read_line(&mut line).is_ok() && line.trim() == "READY";
        let _ = send.send(ok);
    });
    if !matches!(receive.recv_timeout(std::time::Duration::from_secs(3)), Ok(true)) || !matches!(child.try_wait(), Ok(None)) {
        drop(child.stdin.take()); let _ = child.kill(); let _ = child.wait();
        return Err("Linux idle inhibit is unsupported by this desktop/session.".into());
    }
    *slot = Some(child);
    Ok(())
}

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
    #[cfg(target_os = "windows")]
    { let _ = state; windows_power(Some(true), None) }
    #[cfg(target_os = "linux")]
    { let _ = state; linux_power(true) }
    #[cfg(not(any(target_os="macos",target_os="windows",target_os="linux")))]
    { let _ = state; Err("System idle inhibit unavailable".into()) }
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
    #[cfg(target_os = "windows")]
    { let _ = state; windows_power(Some(false), None) }
    #[cfg(target_os = "linux")]
    { let _ = state; linux_power(false) }
    #[cfg(not(any(target_os="macos",target_os="windows",target_os="linux")))]
    { let _ = state; Ok(()) }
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
    #[cfg(target_os = "windows")]
    { let _ = state; windows_power(None, Some(true)) }
    #[cfg(not(any(target_os="macos",target_os="windows")))]
    { let _ = state; Err("Native display inhibit unavailable; use screen wake lock if supported.".into()) }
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
    #[cfg(target_os = "windows")]
    { let _ = state; windows_power(None, Some(false)) }
    #[cfg(not(any(target_os="macos",target_os="windows")))]
    { let _ = state; Ok(()) }
}

fn is_valid_export_name(default_name: &str) -> bool {
    !default_name.is_empty()
        && default_name != "."
        && default_name != ".."
        && !default_name.contains('/')
        && !default_name.contains('\\')
        && !default_name.chars().any(char::is_control)
}

// Keep dialog ownership inside the app; creating the async Cocoa dialog on the
// main thread is required by rfd. The future resolves when its sheet closes,
// without blocking the webview event loop.
async fn choose_export_path(
    window: tauri::WebviewWindow,
    default_name: String,
) -> Result<Option<PathBuf>, String> {
    if !is_valid_export_name(&default_name) {
        return Err("Недопустимое имя файла экспорта".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        let parent = window.clone();
        window.run_on_main_thread(move || {
            if !matches!(parent.ns_window(), Ok(handle) if !handle.is_null()) {
                let _ = sender.try_send(Err("Окно сохранения недоступно".to_string()));
                return;
            }
            let dialog = rfd::AsyncFileDialog::new()
                .set_parent(&parent)
                .set_title("Выберите место сохранения файла")
                .set_file_name(default_name)
                .save_file();
            tauri::async_runtime::spawn(async move {
                let selection = dialog.await.map(|file| file.path().to_path_buf());
                // Keep the parent handle alive until the selection is resolved.
                drop(parent);
                let _ = sender.send(Ok(selection)).await;
            });
        }).map_err(|_| "Не удалось открыть диалог сохранения".to_string())?;
        receiver.recv().await.ok_or_else(|| "Диалог сохранения завершился без ответа".to_string())?
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        tauri::async_runtime::spawn_blocking(move || {
            rfd::FileDialog::new()
                .set_title("XrapaNet - Save file")
                .set_file_name(default_name)
                .save_file()
        }).await.map_err(|error| error.to_string())
    }
}

#[tauri::command]
async fn begin_export_file(
    window: tauri::WebviewWindow,
    default_name: String,
    sessions: State<'_, ExportSessions>,
) -> Result<Option<String>, String> {
    let selection = choose_export_path(window, default_name).await?;
    let Some(final_path) = selection else {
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
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(&temporary_path)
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

pub fn run() {
    tauri::Builder::default()
        .manage(SleepAssertion::default())
        .manage(DisplayAssertion::default())
        .manage(ExportSessions::default())
        .invoke_handler(tauri::generate_handler![
            prevent_system_sleep,
            allow_system_sleep,
            prevent_display_sleep,
            allow_display_sleep,
            begin_export_file,
            write_export_chunk,
            finish_export_file,
            cancel_export_file,

            open_filevault_settings
        ])
        .run(tauri::generate_context!())
        .expect("ошибка запуска приложения ХрапаНет");
}

#[cfg(test)]
mod tests {
    use super::{is_valid_export_name, windows_execution_flags};

    #[test]
    fn windows_execution_state_combines_independent_system_and_display_flags() {
        assert_eq!(windows_execution_flags(false, false), 0x8000_0000);
        assert_eq!(windows_execution_flags(true, false), 0x8000_0001);
        assert_eq!(windows_execution_flags(false, true), 0x8000_0002);
        assert_eq!(windows_execution_flags(true, true), 0x8000_0003);
    }

    #[test]
    fn export_default_name_rejects_empty_paths_and_control_characters() {
        for name in [
            "",
            ".",
            "..",
            "../night.webm",
            r"..\night.webm",
            "dir/night.webm",
            "night\n.webm",
            "night\0.webm",
        ] {
            assert!(!is_valid_export_name(name), "unexpected valid name: {name:?}");
        }
    }

    #[test]
    fn export_default_name_accepts_plain_filenames() {
        for name in [
            "night.webm",
            "Night report 2026-12-26.json",
            "\u{43d}\u{43e}\u{447}\u{44c}.webm",
        ] {
            assert!(is_valid_export_name(name), "unexpected invalid name: {name:?}");
        }
    }
}
