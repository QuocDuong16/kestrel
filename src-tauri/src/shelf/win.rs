use std::ffi::OsStr;
use std::mem::{ManuallyDrop, size_of};
use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::WebviewWindow;
use tracing::{debug, warn};
use windows::Win32::Foundation::{
    DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, DV_E_FORMATETC, E_NOTIMPL,
    GlobalFree, HANDLE, HGLOBAL, OLE_E_ADVISENOTSUPPORTED, POINT, S_OK,
};
use windows::Win32::System::Com::{
    DATADIR_GET, DVASPECT_CONTENT, FORMATETC, IAdviseSink, IDataObject, IDataObject_Impl,
    IEnumFORMATETC, IEnumSTATDATA, STGMEDIUM, STGMEDIUM_0, TYMED_HGLOBAL,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GMEM_MOVEABLE, GMEM_ZEROINIT, GlobalAlloc, GlobalLock, GlobalUnlock,
};
use windows::Win32::System::Ole::{
    CF_HDROP, CF_UNICODETEXT, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE,
    DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, OleUninitialize,
};
use windows::Win32::System::SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS};
use windows::Win32::UI::Shell::{DROPFILES, SHCreateStdEnumFmtEtc};
use windows_core::{BOOL, Error, HRESULT, Ref, implement};

fn hdrop_formatetc() -> FORMATETC {
    FORMATETC {
        cfFormat: CF_HDROP.0,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    }
}

fn is_hdrop_request(fmt: *const FORMATETC) -> bool {
    if fmt.is_null() {
        return false;
    }
    // SAFETY: Caller passes a valid COM `FORMATETC` pointer after null check.
    let f = unsafe { &*fmt };
    f.cfFormat == CF_HDROP.0 && (f.tymed & (TYMED_HGLOBAL.0 as u32)) != 0
}

fn build_hdrop_hglobal(paths: &[PathBuf]) -> Result<HGLOBAL, String> {
    let mut wide_buf: Vec<u16> = Vec::new();
    for path in paths {
        wide_buf.extend(OsStr::new(path).encode_wide());
        wide_buf.push(0);
    }
    wide_buf.push(0); // Double-null terminator required by DROPFILES

    let header_size = size_of::<DROPFILES>();
    let total_bytes = header_size + wide_buf.len() * size_of::<u16>();

    // SAFETY: Allocates movable zero-initialized global memory for CF_HDROP.
    let hglobal = unsafe { GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_bytes) }
        .map_err(|err| format!("GlobalAlloc failed for CF_HDROP: {err}"))?;

    // SAFETY: `hglobal` is freshly allocated and valid for `total_bytes` bytes.
    let ptr = unsafe { GlobalLock(hglobal) };
    if ptr.is_null() {
        unsafe {
            let _ = GlobalFree(Some(hglobal));
        }
        return Err("GlobalLock returned null for CF_HDROP".to_string());
    }

    let header = DROPFILES {
        pFiles: header_size as u32,
        pt: POINT::default(),
        fNC: BOOL(0),
        fWide: BOOL(1),
    };

    // SAFETY: `ptr` points to a buffer of `header_size + wide_buf.len() * 2` bytes.
    unsafe {
        std::ptr::copy_nonoverlapping(
            (&header as *const DROPFILES).cast::<u8>(),
            ptr.cast::<u8>(),
            header_size,
        );
        std::ptr::copy_nonoverlapping(
            wide_buf.as_ptr().cast::<u8>(),
            ptr.cast::<u8>().add(header_size),
            wide_buf.len() * size_of::<u16>(),
        );
        let _ = GlobalUnlock(hglobal);
    }

    Ok(hglobal)
}

#[implement(IDropSource)]
struct KestrelDropSource;

impl IDropSource_Impl for KestrelDropSource_Impl {
    fn QueryContinueDrag(&self, fescapepressed: BOOL, grfkeystate: MODIFIERKEYS_FLAGS) -> HRESULT {
        if fescapepressed.as_bool() {
            DRAGDROP_S_CANCEL
        } else if (grfkeystate.0 & MK_LBUTTON.0) == 0 {
            DRAGDROP_S_DROP
        } else {
            S_OK
        }
    }

    fn GiveFeedback(&self, _dweffect: DROPEFFECT) -> HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

#[implement(IDataObject)]
struct KestrelFileDataObject {
    paths: Vec<PathBuf>,
}

impl IDataObject_Impl for KestrelFileDataObject_Impl {
    fn GetData(&self, pformatetcin: *const FORMATETC) -> windows::core::Result<STGMEDIUM> {
        if !is_hdrop_request(pformatetcin) {
            return Err(Error::from(DV_E_FORMATETC));
        }
        let hglobal = build_hdrop_hglobal(&self.paths).map_err(|_| Error::from(DV_E_FORMATETC))?;
        Ok(STGMEDIUM {
            tymed: TYMED_HGLOBAL.0 as u32,
            u: STGMEDIUM_0 { hGlobal: hglobal },
            pUnkForRelease: ManuallyDrop::new(None),
        })
    }

    fn GetDataHere(
        &self,
        _pformatetc: *const FORMATETC,
        _pmedium: *mut STGMEDIUM,
    ) -> windows::core::Result<()> {
        Err(Error::from(E_NOTIMPL))
    }

    fn QueryGetData(&self, pformatetc: *const FORMATETC) -> HRESULT {
        if is_hdrop_request(pformatetc) {
            S_OK
        } else {
            DV_E_FORMATETC
        }
    }

    fn GetCanonicalFormatEtc(
        &self,
        _pformatectin: *const FORMATETC,
        pformatetcout: *mut FORMATETC,
    ) -> HRESULT {
        if !pformatetcout.is_null() {
            // SAFETY: Valid out-pointer when non-null per COM contract.
            unsafe {
                (*pformatetcout).ptd = std::ptr::null_mut();
            }
        }
        E_NOTIMPL
    }

    fn SetData(
        &self,
        _pformatetc: *const FORMATETC,
        _pmedium: *const STGMEDIUM,
        _frelease: BOOL,
    ) -> windows::core::Result<()> {
        Err(Error::from(E_NOTIMPL))
    }

    fn EnumFormatEtc(&self, dwdirection: u32) -> windows::core::Result<IEnumFORMATETC> {
        if dwdirection != DATADIR_GET.0 as u32 {
            return Err(Error::from(E_NOTIMPL));
        }
        let fmts = [hdrop_formatetc()];
        // SAFETY: Passes a valid slice of `FORMATETC` structs to `SHCreateStdEnumFmtEtc`.
        unsafe { SHCreateStdEnumFmtEtc(&fmts) }
    }

    fn DAdvise(
        &self,
        _pformatetc: *const FORMATETC,
        _advf: u32,
        _padvsink: Ref<'_, IAdviseSink>,
    ) -> windows_core::Result<u32> {
        Err(Error::from(OLE_E_ADVISENOTSUPPORTED))
    }

    fn DUnadvise(&self, _dwconnection: u32) -> windows::core::Result<()> {
        Err(Error::from(OLE_E_ADVISENOTSUPPORTED))
    }

    fn EnumDAdvise(&self) -> windows::core::Result<IEnumSTATDATA> {
        Err(Error::from(OLE_E_ADVISENOTSUPPORTED))
    }
}

static INTERNAL_SHELF_DRAG: AtomicBool = AtomicBool::new(false);

pub fn is_internal_shelf_drag() -> bool {
    INTERNAL_SHELF_DRAG.load(Ordering::Relaxed)
}

struct InternalDragGuard;

impl InternalDragGuard {
    fn enter() -> Self {
        INTERNAL_SHELF_DRAG.store(true, Ordering::Relaxed);
        Self
    }
}

impl Drop for InternalDragGuard {
    fn drop(&mut self) {
        INTERNAL_SHELF_DRAG.store(false, Ordering::Relaxed);
    }
}

/// Initiates a native Windows OLE `CF_HDROP` drag-out operation on the main UI STA thread so
/// users can drop shelf files directly into Zalo, Discord, Gmail, Chrome, or File Explorer.
pub fn start_native_file_drag(window: &WebviewWindow, paths: &[PathBuf]) -> Result<(), String> {
    let existing: Vec<PathBuf> = paths.iter().filter(|p| p.exists()).cloned().collect();
    if existing.is_empty() {
        return Err("No existing files found to drag out".to_string());
    }

    window
        .run_on_main_thread(move || {
            let _drag_guard = InternalDragGuard::enter();
            // SAFETY: OLE is reference-counted per STA thread; we match every `Ok` with `OleUninitialize`.
            let ole_init_ok = unsafe { OleInitialize(None) }.is_ok();
            let data_obj: IDataObject = KestrelFileDataObject { paths: existing }.into();
            let drop_source: IDropSource = KestrelDropSource.into();
            let mut effect = DROPEFFECT::default();

            // SAFETY: Both COM interfaces are valid and owned for the duration of `DoDragDrop`.
            let hr = unsafe {
                DoDragDrop(
                    &data_obj,
                    &drop_source,
                    DROPEFFECT_COPY | DROPEFFECT_MOVE | DROPEFFECT_LINK,
                    &mut effect,
                )
            };
            debug!(hr = ?hr, effect = ?effect, "completed native Windows OLE file drag-out");

            if ole_init_ok {
                // SAFETY: Paired with the successful `OleInitialize` above on this thread.
                unsafe { OleUninitialize() };
            }
        })
        .map_err(|err| format!("failed to schedule native file drag on UI thread: {err}"))
}

/// Places one or more disk files onto the Windows Clipboard (`CF_HDROP`) so the user can
/// press `Ctrl+V` directly inside Zalo, Discord, Gmail, or File Explorer.
pub fn copy_files_to_clipboard(paths: &[PathBuf]) -> Result<(), String> {
    let existing: Vec<PathBuf> = paths.iter().filter(|p| p.exists()).cloned().collect();
    if existing.is_empty() {
        return Err("No existing files found to copy".to_string());
    }

    let hglobal = build_hdrop_hglobal(&existing)?;

    // SAFETY: Standard Win32 Clipboard sequence; ownership transfers to OS on `SetClipboardData` success.
    unsafe {
        OpenClipboard(None).map_err(|err| {
            let _ = GlobalFree(Some(hglobal));
            format!("OpenClipboard failed: {err}")
        })?;
        let _ = EmptyClipboard();
        let set_res = SetClipboardData(CF_HDROP.0 as u32, Some(HANDLE(hglobal.0)));
        let _ = CloseClipboard();
        if let Err(err) = set_res {
            let _ = GlobalFree(Some(hglobal));
            warn!(error = %err, "SetClipboardData(CF_HDROP) failed");
            return Err(format!("SetClipboardData(CF_HDROP) failed: {err}"));
        }
    }

    Ok(())
}

/// Places a UTF-16 text snippet onto the Windows Clipboard (`CF_UNICODETEXT`).
pub fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    let mut wide: Vec<u16> = text.encode_utf16().collect();
    wide.push(0);
    let total_bytes = wide.len() * size_of::<u16>();

    // SAFETY: Allocates movable global memory for `CF_UNICODETEXT`.
    let hglobal = unsafe { GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_bytes) }
        .map_err(|err| format!("GlobalAlloc failed for text clipboard: {err}"))?;

    // SAFETY: Copies UTF-16 code units into locked global buffer.
    let ptr = unsafe { GlobalLock(hglobal) };
    if ptr.is_null() {
        unsafe {
            let _ = GlobalFree(Some(hglobal));
        }
        return Err("GlobalLock returned null for text clipboard".to_string());
    }
    unsafe {
        std::ptr::copy_nonoverlapping(wide.as_ptr().cast::<u8>(), ptr.cast::<u8>(), total_bytes);
        let _ = GlobalUnlock(hglobal);
    }

    // SAFETY: Ownership transfers to OS upon successful `SetClipboardData`.
    unsafe {
        OpenClipboard(None).map_err(|err| {
            let _ = GlobalFree(Some(hglobal));
            format!("OpenClipboard failed: {err}")
        })?;
        let _ = EmptyClipboard();
        let set_res = SetClipboardData(CF_UNICODETEXT.0 as u32, Some(HANDLE(hglobal.0)));
        let _ = CloseClipboard();
        if let Err(err) = set_res {
            let _ = GlobalFree(Some(hglobal));
            return Err(format!("SetClipboardData(CF_UNICODETEXT) failed: {err}"));
        }
    }

    Ok(())
}
