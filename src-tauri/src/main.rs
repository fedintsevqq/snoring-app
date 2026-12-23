#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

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

fn main() {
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
