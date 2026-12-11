use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::ptr;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tracing::{debug, warn};
use windows::Win32::Foundation::{DRAGDROP_E_INVALIDHWND, HWND, LPARAM, POINTL};
use windows::Win32::System::Com::{DVASPECT_CONTENT, FORMATETC, IDataObject, TYMED_HGLOBAL};
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Ole::{
    CF_HDROP, CF_TEXT, CF_UNICODETEXT, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE, IDropTarget,
    IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::EnumChildWindows;
use windows::core::w;
use windows_core::{BOOL, Ref, implement};

use super::{BrowserDropKind, ISLAND_UNIFIED_DROP_EVENT, UnifiedDropPayload, resolve_browser_drop};
use crate::island::ISLAND_LABEL;
use crate::shelf::is_internal_shelf_drag;

fn cf_url_w() -> u16 {
    static FMT: OnceLock<u16> = OnceLock::new();
    *FMT.get_or_init(|| {
        // SAFETY: Registers standard Windows Shell URL clipboard format name.
        unsafe { RegisterClipboardFormatW(w!("UniformResourceLocatorW")) as u16 }
    })
}

fn cf_url_a() -> u16 {
    static FMT: OnceLock<u16> = OnceLock::new();
    *FMT.get_or_init(|| {
        // SAFETY: Registers standard ANSI Windows Shell URL clipboard format name.
        unsafe { RegisterClipboardFormatW(w!("UniformResourceLocator")) as u16 }
    })
}

fn cf_html() -> u16 {
    static FMT: OnceLock<u16> = OnceLock::new();
    *FMT.get_or_init(|| {
        // SAFETY: Registers standard Windows HTML Format clipboard format name.
        unsafe { RegisterClipboardFormatW(w!("HTML Format")) as u16 }
    })
}

fn make_formatetc(cf: u16) -> FORMATETC {
    FORMATETC {
        cfFormat: cf,
        ptd: ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    }
}

fn has_format(data_obj: &IDataObject, cf: u16) -> bool {
    if cf == 0 {
        return false;
    }
    let fmt = make_formatetc(cf);
    // SAFETY: `QueryGetData` is read-only and allocates nothing.
    unsafe { data_obj.QueryGetData(&fmt).is_ok() }
}

fn classify_data_object(data_obj: &IDataObject) -> Option<&'static str> {
    if has_format(data_obj, CF_HDROP.0) {
        return Some("files");
    }
    if has_format(data_obj, cf_url_w()) || has_format(data_obj, cf_url_a()) {
        return Some("url");
    }
    if has_format(data_obj, cf_html()) {
        return Some("image");
    }
    if has_format(data_obj, CF_UNICODETEXT.0) || has_format(data_obj, CF_TEXT.0) {
        return Some("text");
    }
    None
}

fn read_hdrop_paths(data_obj: &IDataObject) -> Vec<String> {
    let fmt = make_formatetc(CF_HDROP.0);
    // SAFETY: Requests CF_HDROP HGLOBAL medium and releases it via `ReleaseStgMedium`.
    let Ok(mut medium) = (unsafe { data_obj.GetData(&fmt) }) else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    // SAFETY: `medium` contains a valid `TYMED_HGLOBAL` handle when `GetData` succeeds for `CF_HDROP`.
    unsafe {
        let hdrop = HDROP(medium.u.hGlobal.0);
        let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, None);
        for idx in 0..count {
            let len = DragQueryFileW(hdrop, idx, None);
            if len == 0 {
                continue;
            }
            let mut buf = vec![0u16; (len as usize) + 1];
            let written = DragQueryFileW(hdrop, idx, Some(&mut buf));
            if written > 0 {
                let path = OsString::from_wide(&buf[..written as usize])
                    .to_string_lossy()
                    .to_string();
                if !path.is_empty() {
                    paths.push(path);
                }
            }
        }
        ReleaseStgMedium(&mut medium);
    }
    paths
}

fn read_utf16_format(data_obj: &IDataObject, cf: u16) -> Option<String> {
    if cf == 0 {
        return None;
    }
    let fmt = make_formatetc(cf);
    // SAFETY: Requests an HGLOBAL medium and releases it before returning.
    let Ok(mut medium) = (unsafe { data_obj.GetData(&fmt) }) else {
        return None;
    };
    let result = unsafe {
        let hglobal = medium.u.hGlobal;
        let byte_len = GlobalSize(hglobal);
        let ptr = GlobalLock(hglobal);
        let text = if !ptr.is_null() && byte_len >= 2 {
            let u16_len = byte_len / 2;
            let slice = std::slice::from_raw_parts(ptr.cast::<u16>(), u16_len);
            let nul_pos = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
            Some(String::from_utf16_lossy(&slice[..nul_pos]))
        } else {
            None
        };
        if !ptr.is_null() {
            let _ = GlobalUnlock(hglobal);
        }
        ReleaseStgMedium(&mut medium);
        text
    };
    result.filter(|s| !s.trim().is_empty())
}

fn read_utf8_format(data_obj: &IDataObject, cf: u16) -> Option<String> {
    if cf == 0 {
        return None;
    }
    let fmt = make_formatetc(cf);
    // SAFETY: Requests an HGLOBAL medium and releases it before returning.
    let Ok(mut medium) = (unsafe { data_obj.GetData(&fmt) }) else {
        return None;
    };
    let result = unsafe {
        let hglobal = medium.u.hGlobal;
        let byte_len = GlobalSize(hglobal);
        let ptr = GlobalLock(hglobal);
        let text = if !ptr.is_null() && byte_len > 0 {
            let slice = std::slice::from_raw_parts(ptr.cast::<u8>(), byte_len);
            let nul_pos = slice.iter().position(|&b| b == 0).unwrap_or(slice.len());
            Some(String::from_utf8_lossy(&slice[..nul_pos]).into_owned())
        } else {
            None
        };
        if !ptr.is_null() {
            let _ = GlobalUnlock(hglobal);
        }
        ReleaseStgMedium(&mut medium);
        text
    };
    result.filter(|s| !s.trim().is_empty())
}

#[implement(IDropTarget)]
struct KestrelDropTarget {
    app: AppHandle,
    active_effect: AtomicU32,
}

impl KestrelDropTarget {
    fn new(app: AppHandle) -> Self {
        Self {
            app,
            active_effect: AtomicU32::new(DROPEFFECT_NONE.0),
        }
    }

    fn emit_to_island(&self, payload: UnifiedDropPayload) {
        if let Some(win) = self.app.get_webview_window(ISLAND_LABEL) {
            let _ = win.emit(ISLAND_UNIFIED_DROP_EVENT, payload);
        }
    }
}

impl IDropTarget_Impl for KestrelDropTarget_Impl {
    fn DragEnter(
        &self,
        pdataobj: Ref<'_, IDataObject>,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        _pt: &POINTL,
        pdweffect: *mut DROPEFFECT,
    ) -> windows_core::Result<()> {
        let mut effect = DROPEFFECT_NONE;
        if !is_internal_shelf_drag()
            && let Some(data_obj) = pdataobj.as_ref()
            && let Some(hint) = classify_data_object(data_obj)
        {
            effect = DROPEFFECT_COPY;
            self.emit_to_island(UnifiedDropPayload::Enter {
                hint: hint.to_string(),
            });
        }
        self.active_effect.store(effect.0, Ordering::Relaxed);
        if !pdweffect.is_null() {
            // SAFETY: OLE guarantees `pdweffect` is a valid writable out-pointer.
            unsafe {
                *pdweffect = effect;
            }
        }
        Ok(())
    }

    fn DragOver(
        &self,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        _pt: &POINTL,
        pdweffect: *mut DROPEFFECT,
    ) -> windows_core::Result<()> {
        let effect = if is_internal_shelf_drag() {
            DROPEFFECT_NONE
        } else {
            DROPEFFECT(self.active_effect.load(Ordering::Relaxed))
        };
        if !pdweffect.is_null() {
            // SAFETY: OLE guarantees `pdweffect` is a valid writable out-pointer.
            unsafe {
                *pdweffect = effect;
            }
        }
        Ok(())
    }

    fn DragLeave(&self) -> windows_core::Result<()> {
        let prev = self
            .active_effect
            .swap(DROPEFFECT_NONE.0, Ordering::Relaxed);
        if prev != DROPEFFECT_NONE.0 {
            self.emit_to_island(UnifiedDropPayload::Leave);
        }
        Ok(())
    }

    fn Drop(
        &self,
        pdataobj: Ref<'_, IDataObject>,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        _pt: &POINTL,
        pdweffect: *mut DROPEFFECT,
    ) -> windows_core::Result<()> {
        self.active_effect
            .store(DROPEFFECT_NONE.0, Ordering::Relaxed);
        let mut effect = DROPEFFECT_NONE;

        if !is_internal_shelf_drag()
            && let Some(data_obj) = pdataobj.as_ref()
        {
            let file_paths = read_hdrop_paths(data_obj);
            if !file_paths.is_empty() {
                effect = DROPEFFECT_COPY;
                self.emit_to_island(UnifiedDropPayload::DropFiles { paths: file_paths });
            } else {
                let url_fmt = read_utf16_format(data_obj, cf_url_w())
                    .or_else(|| read_utf8_format(data_obj, cf_url_a()));
                let html_fmt = read_utf8_format(data_obj, cf_html());
                let text_fmt = read_utf16_format(data_obj, CF_UNICODETEXT.0)
                    .or_else(|| read_utf8_format(data_obj, CF_TEXT.0));

                if let Some(resolved) = resolve_browser_drop(
                    url_fmt.as_deref(),
                    html_fmt.as_deref(),
                    text_fmt.as_deref(),
                ) {
                    effect = DROPEFFECT_COPY;
                    match resolved {
                        BrowserDropKind::Url { url, is_image } => {
                            self.emit_to_island(UnifiedDropPayload::DropUrl { url, is_image });
                        }
                        BrowserDropKind::Text(text) => {
                            self.emit_to_island(UnifiedDropPayload::DropText { text });
                        }
                    }
                } else {
                    self.emit_to_island(UnifiedDropPayload::Leave);
                }
            }
        }

        if !pdweffect.is_null() {
            // SAFETY: OLE guarantees `pdweffect` is a valid writable out-pointer.
            unsafe {
                *pdweffect = effect;
            }
        }
        Ok(())
    }
}

thread_local! {
    static REGISTERED_HWNDS: RefCell<HashSet<isize>> = RefCell::new(HashSet::new());
}

fn register_on_hwnd(hwnd: HWND, app: &AppHandle) {
    let key = hwnd.0 as isize;
    if key == 0 {
        return;
    }
    let already_registered = REGISTERED_HWNDS.with(|set| set.borrow().contains(&key));
    if already_registered {
        return;
    }

    let drop_target: IDropTarget = KestrelDropTarget::new(app.clone()).into();
    // SAFETY: Matches `wry`'s WebView2 drop registration: revoke Chromium's existing `IDropTarget`
    // (if any) and install our unified `IDropTarget` accepting files, URLs, images, and text.
    let revoke_res = unsafe { RevokeDragDrop(hwnd) };
    if revoke_res != Err(DRAGDROP_E_INVALIDHWND.into())
        && unsafe { RegisterDragDrop(hwnd, &drop_target) }.is_ok()
    {
        REGISTERED_HWNDS.with(|set| {
            set.borrow_mut().insert(key);
        });
        debug!(hwnd = key, "registered unified KestrelDropTarget on HWND");
    }
}

unsafe extern "system" fn enum_child_register(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if lparam.0 == 0 {
        return BOOL(0);
    }
    // SAFETY: `lparam.0` is a valid `&AppHandle` alive for the synchronous `EnumChildWindows` call.
    let app = unsafe { &*(lparam.0 as *const AppHandle) };
    register_on_hwnd(hwnd, app);
    BOOL(1)
}

fn attach_to_island_tree(window: &WebviewWindow, app: &AppHandle) {
    let Ok(raw_hwnd) = window.hwnd() else {
        return;
    };
    let root = HWND(raw_hwnd.0);
    register_on_hwnd(root, app);
    let lparam = LPARAM(ptr::from_ref(app) as isize);
    // SAFETY: `app` lives on the current stack frame across the synchronous `EnumChildWindows` call.
    unsafe {
        let _ = EnumChildWindows(Some(root), Some(enum_child_register), lparam);
    }
}

/// Installs Kestrel's unified OLE `IDropTarget` on the Dynamic Island window and all of its
/// WebView2 child HWNDs (`Chrome_WidgetWin_*` / `Chrome_RenderWidgetHostHWND`) so Explorer files
/// AND browser links, images, and text snippets can all be dropped smoothly without 🚫 cursors.
pub fn install_island_drop_target(app: &AppHandle, window: &WebviewWindow) {
    let app_for_wv = app.clone();
    let win_for_wv = window.clone();
    if let Err(err) = window.with_webview(move |_wv| {
        attach_to_island_tree(&win_for_wv, &app_for_wv);
    }) {
        warn!(error = %err, "initial with_webview drop-target attach failed; retrying");
    }

    // WebView2 spawns its inner `Chrome_RenderWidgetHostHWND` asynchronously; re-scan cleanly
    // at 500 ms and 1500 ms (idempotent — already-registered HWNDs are skipped).
    for delay_ms in [500u64, 1500u64] {
        let app_delayed = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            let app_ui = app_delayed.clone();
            let _ = app_delayed.run_on_main_thread(move || {
                if let Some(win) = app_ui.get_webview_window(ISLAND_LABEL) {
                    attach_to_island_tree(&win, &app_ui);
                }
            });
        });
    }
}
