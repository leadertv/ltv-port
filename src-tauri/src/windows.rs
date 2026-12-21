use super::*;
use windows_sys::Win32::{
    Foundation::*,
    System::RemoteDesktop::*,
    UI::{Shell::*, WindowsAndMessaging::*},
};
struct Watch {
    window: tauri::WebviewWindow,
    core: Arc<Core>,
}
unsafe extern "system" fn handler(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    id: usize,
    p: usize,
) -> LRESULT {
    unsafe {
        if (msg == WM_WTSSESSION_CHANGE && matches!(wp, 2 | 4 | 6 | 7))
            || (msg == WM_POWERBROADCAST && wp == 4)
        {
            let state = &*(p as *const Watch);
            state.core.lock();
            let _ = state.window.emit("locked", ());
        }
        if msg == WM_NCDESTROY {
            WTSUnRegisterSessionNotification(hwnd);
            RemoveWindowSubclass(hwnd, Some(handler), id);
            drop(Box::from_raw(p as *mut Watch));
        }
        DefSubclassProc(hwnd, msg, wp, lp)
    }
}
pub fn watch(
    window: &tauri::WebviewWindow,
    core: Arc<Core>,
) -> Result<(), Box<dyn std::error::Error>> {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
    use windows_core::Interface;
    let on_error = window.clone();
    window.with_webview(move |webview| {
        let protect = || -> windows_core::Result<()> {
            unsafe {
                let settings: ICoreWebView2Settings4 =
                    webview.controller().CoreWebView2()?.Settings()?.cast()?;
                settings.SetIsPasswordAutosaveEnabled(false)?;
                settings.SetIsGeneralAutofillEnabled(false)?;
                settings.SetIsZoomControlEnabled(false)?;
                settings.SetAreBrowserAcceleratorKeysEnabled(false)?;
                settings.SetAreDefaultContextMenusEnabled(false)?;
                Ok(())
            }
        };
        if protect().is_err() {
            let _ = on_error.destroy();
        }
    })?;
    let hwnd = window.hwnd()?.0 as HWND;
    let state = Box::new(Watch {
        window: window.clone(),
        core,
    });
    unsafe {
        if WTSRegisterSessionNotification(hwnd, 0) == 0 {
            return Err("WTS notifications unavailable".into());
        }
        let p = Box::into_raw(state);
        if SetWindowSubclass(hwnd, Some(handler), 1, p as usize) == 0 {
            drop(Box::from_raw(p));
            WTSUnRegisterSessionNotification(hwnd);
            return Err("Window hook failed".into());
        }
    }
    Ok(())
}
