#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;
use tauri::State;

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

fn main() {
    tauri::Builder::default()
        .manage(SleepAssertion::default())
        .manage(DisplayAssertion::default())
        .invoke_handler(tauri::generate_handler![
            prevent_system_sleep,
            allow_system_sleep,
            prevent_display_sleep,
            allow_display_sleep
        ])
        .run(tauri::generate_context!())
        .expect("ошибка запуска приложения ХрапаНет");
}
