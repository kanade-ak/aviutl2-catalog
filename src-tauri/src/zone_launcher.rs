// FancyZones 風カスタム起動 (ゾーン起動) モジュール
use std::{
    collections::{HashMap, HashSet},
    ffi::OsStr,
    iter::once,
    mem::size_of,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use url::Url;
use windows::{
    Win32::{
        Foundation::{
            CloseHandle, ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS, HANDLE, HWND, LPARAM, PROPERTYKEY, RECT, RPC_E_CHANGED_MODE,
        },
        Graphics::Dwm::{DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute},
        Storage::{
            EnhancedStorage::{PKEY_AppUserModel_ID, PKEY_Link_Arguments, PKEY_Link_TargetParsingPath},
            Packaging::Appx::{GetApplicationUserModelId, GetPackageFullName, GetPackagePathByFullName},
        },
        System::{
            Com::{
                CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance,
                CoInitializeEx, CoTaskMemFree, CoUninitialize,
                StructuredStorage::{PropVariantClear, PropVariantToString},
            },
            Threading::{
                GetProcessId, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
                QueryFullProcessImageNameW,
            },
        },
        UI::{
            Shell::{
                AO_NONE, ApplicationActivationManager, BHID_EnumItems, FOLDERID_AppsFolder,
                IApplicationActivationManager, IEnumShellItems, IShellItem, IShellItem2, KF_FLAG_DEFAULT,
                PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow},
                SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, SHGetKnownFolderItem, SIGDN_NORMALDISPLAY, ShellExecuteExW,
            },
            WindowsAndMessaging::{
                BringWindowToTop, EnumChildWindows, GW_HWNDNEXT, GW_OWNER, GWL_EXSTYLE, GetClassNameW,
                GetForegroundWindow, GetTopWindow, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextLengthW,
                GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, IsZoomed, SW_RESTORE,
                SW_SHOWNORMAL, SWP_NOACTIVATE, SWP_NOZORDER, SWP_SHOWWINDOW, SetForegroundWindow, SetWindowPos,
                ShowWindow, WS_EX_TOOLWINDOW,
            },
        },
    },
    core::{BOOL, GUID, Interface, PCWSTR, PWSTR},
};

use crate::commands::system::quote_windows_arg;
use crate::paths;

const OVERLAY_LABEL_PREFIX: &str = "zone-overlay-";
const SHELL_APPS_FOLDER_PREFIX: &str = "shell:AppsFolder\\";
const PKEY_APPUSERMODEL_PACKAGEFULLNAME: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
    pid: 21,
};
static OVERLAY_GENERATION: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
pub struct NormRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Zone {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub monitor: String,
    #[serde(default)]
    pub monitor_index: usize,
    pub rect: NormRect,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LaunchTarget {
    App {
        path: String,
        #[serde(default)]
        args: Vec<String>,
        #[serde(default)]
        working_dir: String,
        #[serde(default)]
        display_name: String,
        #[serde(default)]
        process_name: String,
        #[serde(default)]
        skip_window_placement: bool,
    },
    Url {
        url: String,
        #[serde(default)]
        browser: String,
        #[serde(default)]
        app_window: bool,
        #[serde(default)]
        display_name: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchItem {
    pub id: String,
    pub target: LaunchTarget,
    pub zone_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub hotkey: Option<String>,
    #[serde(default)]
    pub items: Vec<LaunchItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    pub workspace_id: String,
    pub hotkey: String,
    pub ok: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub index: usize,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub primary: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZoneStateView {
    pub zones: Vec<Zone>,
    pub workspaces: Vec<Workspace>,
    pub monitors: Vec<MonitorInfo>,
    pub hotkey_statuses: Vec<HotkeyStatus>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchResult {
    pub ok: bool,
    pub partial: bool,
    pub message: String,
    pub warnings: Vec<String>,
    pub workspace_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum LaunchOutcome {
    Placed(String),
    LaunchedWithoutPlacement { summary: String, reason: String },
}

fn format_launch_app_args(target: &str, args: &[String]) -> Result<String, String> {
    crate::commands::system::format_shell_launch_args(target, args)
}

fn target_skips_window_placement(target: &LaunchTarget) -> bool {
    matches!(target, LaunchTarget::App { skip_window_placement: true, .. })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningWindowInfo {
    pub hwnd: isize,
    pub pid: u32,
    pub title: String,
    pub exe_name: String,
    pub exe_path: Option<String>,
    pub monitor: String,
    pub monitor_index: usize,
    pub rect: NormRect,
    pub width_px: i32,
    pub height_px: i32,
    pub is_uwp_host: bool,
    pub is_packaged_app: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAppInfo {
    pub id: String,
    pub name: String,
    pub launch_path: String,
    pub args: Vec<String>,
    pub process_name: String,
    pub is_packaged_app: bool,
}

#[derive(Default)]
struct HotkeyRuntime {
    shortcut_to_workspace: HashMap<Shortcut, String>,
    statuses: Vec<HotkeyStatus>,
}

pub struct ZoneHotkeyState(Mutex<HotkeyRuntime>);

impl Default for ZoneHotkeyState {
    fn default() -> Self {
        Self(Mutex::new(HotkeyRuntime::default()))
    }
}

#[derive(Debug, Clone, Copy)]
struct RectPx {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

pub fn init(app: &AppHandle) {
    app.manage(ZoneHotkeyState::default());
    let _ = refresh_hotkeys_internal(app);
}

pub fn handle_global_shortcut(app: &AppHandle, shortcut: Shortcut, state: ShortcutState) {
    if state != ShortcutState::Pressed {
        return;
    }
    let workspace_id = {
        let Some(hotkey_state) = app.try_state::<ZoneHotkeyState>() else {
            return;
        };
        let Ok(runtime) = hotkey_state.0.lock() else {
            return;
        };
        runtime.shortcut_to_workspace.get(&shortcut).cloned()
    };
    let Some(workspace_id) = workspace_id else {
        return;
    };
    let settings = paths::read_settings_snapshot(app);
    let Some(ws) = settings.workspaces.into_iter().find(|w| w.id == workspace_id) else {
        return;
    };
    let app_clone = app.clone();
    thread::spawn(move || launch_workspace_internal(&app_clone, ws));
}

pub fn close_overlays_internal(app: &AppHandle) -> usize {
    let overlays: Vec<_> = app
        .webview_windows()
        .into_iter()
        .filter(|(label, _)| label.starts_with(OVERLAY_LABEL_PREFIX))
        .map(|(_, window)| window)
        .collect();
    let count = overlays.len();
    for window in overlays {
        let _ = window.close();
    }
    count
}

fn collect_monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    let primary_key = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (m.name().cloned(), m.position().x, m.position().y));

    let mut out = Vec::new();
    if let Ok(monitors) = app.available_monitors() {
        for (i, m) in monitors.iter().enumerate() {
            let pos = m.position();
            let name = m.name().cloned().unwrap_or_else(|| format!("display-{i}"));
            let primary = match &primary_key {
                Some((Some(p_name), _, _)) => m.name().is_some_and(|n| n == p_name),
                Some((None, px, py)) => pos.x == *px && pos.y == *py,
                None => pos.x == 0 && pos.y == 0,
            };
            out.push(MonitorInfo {
                index: i,
                name,
                x: pos.x,
                y: pos.y,
                width: m.size().width,
                height: m.size().height,
                scale: m.scale_factor(),
                primary,
            });
        }
    }
    out
}

fn clamp_unit(v: f64, fallback: f64) -> f64 {
    if v.is_finite() { v.clamp(0.0, 1.0) } else { fallback }
}

fn normalize_rect(rect: NormRect) -> NormRect {
    let x = clamp_unit(rect.x, 0.0);
    let y = clamp_unit(rect.y, 0.0);
    let w = clamp_unit(rect.w, 0.1).min(1.0 - x);
    let h = clamp_unit(rect.h, 0.1).min(1.0 - y);
    NormRect { x, y, w, h }
}

fn resolve_zone_rect(zone: &Zone, monitors: &[MonitorInfo]) -> Result<RectPx, String> {
    let monitor = monitors
        .iter()
        .find(|m| !zone.monitor.is_empty() && m.name == zone.monitor)
        .or_else(|| monitors.get(zone.monitor_index))
        .or_else(|| monitors.iter().find(|m| m.primary))
        .or_else(|| monitors.first())
        .ok_or_else(|| "対象モニタが見つかりません".to_string())?;

    let rect = normalize_rect(zone.rect);
    let mw = monitor.width as f64;
    let mh = monitor.height as f64;
    let left = monitor.x as f64 + rect.x * mw;
    let top = monitor.y as f64 + rect.y * mh;
    let max_w = (monitor.x as f64 + mw - left).max(1.0);
    let max_h = (monitor.y as f64 + mh - top).max(1.0);
    let w = (rect.w * mw).round().clamp(50.0_f64.min(max_w), max_w);
    let h = (rect.h * mh).round().clamp(50.0_f64.min(max_h), max_h);
    Ok(RectPx {
        x: left.round() as i32,
        y: top.round() as i32,
        w: w as i32,
        h: h as i32,
    })
}

fn refresh_hotkeys_internal(app: &AppHandle) -> Vec<HotkeyStatus> {
    let Some(hotkey_state) = app.try_state::<ZoneHotkeyState>() else {
        return Vec::new();
    };
    let Ok(mut runtime) = hotkey_state.0.lock() else {
        return Vec::new();
    };

    let _ = app.global_shortcut().unregister_all();
    runtime.shortcut_to_workspace.clear();
    runtime.statuses.clear();

    let workspaces = paths::read_settings_snapshot(app).workspaces;
    let mut statuses = Vec::new();
    let mut mapping = HashMap::new();

    for ws in workspaces {
        let Some(raw) = ws.hotkey.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string) else {
            continue;
        };

        let (ok, error) = match raw.parse::<Shortcut>() {
            Err(e) => (false, Some(format!("形式エラー: {e}"))),
            Ok(shortcut) => {
                if mapping.contains_key(&shortcut) {
                    (false, Some("他のワークスペースと重複しています".to_string()))
                } else {
                    match app.global_shortcut().register(shortcut) {
                        Ok(()) => {
                            mapping.insert(shortcut, ws.id.clone());
                            (true, None)
                        }
                        Err(e) => (false, Some(format!("登録できません（他アプリと競合の可能性）: {e}"))),
                    }
                }
            }
        };

        statuses.push(HotkeyStatus {
            workspace_id: ws.id,
            hotkey: raw,
            ok,
            error,
        });
    }

    runtime.shortcut_to_workspace = mapping;
    runtime.statuses = statuses.clone();
    statuses
}

fn current_hotkey_statuses(app: &AppHandle) -> Vec<HotkeyStatus> {
    let Some(hotkey_state) = app.try_state::<ZoneHotkeyState>() else {
        return Vec::new();
    };
    hotkey_state.0.lock().map(|r| r.statuses.clone()).unwrap_or_default()
}

struct ComGuard(bool);

impl ComGuard {
    fn init_sta() -> Result<Self, String> {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        if hr.is_ok() {
            Ok(Self(true))
        } else if hr == RPC_E_CHANGED_MODE {
            // 既に別アパートメントで初期化済みのスレッドでは終了時に CoUninitialize しない
            Ok(Self(false))
        } else {
            Err(format!("COM の初期化に失敗しました: {hr:?}"))
        }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

fn wide_str(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(once(0)).collect()
}

fn extract_apps_folder_aumid(path: &str) -> Option<&str> {
    let trimmed = path.trim();
    let prefix = "shell:appsfolder";
    if trimmed.len() <= prefix.len() + 1 {
        return None;
    }
    let head = trimmed.get(..prefix.len())?;
    if !head.eq_ignore_ascii_case(prefix) {
        return None;
    }
    let sep = trimmed.as_bytes().get(prefix.len()).copied()?;
    if sep != b'\\' && sep != b'/' {
        return None;
    }
    let rest = trimmed.get(prefix.len() + 1..)?.trim();
    (!rest.is_empty()).then_some(rest)
}

fn format_apps_folder_path(aumid: &str) -> String {
    format!("{SHELL_APPS_FOLDER_PREFIX}{aumid}")
}

fn aumid_package_family(aumid: &str) -> Option<&str> {
    aumid.split_once('!').map(|(family, _)| family).filter(|s| !s.is_empty())
}

fn exe_name_from_path(path: Option<&str>) -> String {
    path.and_then(|full| PathBuf::from(full).file_name().map(|s| s.to_string_lossy().into_owned()))
        .unwrap_or_default()
}

fn is_application_frame_host_name(exe_name: &str) -> bool {
    exe_name.eq_ignore_ascii_case("ApplicationFrameHost.exe")
}

fn is_application_frame_host_path(path: &str) -> bool {
    let trimmed = path.trim().trim_matches('"');
    is_application_frame_host_name(&exe_name_from_path(Some(trimmed)))
}

fn is_path_under_dir(path: &str, dir: &str) -> bool {
    let norm_path = path.trim().replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase();
    let norm_dir = dir.trim().replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase();
    if norm_path.is_empty() || norm_dir.is_empty() {
        return false;
    }
    norm_path == norm_dir
        || (norm_path.starts_with(&norm_dir) && norm_path.as_bytes().get(norm_dir.len()) == Some(&b'\\'))
}

fn is_windows_apps_path(path: &str) -> bool {
    let norm = path.replace('/', "\\").to_ascii_lowercase();
    norm.contains("\\windowsapps\\")
}

fn is_launchable_file_path(path: &str) -> bool {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return false;
    }
    let p = Path::new(trimmed);
    let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "exe" | "bat" | "cmd" | "com" | "msc" | "lnk"
    ) && p.is_file()
}

fn split_windows_args(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut has_token = false;
    let mut backslashes = 0usize;

    for ch in raw.chars() {
        match ch {
            '\\' => {
                backslashes += 1;
                has_token = true;
            }
            '"' => {
                if backslashes > 0 {
                    current.push_str(&"\\".repeat(backslashes / 2));
                    if backslashes % 2 == 1 {
                        current.push('"');
                        backslashes = 0;
                        has_token = true;
                        continue;
                    }
                    backslashes = 0;
                }
                in_quotes = !in_quotes;
                has_token = true;
            }
            c if c.is_whitespace() && !in_quotes => {
                if backslashes > 0 {
                    current.push_str(&"\\".repeat(backslashes));
                    backslashes = 0;
                }
                if has_token {
                    out.push(std::mem::take(&mut current));
                    has_token = false;
                }
            }
            c => {
                if backslashes > 0 {
                    current.push_str(&"\\".repeat(backslashes));
                    backslashes = 0;
                }
                current.push(c);
                has_token = true;
            }
        }
    }
    if backslashes > 0 {
        current.push_str(&"\\".repeat(backslashes));
    }
    if has_token {
        out.push(current);
    }
    out
}

fn xml_attr_value<'a>(tag: &'a str, attr_name: &str) -> Option<&'a str> {
    let bytes = tag.as_bytes();
    let name_bytes = attr_name.as_bytes();
    let mut i = 0usize;
    while i + name_bytes.len() < bytes.len() {
        let prev_ok = i == 0 || bytes[i - 1].is_ascii_whitespace();
        if prev_ok
            && bytes[i..i + name_bytes.len()].eq_ignore_ascii_case(name_bytes)
            && bytes.get(i + name_bytes.len()) == Some(&b'=')
        {
            let mut j = i + name_bytes.len() + 1;
            while bytes.get(j).is_some_and(|b| b.is_ascii_whitespace()) {
                j += 1;
            }
            let quote = *bytes.get(j)?;
            if quote == b'"' || quote == b'\'' {
                let start = j + 1;
                let rest = &tag[start..];
                let end = rest.find(quote as char)?;
                return Some(&rest[..end]);
            }
        }
        i += 1;
    }
    None
}

fn extract_manifest_executable(xml: &str, app_id: Option<&str>) -> Option<String> {
    let mut fallback: Option<String> = None;
    let mut rest = xml;
    while let Some(pos) = rest.find("<Application") {
        let after = &rest[pos + "<Application".len()..];
        let next_ch = after.chars().next();
        rest = after;
        if !next_ch.is_some_and(|c| c.is_ascii_whitespace() || c == '>' || c == '/') {
            continue;
        }
        let Some(end) = after.find('>') else {
            break;
        };
        let tag = &after[..end];
        rest = &after[end + 1..];

        let Some(exec_raw) = xml_attr_value(tag, "Executable").map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let file_name = exe_name_from_path(Some(exec_raw));
        if file_name.is_empty() {
            continue;
        }
        if let Some(target_id) = app_id {
            if xml_attr_value(tag, "Id").is_some_and(|id| id.eq_ignore_ascii_case(target_id)) {
                return Some(file_name);
            }
        }
        if fallback.is_none() {
            fallback = Some(file_name);
        }
    }
    fallback
}

fn package_path_by_full_name(package_full_name: &str) -> Option<String> {
    if package_full_name.trim().is_empty() || package_full_name.contains('\0') {
        return None;
    }
    let pfn_w = wide_str(package_full_name);
    unsafe {
        let mut path_len: u32 = 0;
        let rc = GetPackagePathByFullName(PCWSTR(pfn_w.as_ptr()), &mut path_len, None);
        if rc != ERROR_INSUFFICIENT_BUFFER || path_len == 0 {
            return None;
        }
        let mut path_buf = vec![0u16; path_len as usize];
        let rc2 = GetPackagePathByFullName(
            PCWSTR(pfn_w.as_ptr()),
            &mut path_len,
            Some(PWSTR(path_buf.as_mut_ptr())),
        );
        if rc2 != ERROR_SUCCESS || path_len == 0 {
            return None;
        }
        let text_len = path_buf
            .iter()
            .position(|&c| c == 0)
            .unwrap_or((path_len as usize).saturating_sub(1));
        let path = String::from_utf16_lossy(&path_buf[..text_len]).trim().to_string();
        (!path.is_empty()).then_some(path)
    }
}

fn resolve_package_executable_name(package_full_name: &str, aumid: &str) -> String {
    let Some(pkg_dir) = package_path_by_full_name(package_full_name) else {
        return String::new();
    };
    let manifest_path = Path::new(&pkg_dir).join("AppxManifest.xml");
    let Ok(xml) = std::fs::read_to_string(manifest_path) else {
        return String::new();
    };
    let app_id = aumid.split_once('!').map(|(_, id)| id).filter(|s| !s.is_empty());
    extract_manifest_executable(&xml, app_id).unwrap_or_default()
}

fn take_pwstr_co_task_mem(pwstr: PWSTR) -> Option<String> {
    if pwstr.is_null() {
        return None;
    }
    let text = unsafe { pwstr.to_string().ok() };
    unsafe { CoTaskMemFree(Some(pwstr.0.cast())) };
    text.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn shell_item_string_prop(item: &IShellItem2, key: &PROPERTYKEY) -> Option<String> {
    let raw = unsafe { item.GetString(key).ok()? };
    take_pwstr_co_task_mem(raw)
}

fn list_installed_apps_internal() -> Result<Vec<InstalledAppInfo>, String> {
    let _com = ComGuard::init_sta()?;
    let folder: IShellItem = unsafe {
        SHGetKnownFolderItem(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, None)
            .map_err(|e| format!("スタートメニューアプリ一覧の取得に失敗しました: {e}"))?
    };
    let enumerator: IEnumShellItems = unsafe {
        folder
            .BindToHandler(None, &BHID_EnumItems)
            .map_err(|e| format!("アプリ一覧の列挙に失敗しました: {e}"))?
    };

    let mut out = Vec::new();
    let mut seen = HashSet::new();

    loop {
        let mut batch: [Option<IShellItem>; 1] = [None];
        let mut fetched = 0u32;
        let hr = unsafe { enumerator.Next(&mut batch, Some(&mut fetched)) };
        if hr.is_err() || fetched == 0 {
            break;
        }
        let Some(item) = batch[0].take() else {
            break;
        };
        let name = unsafe { item.GetDisplayName(SIGDN_NORMALDISPLAY).ok() }
            .and_then(take_pwstr_co_task_mem)
            .unwrap_or_default();
        if name.is_empty() {
            continue;
        }
        let Ok(item2) = item.cast::<IShellItem2>() else {
            continue;
        };

        let aumid = shell_item_string_prop(&item2, &PKEY_AppUserModel_ID);
        let pkg_full = shell_item_string_prop(&item2, &PKEY_APPUSERMODEL_PACKAGEFULLNAME);
        let target_path = shell_item_string_prop(&item2, &PKEY_Link_TargetParsingPath);
        let raw_args = shell_item_string_prop(&item2, &PKEY_Link_Arguments).unwrap_or_default();

        let entry = if let (Some(pkg), Some(aumid_val)) = (pkg_full.as_deref(), aumid.as_deref()) {
            let launch_path = format_apps_folder_path(aumid_val);
            let process_name = resolve_package_executable_name(pkg, aumid_val);
            Some(InstalledAppInfo {
                id: aumid_val.to_string(),
                name,
                launch_path,
                args: Vec::new(),
                process_name,
                is_packaged_app: true,
            })
        } else if let Some(target) = target_path.as_deref().filter(|p| is_launchable_file_path(p)) {
            let args = split_windows_args(&raw_args);
            let process_name = exe_name_from_path(Some(target));
            let id = aumid.unwrap_or_else(|| format!("{target}|{}", args.join(" ")));
            Some(InstalledAppInfo {
                id,
                name,
                launch_path: target.to_string(),
                args,
                process_name,
                is_packaged_app: false,
            })
        } else {
            None
        };

        let Some(mut app_info) = entry else {
            continue;
        };
        let dedupe_key = format!(
            "{}|{}|{}",
            app_info.name.to_lowercase(),
            app_info.launch_path.to_lowercase(),
            app_info.args.join("\0").to_lowercase()
        );
        if seen.insert(dedupe_key.clone()) {
            app_info.id = dedupe_key;
            out.push(app_info);
        }
    }

    out.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.process_name.to_lowercase().cmp(&b.process_name.to_lowercase()))
    });
    Ok(out)
}

fn top_level_windows() -> Vec<HWND> {
    let mut out = Vec::new();
    unsafe {
        let mut cur = GetTopWindow(None).ok();
        while let Some(hwnd) = cur {
            out.push(hwnd);
            cur = GetWindow(hwnd, GW_HWNDNEXT).ok();
        }
    }
    out
}

// cloaked / 非表示の UWP フレームウィンドウを除外し可視ウィンドウのみをスナップショットする
fn snapshot_visible_windows(self_pid: u32) -> HashSet<isize> {
    top_level_windows()
        .into_iter()
        .filter(|&hwnd| is_real_candidate(hwnd, self_pid).is_some())
        .map(|h| h.0 as isize)
        .collect()
}

fn window_pid(hwnd: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
    }
    pid
}

fn window_title(hwnd: HWND) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; len as usize + 1];
        let got = GetWindowTextW(hwnd, &mut buf);
        if got <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..got as usize])
    }
}

fn window_class(hwnd: HWND) -> String {
    unsafe {
        let mut buf = [0u16; 256];
        let len = GetClassNameW(hwnd, &mut buf);
        if len <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

fn is_window_cloaked(hwnd: HWND) -> bool {
    let mut cloaked: u32 = 0;
    let res = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            size_of::<u32>() as u32,
        )
    };
    res.is_ok() && cloaked != 0
}

struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.0.is_null() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

fn process_exe_path(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let handle = OwnedHandle(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?);
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let res = QueryFullProcessImageNameW(handle.0, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        if res.is_err() || len == 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

fn process_exe_name(pid: u32) -> String {
    exe_name_from_path(process_exe_path(pid).as_deref())
}

fn process_aumid(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let handle = OwnedHandle(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?);
        let mut len: u32 = 0;
        let rc = GetApplicationUserModelId(handle.0, &mut len, None);
        if rc != ERROR_INSUFFICIENT_BUFFER || len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize];
        let rc2 = GetApplicationUserModelId(handle.0, &mut len, Some(PWSTR(buf.as_mut_ptr())));
        if rc2 != ERROR_SUCCESS || len == 0 {
            return None;
        }
        let text_len = buf.iter().position(|&c| c == 0).unwrap_or((len as usize).saturating_sub(1));
        let aumid = String::from_utf16_lossy(&buf[..text_len]).trim().to_string();
        (!aumid.is_empty()).then_some(aumid)
    }
}

fn process_package_path(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let handle = OwnedHandle(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?);
        let mut pfn_len: u32 = 0;
        let rc = GetPackageFullName(handle.0, &mut pfn_len, None);
        if rc != ERROR_INSUFFICIENT_BUFFER || pfn_len == 0 {
            return None;
        }
        let mut pfn_buf = vec![0u16; pfn_len as usize];
        let rc2 = GetPackageFullName(handle.0, &mut pfn_len, Some(PWSTR(pfn_buf.as_mut_ptr())));
        if rc2 != ERROR_SUCCESS || pfn_len == 0 {
            return None;
        }

        let mut path_len: u32 = 0;
        let rc3 = GetPackagePathByFullName(PCWSTR(pfn_buf.as_ptr()), &mut path_len, None);
        if rc3 != ERROR_INSUFFICIENT_BUFFER || path_len == 0 {
            return None;
        }
        let mut path_buf = vec![0u16; path_len as usize];
        let rc4 = GetPackagePathByFullName(
            PCWSTR(pfn_buf.as_ptr()),
            &mut path_len,
            Some(PWSTR(path_buf.as_mut_ptr())),
        );
        if rc4 != ERROR_SUCCESS || path_len == 0 {
            return None;
        }
        let text_len = path_buf
            .iter()
            .position(|&c| c == 0)
            .unwrap_or((path_len as usize).saturating_sub(1));
        let path = String::from_utf16_lossy(&path_buf[..text_len]).trim().to_string();
        (!path.is_empty()).then_some(path)
    }
}

struct UwpChildSearch {
    host_pid: u32,
    core_window_pid: Option<u32>,
    aumid_child_pid: Option<u32>,
    fallback_child_pid: Option<u32>,
}

unsafe extern "system" fn enum_uwp_child_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let state = unsafe { &mut *(lparam.0 as *mut UwpChildSearch) };
    let pid = window_pid(hwnd);
    if pid == 0 || pid == state.host_pid {
        return BOOL(1);
    }
    if state.fallback_child_pid.is_none() {
        state.fallback_child_pid = Some(pid);
    }
    if window_class(hwnd).eq_ignore_ascii_case("Windows.UI.Core.CoreWindow") {
        state.core_window_pid = Some(pid);
        return BOOL(0);
    }
    if state.aumid_child_pid.is_none() && process_aumid(pid).is_some() {
        state.aumid_child_pid = Some(pid);
    }
    BOOL(1)
}

fn find_uwp_child_pid(hwnd: HWND, host_pid: u32) -> Option<u32> {
    let mut state = UwpChildSearch {
        host_pid,
        core_window_pid: None,
        aumid_child_pid: None,
        fallback_child_pid: None,
    };
    unsafe {
        let _ = EnumChildWindows(
            Some(hwnd),
            Some(enum_uwp_child_proc),
            LPARAM((&mut state as *mut UwpChildSearch) as isize),
        );
    }
    state
        .core_window_pid
        .or(state.aumid_child_pid)
        .or(state.fallback_child_pid)
}

// ApplicationFrameHost ウィンドウに PKEY_AppUserModel_ID が付いている場合のフォールバック取得
fn window_property_aumid(hwnd: HWND) -> Option<String> {
    let _com = ComGuard::init_sta().ok()?;
    unsafe {
        let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd).ok()?;
        let mut pv = store.GetValue(&PKEY_AppUserModel_ID).ok()?;
        let mut buf = [0u16; 512];
        let converted = PropVariantToString(&pv, &mut buf).is_ok();
        let _ = PropVariantClear(&mut pv);
        if !converted {
            return None;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let value = String::from_utf16_lossy(&buf[..len]).trim().to_string();
        // パッケージ AUMID 形式 (PackageFamilyName!AppId) のみ採用する
        (!value.is_empty() && value.contains('!')).then_some(value)
    }
}

struct ResolvedWindowApp {
    pid: u32,
    exe_name: String,
    exe_path: Option<String>,
    is_uwp_host: bool,
    is_packaged_app: bool,
}

fn resolve_window_app(hwnd: HWND, host_pid: u32) -> ResolvedWindowApp {
    let host_exe_path = process_exe_path(host_pid);
    let host_exe_name = exe_name_from_path(host_exe_path.as_deref());

    if is_application_frame_host_name(&host_exe_name) {
        if let Some(child_pid) = find_uwp_child_pid(hwnd, host_pid) {
            let child_exe_path = process_exe_path(child_pid);
            let child_exe_name = exe_name_from_path(child_exe_path.as_deref());
            let aumid = process_aumid(child_pid).or_else(|| window_property_aumid(hwnd));
            if let Some(aumid) = aumid {
                return ResolvedWindowApp {
                    pid: child_pid,
                    exe_name: if child_exe_name.is_empty() {
                        host_exe_name
                    } else {
                        child_exe_name
                    },
                    exe_path: Some(format_apps_folder_path(&aumid)),
                    is_uwp_host: false,
                    is_packaged_app: true,
                };
            }
        } else if let Some(aumid) = window_property_aumid(hwnd) {
            return ResolvedWindowApp {
                pid: host_pid,
                exe_name: host_exe_name,
                exe_path: Some(format_apps_folder_path(&aumid)),
                is_uwp_host: false,
                is_packaged_app: true,
            };
        }

        return ResolvedWindowApp {
            pid: host_pid,
            exe_name: host_exe_name,
            exe_path: host_exe_path,
            is_uwp_host: true,
            is_packaged_app: false,
        };
    }

    // ApplicationFrameHost を使わない MSIX / WindowsApps パッケージアプリも AUMID 起動へ変換する
    if let Some(aumid) = process_aumid(host_pid) {
        let belongs_to_package = host_exe_path.as_deref().is_some_and(|exe| {
            process_package_path(host_pid).is_some_and(|pkg_dir| is_path_under_dir(exe, &pkg_dir))
                || is_windows_apps_path(exe)
        });
        if belongs_to_package {
            return ResolvedWindowApp {
                pid: host_pid,
                exe_name: host_exe_name,
                exe_path: Some(format_apps_folder_path(&aumid)),
                is_uwp_host: false,
                is_packaged_app: true,
            };
        }
    }

    ResolvedWindowApp {
        pid: host_pid,
        exe_name: host_exe_name,
        exe_path: host_exe_path,
        is_uwp_host: false,
        is_packaged_app: false,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PackageWindowMatch {
    None,
    Family,
    Exact,
}

fn match_packaged_window(
    hwnd: HWND,
    host_pid: u32,
    preferred_pid: Option<u32>,
    expected_aumid: &str,
) -> PackageWindowMatch {
    let host_exe_name = process_exe_name(host_pid);
    let is_uwp_host = is_application_frame_host_name(&host_exe_name);
    let real_pid = if is_uwp_host {
        find_uwp_child_pid(hwnd, host_pid)
    } else {
        Some(host_pid)
    };

    let win_aumid = real_pid
        .and_then(process_aumid)
        .or_else(|| is_uwp_host.then(|| window_property_aumid(hwnd)).flatten());

    if let Some(aumid) = win_aumid.as_deref() {
        if aumid.eq_ignore_ascii_case(expected_aumid) {
            return PackageWindowMatch::Exact;
        }
    }
    if preferred_pid.is_some_and(|pref| real_pid == Some(pref)) {
        return PackageWindowMatch::Exact;
    }
    if let (Some(win_family), Some(exp_family)) = (
        win_aumid.as_deref().and_then(aumid_package_family),
        aumid_package_family(expected_aumid),
    ) && win_family.eq_ignore_ascii_case(exp_family)
    {
        return PackageWindowMatch::Family;
    }
    PackageWindowMatch::None
}

fn find_existing_packaged_window(
    before: &HashSet<isize>,
    claimed: &HashSet<isize>,
    self_pid: u32,
    preferred_pid: Option<u32>,
    expected_aumid: &str,
) -> Option<HWND> {
    let fg_key = unsafe { GetForegroundWindow() }.0 as isize;
    let mut best_fg: Option<HWND> = None;
    let mut best_exact: Option<HWND> = None;
    let mut best_family: Option<HWND> = None;

    for hwnd in top_level_windows() {
        let key = hwnd.0 as isize;
        if !before.contains(&key) || claimed.contains(&key) {
            continue;
        }
        let Some(host_pid) = is_real_candidate(hwnd, self_pid) else {
            continue;
        };
        let matched = match_packaged_window(hwnd, host_pid, preferred_pid, expected_aumid);
        if matched == PackageWindowMatch::None {
            continue;
        }
        if key == fg_key && best_fg.is_none() {
            best_fg = Some(hwnd);
        }
        match matched {
            PackageWindowMatch::Exact if best_exact.is_none() => best_exact = Some(hwnd),
            PackageWindowMatch::Family if best_family.is_none() => best_family = Some(hwnd),
            _ => {}
        }
    }

    best_fg.or(best_exact).or(best_family)
}

fn wait_for_packaged_window(
    before: &HashSet<isize>,
    claimed: &HashSet<isize>,
    self_pid: u32,
    preferred_pid: Option<u32>,
    expected_aumid: &str,
    timeout: Duration,
) -> Option<HWND> {
    let started = Instant::now();
    let family_wait = Duration::from_millis(300);
    let existing_fallback_wait = Duration::from_millis(2200);
    let mut family_first_seen: HashMap<isize, Instant> = HashMap::new();

    while started.elapsed() < timeout {
        let mut current_family = HashSet::new();
        for hwnd in top_level_windows() {
            let key = hwnd.0 as isize;
            if before.contains(&key) || claimed.contains(&key) {
                continue;
            }
            let Some(host_pid) = is_real_candidate(hwnd, self_pid) else {
                continue;
            };
            match match_packaged_window(hwnd, host_pid, preferred_pid, expected_aumid) {
                PackageWindowMatch::Exact => return Some(hwnd),
                PackageWindowMatch::Family => {
                    current_family.insert(key);
                    let seen_at = *family_first_seen.entry(key).or_insert_with(Instant::now);
                    if seen_at.elapsed() >= family_wait {
                        return Some(hwnd);
                    }
                }
                PackageWindowMatch::None => {}
            }
        }
        family_first_seen.retain(|k, _| current_family.contains(k));

        // 単一インスタンスの UWP / Store アプリは既存ウィンドウをアクティブにするだけの場合がある
        if started.elapsed() >= existing_fallback_wait && family_first_seen.is_empty() {
            if let Some(existing) =
                find_existing_packaged_window(before, claimed, self_pid, preferred_pid, expected_aumid)
            {
                return Some(existing);
            }
        }

        thread::sleep(Duration::from_millis(120));
    }

    let mut oldest: Option<(isize, Instant)> = None;
    for (k, seen_at) in family_first_seen {
        let hwnd = HWND(k as *mut core::ffi::c_void);
        if unsafe { IsWindow(Some(hwnd)) }.as_bool() && oldest.is_none_or(|(_, t)| seen_at < t) {
            oldest = Some((k, seen_at));
        }
    }
    oldest
        .map(|(k, _)| HWND(k as *mut core::ffi::c_void))
        .or_else(|| find_existing_packaged_window(before, claimed, self_pid, preferred_pid, expected_aumid))
}

fn visible_window_rect(hwnd: HWND) -> Option<RECT> {
    let mut frame_rect = RECT::default();
    let ok_frame = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut frame_rect as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        )
    }
    .is_ok();
    if ok_frame && frame_rect.right > frame_rect.left && frame_rect.bottom > frame_rect.top {
        return Some(frame_rect);
    }
    let mut win_rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut win_rect) }.ok()?;
    (win_rect.right > win_rect.left && win_rect.bottom > win_rect.top).then_some(win_rect)
}

fn find_monitor_for_rect<'a>(rect: &RECT, monitors: &'a [MonitorInfo]) -> Option<&'a MonitorInfo> {
    let cx = (rect.left + rect.right) / 2;
    let cy = (rect.top + rect.bottom) / 2;
    monitors
        .iter()
        .find(|m| cx >= m.x && cx < m.x + m.width as i32 && cy >= m.y && cy < m.y + m.height as i32)
        .or_else(|| monitors.iter().find(|m| m.primary))
        .or_else(|| monitors.first())
}

fn is_real_candidate(hwnd: HWND, self_pid: u32) -> Option<u32> {
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() {
            return None;
        }
        if is_window_cloaked(hwnd) {
            return None;
        }
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        if (ex_style & WS_EX_TOOLWINDOW.0 as i32) != 0 {
            return None;
        }
        let pid = window_pid(hwnd);
        if pid == 0 || pid == self_pid {
            return None;
        }
        if let Ok(owner) = GetWindow(hwnd, GW_OWNER)
            && !owner.0.is_null()
        {
            return None;
        }
        const BLACKLIST: &[&str] = &[
            "Progman",
            "WorkerW",
            "Shell_TrayWnd",
            "Shell_SecondaryTrayWnd",
            "Windows.UI.Core.CoreWindow",
            "ApplicationManager_DesktopShellWindow",
            "tooltips_class32",
            "SysShadow",
            "ForegroundStaging",
            "MultitaskingViewFrame",
            "XamlExplorerHostIslandWindow",
        ];
        let class = window_class(hwnd);
        if BLACKLIST.iter().any(|b| class.eq_ignore_ascii_case(b)) {
            return None;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return None;
        }
        let w = rect.right - rect.left;
        let h = rect.bottom - rect.top;
        (w >= 120 && h >= 80).then_some(pid)
    }
}

fn wait_for_new_window(
    before: &HashSet<isize>,
    claimed: &HashSet<isize>,
    self_pid: u32,
    preferred_pid: Option<u32>,
    process_filter: Option<&[String]>,
    timeout: Duration,
) -> Option<HWND> {
    let started = Instant::now();
    let mut fallback_first_seen: HashMap<isize, Instant> = HashMap::new();
    let fallback_wait = Duration::from_millis(700);

    while started.elapsed() < timeout {
        let mut current_candidates = HashSet::new();
        for hwnd in top_level_windows() {
            let key = hwnd.0 as isize;
            if before.contains(&key) || claimed.contains(&key) {
                continue;
            }
            let Some(pid) = is_real_candidate(hwnd, self_pid) else {
                continue;
            };

            if preferred_pid.is_some_and(|pref| pid == pref) {
                return Some(hwnd);
            }

            if let Some(filter) = process_filter {
                let exe = process_exe_name(pid);
                if filter.iter().any(|f| exe.eq_ignore_ascii_case(f)) {
                    return Some(hwnd);
                }
                // ブラウザ等のプロセスフィルタ指定時は無関係な別アプリの窓を拾わない
                continue;
            }

            if window_title(hwnd).is_empty() {
                continue;
            }
            current_candidates.insert(key);
            let seen_at = *fallback_first_seen.entry(key).or_insert_with(Instant::now);
            if seen_at.elapsed() >= fallback_wait {
                return Some(hwnd);
            }
        }
        fallback_first_seen.retain(|k, _| current_candidates.contains(k));
        thread::sleep(Duration::from_millis(120));
    }

    // タイムアウト時点で生存している最古の汎用候補を返す
    if process_filter.is_none() {
        let mut oldest: Option<(isize, Instant)> = None;
        for (k, seen_at) in fallback_first_seen {
            let hwnd = HWND(k as *mut core::ffi::c_void);
            if unsafe { IsWindow(Some(hwnd)) }.as_bool() && oldest.is_none_or(|(_, t)| seen_at < t) {
                oldest = Some((k, seen_at));
            }
        }
        return oldest.map(|(k, _)| HWND(k as *mut core::ffi::c_void));
    }
    None
}

// DWM の不可視リサイズ枠を考慮して SetWindowPos 用の補正矩形を求める
fn compensate_dwm_frame(hwnd: HWND, desired: &RectPx) -> RectPx {
    let mut win_rect = RECT::default();
    let mut frame_rect = RECT::default();
    let ok_win = unsafe { GetWindowRect(hwnd, &mut win_rect) }.is_ok();
    let ok_frame = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut frame_rect as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        )
    }
    .is_ok();
    if !ok_win || !ok_frame {
        return *desired;
    }
    let pad_left = frame_rect.left - win_rect.left;
    let pad_top = frame_rect.top - win_rect.top;
    let pad_right = win_rect.right - frame_rect.right;
    let pad_bottom = win_rect.bottom - frame_rect.bottom;
    RectPx {
        x: desired.x - pad_left,
        y: desired.y - pad_top,
        w: (desired.w + pad_left + pad_right).max(50),
        h: (desired.h + pad_top + pad_bottom).max(50),
    }
}

fn place_window(hwnd: HWND, rect: &RectPx) -> Result<(), String> {
    unsafe {
        if !IsWindow(Some(hwnd)).as_bool() {
            return Err("対象ウィンドウが既に閉じられています".to_string());
        }
        for attempt in 0..6 {
            if !IsWindow(Some(hwnd)).as_bool() {
                break;
            }
            if IsZoomed(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let adjusted = compensate_dwm_frame(hwnd, rect);
            SetWindowPos(
                hwnd,
                None,
                adjusted.x,
                adjusted.y,
                adjusted.w,
                adjusted.h,
                SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
            .map_err(|e| format!("ウィンドウ移動に失敗しました: {e}"))?;
            if attempt < 5 {
                thread::sleep(Duration::from_millis(180));
            }
        }
        if IsWindow(Some(hwnd)).as_bool() {
            let _ = BringWindowToTop(hwnd);
            let _ = SetForegroundWindow(hwnd);
        }
    }
    Ok(())
}

fn activate_packaged_app(aumid: &str, params: &str) -> Result<Option<u32>, String> {
    if aumid.contains('\0') || params.contains('\0') {
        return Err("起動指定に無効な文字（NUL）が含まれています".to_string());
    }
    let _com = ComGuard::init_sta()?;
    let aumid_w = wide_str(aumid);
    let params_w = (!params.is_empty()).then(|| wide_str(params));
    unsafe {
        let manager: IApplicationActivationManager =
            CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_LOCAL_SERVER)
                .map_err(|e| format!("UWP / Store アプリ起動マネージャの初期化に失敗しました: {e}"))?;
        let pid = manager
            .ActivateApplication(
                PCWSTR(aumid_w.as_ptr()),
                params_w.as_ref().map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
                AO_NONE,
            )
            .map_err(|e| format!("UWP / Store アプリの起動に失敗しました ({aumid}): {e}"))?;
        Ok((pid != 0).then_some(pid))
    }
}

fn shell_execute(file: &str, params: &str, working_dir: &str) -> Result<Option<u32>, String> {
    if file.contains('\0') || params.contains('\0') || working_dir.contains('\0') {
        return Err("起動指定に無効な文字（NUL）が含まれています".to_string());
    }
    let _com = ComGuard::init_sta();
    let file_w = wide_str(file);
    let params_w = (!params.is_empty()).then(|| wide_str(params));
    let dir_w = (!working_dir.is_empty()).then(|| wide_str(working_dir));

    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpFile: PCWSTR(file_w.as_ptr()),
        lpParameters: params_w.as_ref().map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
        lpDirectory: dir_w.as_ref().map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };

    unsafe {
        ShellExecuteExW(&mut info).map_err(|e| format!("起動に失敗しました ({file}): {e}"))?;
        if info.hProcess.0.is_null() {
            return Ok(None);
        }
        let pid = GetProcessId(info.hProcess);
        let _ = CloseHandle(info.hProcess);
        Ok((pid != 0).then_some(pid))
    }
}

fn validate_launch_url(raw: &str) -> Result<String, String> {
    let parsed = Url::parse(raw).map_err(|e| format!("無効な URL です: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed.to_string()),
        other => Err(format!("http / https 以外の URL スキームは起動できません: {other}")),
    }
}

fn exe_exists(path: PathBuf) -> Option<PathBuf> {
    path.is_file().then_some(path)
}

fn find_edge() -> Option<PathBuf> {
    let pf86 = std::env::var("ProgramFiles(x86)").unwrap_or_default();
    let pf = std::env::var("ProgramFiles").unwrap_or_default();
    let local = std::env::var("LocalAppData").unwrap_or_default();
    [
        PathBuf::from(&pf86).join(r"Microsoft\Edge\Application\msedge.exe"),
        PathBuf::from(&pf).join(r"Microsoft\Edge\Application\msedge.exe"),
        PathBuf::from(&local).join(r"Microsoft\Edge\Application\msedge.exe"),
    ]
    .into_iter()
    .find_map(exe_exists)
}

fn find_chrome() -> Option<PathBuf> {
    let pf86 = std::env::var("ProgramFiles(x86)").unwrap_or_default();
    let pf = std::env::var("ProgramFiles").unwrap_or_default();
    let local = std::env::var("LocalAppData").unwrap_or_default();
    [
        PathBuf::from(&pf).join(r"Google\Chrome\Application\chrome.exe"),
        PathBuf::from(&pf86).join(r"Google\Chrome\Application\chrome.exe"),
        PathBuf::from(&local).join(r"Google\Chrome\Application\chrome.exe"),
    ]
    .into_iter()
    .find_map(exe_exists)
}

fn find_firefox() -> Option<PathBuf> {
    let pf86 = std::env::var("ProgramFiles(x86)").unwrap_or_default();
    let pf = std::env::var("ProgramFiles").unwrap_or_default();
    [
        PathBuf::from(&pf).join(r"Mozilla Firefox\firefox.exe"),
        PathBuf::from(&pf86).join(r"Mozilla Firefox\firefox.exe"),
    ]
    .into_iter()
    .find_map(exe_exists)
}

const BROWSER_EXES: &[&str] = &[
    "msedge.exe",
    "chrome.exe",
    "firefox.exe",
    "brave.exe",
    "vivaldi.exe",
    "opera.exe",
    "arc.exe",
];

fn launch_target(target: &LaunchTarget, rect: Option<&RectPx>, claimed: &mut HashSet<isize>) -> Result<LaunchOutcome, String> {
    match target {
        LaunchTarget::App {
            path,
            args,
            working_dir,
            skip_window_placement,
            ..
        } => {
            let path = path.trim();
            if path.is_empty() {
                return Err("アプリのパスが空です".to_string());
            }
            if is_application_frame_host_path(path) {
                return Err(
                    "ApplicationFrameHost.exe は直接起動できません。「実行中のアプリから追加」から対象アプリを再登録してください。"
                        .to_string(),
                );
            }
            let self_pid = std::process::id();
            let before = if *skip_window_placement {
                HashSet::new()
            } else {
                snapshot_visible_windows(self_pid)
            };
            let params = format_launch_app_args(path, args)?;
            if let Some(aumid) = extract_apps_folder_aumid(path) {
                let pid = activate_packaged_app(aumid, &params)?;
                if *skip_window_placement {
                    return Ok(LaunchOutcome::Placed(format!("起動(配置なし): {path}")));
                }
                let Some(rect) = rect else {
                    return Ok(LaunchOutcome::LaunchedWithoutPlacement {
                        summary: format!("起動: {path}"),
                        reason: "ゾーンが未設定のため配置を省略しました".to_string(),
                    });
                };
                let Some(hwnd) = (if aumid.contains('!') {
                    wait_for_packaged_window(&before, claimed, self_pid, pid, aumid, Duration::from_secs(12))
                } else {
                    wait_for_new_window(&before, claimed, self_pid, pid, None, Duration::from_secs(12))
                }) else {
                    return Ok(LaunchOutcome::LaunchedWithoutPlacement {
                        summary: format!("起動: {path}"),
                        reason: format!("起動したウィンドウを検出できませんでした: {path}"),
                    });
                };
                claimed.insert(hwnd.0 as isize);
                if let Err(place_err) = place_window(hwnd, rect) {
                    return Ok(LaunchOutcome::LaunchedWithoutPlacement {
                        summary: format!("起動: {path}"),
                        reason: place_err,
                    });
                }
                return Ok(LaunchOutcome::Placed(format!("起動: {path}")));
            }
            let pid = shell_execute(path, &params, working_dir.trim())?;
            if *skip_window_placement {
                return Ok(LaunchOutcome::Placed(format!("起動(配置なし): {path}")));
            }
            let Some(rect) = rect else {
                return Ok(LaunchOutcome::LaunchedWithoutPlacement {
                    summary: format!("起動: {path}"),
                    reason: "ゾーンが未設定のため配置を省略しました".to_string(),
                });
            };
            let Some(hwnd) = wait_for_new_window(&before, claimed, self_pid, pid, None, Duration::from_secs(12)) else {
                return Ok(LaunchOutcome::LaunchedWithoutPlacement {
                    summary: format!("起動: {path}"),
                    reason: format!("起動したウィンドウを検出できませんでした: {path}"),
                });
            };
            claimed.insert(hwnd.0 as isize);
            if let Err(place_err) = place_window(hwnd, rect) {
                return Ok(LaunchOutcome::LaunchedWithoutPlacement {
                    summary: format!("起動: {path}"),
                    reason: place_err,
                });
            }
            Ok(LaunchOutcome::Placed(format!("起動: {path}")))
        }
        LaunchTarget::Url {
            url,
            browser,
            app_window,
            ..
        } => {
            let rect = rect.ok_or_else(|| "ゾーンが未設定です".to_string())?;
            launch_url(url.trim(), browser.trim(), *app_window, rect, claimed)
        }
    }
}

fn launch_url(
    url: &str,
    browser: &str,
    app_window: bool,
    rect: &RectPx,
    claimed: &mut HashSet<isize>,
) -> Result<LaunchOutcome, String> {
    if url.is_empty() {
        return Err("URL が空です".to_string());
    }
    let validated_url = validate_launch_url(url)?;
    let b = browser.to_ascii_lowercase();
    let self_pid = std::process::id();
    let before = snapshot_visible_windows(self_pid);

    if b.is_empty() || b == "default" {
        let _ = shell_execute(&validated_url, "", "")?;
        let filter: Vec<String> = BROWSER_EXES.iter().map(|s| s.to_string()).collect();
        let Some(hwnd) = wait_for_new_window(&before, claimed, self_pid, None, Some(&filter), Duration::from_secs(12)) else {
            return Ok(LaunchOutcome::LaunchedWithoutPlacement {
                summary: format!("起動(既定ブラウザ): {validated_url}"),
                reason: "既定ブラウザの新しいウィンドウを検出できませんでした".to_string(),
            });
        };
        claimed.insert(hwnd.0 as isize);
        if let Err(place_err) = place_window(hwnd, rect) {
            return Ok(LaunchOutcome::LaunchedWithoutPlacement {
                summary: format!("起動(既定ブラウザ): {validated_url}"),
                reason: place_err,
            });
        }
        return Ok(LaunchOutcome::Placed(format!("起動(既定ブラウザ): {validated_url}")));
    }

    let (exe, args, filter): (PathBuf, Vec<String>, Vec<String>) = match b.as_str() {
        "edge" | "chrome" => {
            let exe = if b == "edge" {
                find_edge().ok_or_else(|| "Microsoft Edge が見つかりません".to_string())?
            } else {
                find_chrome().ok_or_else(|| "Google Chrome が見つかりません".to_string())?
            };
            let mut args = Vec::new();
            if app_window {
                args.push(format!("--app={validated_url}"));
            } else {
                args.push("--new-window".to_string());
                args.push(validated_url.clone());
            }
            args.push(format!("--window-position={},{}", rect.x, rect.y));
            args.push(format!("--window-size={},{}", rect.w, rect.h));
            let name = exe.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
            (exe, args, vec![name])
        }
        "firefox" => {
            let exe = find_firefox().ok_or_else(|| "Mozilla Firefox が見つかりません".to_string())?;
            let name = exe.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
            (exe, vec!["-new-window".to_string(), validated_url.clone()], vec![name])
        }
        other => return Err(format!("未対応のブラウザ指定です: {other}")),
    };

    let params = args.iter().map(|a| quote_windows_arg(a)).collect::<Vec<_>>().join(" ");
    let exe_str = exe.to_string_lossy().into_owned();
    let pid = shell_execute(&exe_str, &params, "")?;
    let Some(hwnd) = wait_for_new_window(&before, claimed, self_pid, pid, Some(&filter), Duration::from_secs(12)) else {
        return Ok(LaunchOutcome::LaunchedWithoutPlacement {
            summary: format!("起動: {validated_url}"),
            reason: format!("ブラウザの新しいウィンドウを検出できませんでした: {validated_url}"),
        });
    };
    claimed.insert(hwnd.0 as isize);
    if let Err(place_err) = place_window(hwnd, rect) {
        return Ok(LaunchOutcome::LaunchedWithoutPlacement {
            summary: format!("起動: {validated_url}"),
            reason: place_err,
        });
    }
    Ok(LaunchOutcome::Placed(format!("起動: {validated_url}")))
}

fn launch_workspace_internal(app: &AppHandle, ws: Workspace) {
    let zones = paths::read_settings_snapshot(app).zones;
    let monitors = collect_monitors(app);

    let mut ok_count = 0usize;
    let mut warnings: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut claimed: HashSet<isize> = HashSet::new();

    // 並列起動だと同じ新規ウィンドウ (既存プロセスに合流するブラウザなど) を奪い合うため順次起動する
    for item in &ws.items {
        let result = (|| -> Result<LaunchOutcome, String> {
            let rect = if target_skips_window_placement(&item.target) {
                None
            } else {
                let zone = zones
                    .iter()
                    .find(|z| z.id == item.zone_id)
                    .ok_or_else(|| "ゾーンが未設定です".to_string())?;
                Some(resolve_zone_rect(zone, &monitors)?)
            };
            launch_target(&item.target, rect.as_ref(), &mut claimed)
        })();
        match result {
            Ok(LaunchOutcome::Placed(_)) => ok_count += 1,
            Ok(LaunchOutcome::LaunchedWithoutPlacement { reason, .. }) => {
                ok_count += 1;
                warnings.push(reason);
            }
            Err(e) => errors.push(e),
        }
    }

    let (ok, partial, message) = if errors.is_empty() && warnings.is_empty() {
        (true, false, format!("「{}」を起動しました（{}件）", ws.name, ok_count))
    } else if errors.is_empty() {
        (
            true,
            true,
            format!(
                "「{}」を起動しました（{}件、ウィンドウ未配置: {}）",
                ws.name,
                ok_count,
                warnings.join(" / ")
            ),
        )
    } else if warnings.is_empty() {
        (false, false, format!("「{}」: {}件起動 / 起動失敗: {}", ws.name, ok_count, errors.join(" / ")))
    } else {
        (
            false,
            true,
            format!(
                "「{}」: {}件起動 / ウィンドウ未配置: {} / 起動失敗: {}",
                ws.name,
                ok_count,
                warnings.join(" / "),
                errors.join(" / ")
            ),
        )
    };
    let _ = app.emit(
        "zone-launch-result",
        LaunchResult {
            ok,
            partial,
            message,
            warnings,
            workspace_name: ws.name,
        },
    );
}

#[tauri::command]
pub fn get_zone_state(app: AppHandle) -> ZoneStateView {
    let settings = paths::read_settings_snapshot(&app);
    ZoneStateView {
        zones: settings.zones,
        workspaces: settings.workspaces,
        monitors: collect_monitors(&app),
        hotkey_statuses: current_hotkey_statuses(&app),
    }
}

#[tauri::command]
pub async fn list_zone_running_windows(app: AppHandle) -> Result<Vec<RunningWindowInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let monitors = collect_monitors(&app);
        let self_pid = std::process::id();
        let mut out = Vec::new();
        for hwnd in top_level_windows() {
            let Some(host_pid) = is_real_candidate(hwnd, self_pid) else {
                continue;
            };
            let title = window_title(hwnd);
            let resolved = resolve_window_app(hwnd, host_pid);
            if title.trim().is_empty() && resolved.exe_name.is_empty() {
                continue;
            }
            let Some(win_rect) = visible_window_rect(hwnd) else {
                continue;
            };
            let Some(monitor) = find_monitor_for_rect(&win_rect, &monitors) else {
                continue;
            };
            let mw = monitor.width.max(1) as f64;
            let mh = monitor.height.max(1) as f64;
            let norm_rect = normalize_rect(NormRect {
                x: ((win_rect.left - monitor.x) as f64 / mw * 10000.0).round() / 10000.0,
                y: ((win_rect.top - monitor.y) as f64 / mh * 10000.0).round() / 10000.0,
                w: ((win_rect.right - win_rect.left) as f64 / mw * 10000.0).round() / 10000.0,
                h: ((win_rect.bottom - win_rect.top) as f64 / mh * 10000.0).round() / 10000.0,
            });
            out.push(RunningWindowInfo {
                hwnd: hwnd.0 as isize,
                pid: resolved.pid,
                title: title.trim().to_string(),
                exe_name: resolved.exe_name,
                exe_path: resolved.exe_path,
                monitor: monitor.name.clone(),
                monitor_index: monitor.index,
                rect: norm_rect,
                width_px: win_rect.right - win_rect.left,
                height_px: win_rect.bottom - win_rect.top,
                is_uwp_host: resolved.is_uwp_host,
                is_packaged_app: resolved.is_packaged_app,
            });
        }
        out.sort_by(|a, b| {
            a.exe_name
                .to_lowercase()
                .cmp(&b.exe_name.to_lowercase())
                .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
        });
        out
    })
    .await
    .map_err(|e| format!("実行中ウィンドウ一覧の取得に失敗しました: {e}"))
}

#[tauri::command]
pub async fn list_zone_installed_apps() -> Result<Vec<InstalledAppInfo>, String> {
    tauri::async_runtime::spawn_blocking(list_installed_apps_internal)
        .await
        .map_err(|e| format!("インストール済みアプリ一覧の取得に失敗しました: {e}"))?
}

#[tauri::command]
pub fn get_zone_hotkey_statuses(app: AppHandle) -> Vec<HotkeyStatus> {
    current_hotkey_statuses(&app)
}

#[tauri::command]
pub fn save_zone(app: AppHandle, mut zone: Zone) -> Result<(), String> {
    zone.id = zone.id.trim().to_string();
    if zone.id.is_empty() {
        return Err("ゾーンIDが空です".to_string());
    }
    zone.rect = normalize_rect(zone.rect);
    paths::with_settings_mut(&app, |settings| {
        if let Some(existing) = settings.zones.iter_mut().find(|z| z.id == zone.id) {
            *existing = zone;
        } else {
            settings.zones.push(zone);
        }
        Ok(())
    })?;
    let _ = app.emit("zone-state-changed", ());
    Ok(())
}

#[tauri::command]
pub fn delete_zone(app: AppHandle, id: String) -> Result<(), String> {
    let trimmed = id.trim().to_string();
    if trimmed.is_empty() {
        return Err("ゾーンIDが空です".to_string());
    }
    paths::with_settings_mut(&app, |settings| {
        settings.zones.retain(|z| z.id != trimmed);
        for ws in &mut settings.workspaces {
            ws.items.retain(|item| target_skips_window_placement(&item.target) || item.zone_id != trimmed);
        }
        Ok(())
    })?;
    let _ = app.emit("zone-state-changed", ());
    Ok(())
}

#[tauri::command]
pub fn refresh_zone_hotkeys(app: AppHandle) -> Vec<HotkeyStatus> {
    refresh_hotkeys_internal(&app)
}

#[tauri::command]
pub fn save_zone_workspace(app: AppHandle, mut workspace: Workspace) -> Result<Vec<HotkeyStatus>, String> {
    workspace.id = workspace.id.trim().to_string();
    if workspace.id.is_empty() {
        return Err("ワークスペースIDが空です".to_string());
    }
    workspace.hotkey = workspace.hotkey.map(|h| h.trim().to_string()).filter(|h| !h.is_empty());
    paths::with_settings_mut(&app, |settings| {
        if let Some(existing) = settings.workspaces.iter_mut().find(|w| w.id == workspace.id) {
            *existing = workspace;
        } else {
            settings.workspaces.push(workspace);
        }
        Ok(())
    })?;
    let statuses = refresh_hotkeys_internal(&app);
    let _ = app.emit("zone-state-changed", ());
    Ok(statuses)
}

#[tauri::command]
pub fn delete_zone_workspace(app: AppHandle, id: String) -> Result<Vec<HotkeyStatus>, String> {
    let trimmed = id.trim().to_string();
    paths::with_settings_mut(&app, |settings| {
        settings.workspaces.retain(|w| w.id != trimmed);
        Ok(())
    })?;
    let statuses = refresh_hotkeys_internal(&app);
    let _ = app.emit("zone-state-changed", ());
    Ok(statuses)
}

// オーバーレイ生成は必ず async fn にする (同期コマンドだとメインスレッドがデッドロックする)
#[tauri::command]
pub async fn open_zone_overlay(app: AppHandle) -> Result<(), String> {
    let closed = close_overlays_internal(&app);
    if closed > 0 {
        tokio::time::sleep(Duration::from_millis(80)).await;
    }
    let monitors = collect_monitors(&app);
    if monitors.is_empty() {
        return Err("モニタが取得できませんでした".to_string());
    }
    let generation = OVERLAY_GENERATION.fetch_add(1, Ordering::Relaxed);
    let mut created_windows = Vec::with_capacity(monitors.len());

    let create_result: Result<(), String> = (|| {
        for m in &monitors {
            let label = format!("{OVERLAY_LABEL_PREFIX}{generation}-{}", m.index);
            let encoded_name: String = url::form_urlencoded::byte_serialize(m.name.as_bytes()).collect();
            let url = WebviewUrl::App(format!("zone-overlay.html?monitor={encoded_name}&index={}", m.index).into());
            let window = WebviewWindowBuilder::new(&app, &label, url)
                .title("Zone Overlay")
                .decorations(false)
                .transparent(true)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .shadow(false)
                .build()
                .map_err(|e| format!("オーバーレイウィンドウの作成に失敗しました: {e}"))?;
            created_windows.push(window.clone());
            let target_pos = PhysicalPosition::new(m.x, m.y);
            let target_size = PhysicalSize::new(m.width, m.height);
            window.set_position(target_pos).map_err(|e| e.to_string())?;
            window.set_size(target_size).map_err(|e| e.to_string())?;
            // 混在 DPI 環境では移動時にサイズが変わる場合があるため再確認して再設定する
            if let Ok(actual) = window.outer_size()
                && (actual.width != m.width || actual.height != m.height)
            {
                let _ = window.set_size(target_size);
            }
            if m.primary {
                let _ = window.set_focus();
            }
        }
        Ok(())
    })();

    if let Err(err) = create_result {
        // 途中失敗時は生成済みのオーバーレイをすべて閉じる
        for window in created_windows {
            let _ = window.close();
        }
        close_overlays_internal(&app);
        return Err(err);
    }
    Ok(())
}

#[tauri::command]
pub async fn close_zone_overlay(app: AppHandle) -> Result<(), String> {
    close_overlays_internal(&app);
    Ok(())
}

#[tauri::command]
pub fn launch_zone_workspace(app: AppHandle, workspace_id: String) -> Result<(), String> {
    let ws = paths::read_settings_snapshot(&app)
        .workspaces
        .into_iter()
        .find(|w| w.id == workspace_id)
        .ok_or_else(|| "ワークスペースが見つかりません".to_string())?;
    let app_for_thread = app.clone();
    thread::spawn(move || launch_workspace_internal(&app_for_thread, ws));
    Ok(())
}

#[tauri::command]
pub fn launch_zone_item(app: AppHandle, workspace_id: String, item_id: String) -> Result<(), String> {
    let settings = paths::read_settings_snapshot(&app);
    let ws = settings
        .workspaces
        .iter()
        .find(|w| w.id == workspace_id)
        .ok_or_else(|| "ワークスペースが見つかりません".to_string())?;
    let item = ws
        .items
        .iter()
        .find(|i| i.id == item_id)
        .cloned()
        .ok_or_else(|| "アイテムが見つかりません".to_string())?;
    let zone = settings.zones.iter().find(|z| z.id == item.zone_id).cloned();

    let app_for_thread = app.clone();
    thread::spawn(move || {
        let result = (|| -> Result<LaunchOutcome, String> {
            let rect = if target_skips_window_placement(&item.target) {
                None
            } else {
                let zone = zone.ok_or_else(|| "ゾーンが未設定です".to_string())?;
                let monitors = collect_monitors(&app_for_thread);
                Some(resolve_zone_rect(&zone, &monitors)?)
            };
            let mut claimed = HashSet::new();
            launch_target(&item.target, rect.as_ref(), &mut claimed)
        })();
        let (ok, partial, message, warnings) = match result {
            Ok(LaunchOutcome::Placed(msg)) => (true, false, format!("テスト起動成功: {msg}"), Vec::new()),
            Ok(LaunchOutcome::LaunchedWithoutPlacement { summary, reason }) => (
                true,
                true,
                format!("テスト起動成功（ウィンドウ未配置）: {summary} — {reason}"),
                vec![reason],
            ),
            Err(e) => (false, false, format!("テスト起動失敗: {e}"), Vec::new()),
        };
        let _ = app_for_thread.emit(
            "zone-launch-result",
            LaunchResult {
                ok,
                partial,
                message,
                warnings,
                workspace_name: "テスト".to_string(),
            },
        );
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_apps_folder_aumid() {
        assert_eq!(
            extract_apps_folder_aumid(r"shell:AppsFolder\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"),
            Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App")
        );
        assert_eq!(
            extract_apps_folder_aumid("  SHELL:APPSFOLDER/Microsoft.WindowsTerminal_8wekyb3d8bbwe!App  "),
            Some("Microsoft.WindowsTerminal_8wekyb3d8bbwe!App")
        );
        assert_eq!(extract_apps_folder_aumid(r"shell:AppsFolder\"), None);
        assert_eq!(extract_apps_folder_aumid(r"shell:AppsFolder"), None);
        assert_eq!(extract_apps_folder_aumid(r"C:\Windows\notepad.exe"), None);
    }

    #[test]
    fn extracts_aumid_package_family() {
        assert_eq!(
            aumid_package_family("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"),
            Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe")
        );
        assert_eq!(aumid_package_family("NoBangAumid"), None);
        assert_eq!(aumid_package_family("!App"), None);
    }

    #[test]
    fn checks_path_under_dir_respecting_boundaries() {
        assert!(is_path_under_dir(
            r"C:\Program Files\WindowsApps\Microsoft.WindowsTerminal_1.0\WindowsTerminal.exe",
            r"c:/program files/windowsapps/microsoft.windowsterminal_1.0\"
        ));
        assert!(!is_path_under_dir(
            r"C:\Program Files\WindowsApps2\foo.exe",
            r"C:\Program Files\WindowsApps"
        ));
        assert!(!is_path_under_dir(
            r"C:\AviUtl2\aviutl2.exe",
            r"C:\Program Files\WindowsApps\Microsoft.WindowsTerminal_1.0"
        ));
    }

    #[test]
    fn detects_application_frame_host_path() {
        assert!(is_application_frame_host_path(
            r"C:\Windows\System32\ApplicationFrameHost.exe"
        ));
        assert!(is_application_frame_host_path(
            r#" "c:\windows\system32\applicationframehost.exe" "#
        ));
        assert!(!is_application_frame_host_path(
            r"shell:AppsFolder\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"
        ));
        assert!(!is_application_frame_host_path(r"C:\AviUtl2\aviutl2.exe"));
    }

    #[test]
    fn splits_windows_args() {
        assert_eq!(
            split_windows_args(r#"--profile-directory="Profile 8" --app-id=abc"#),
            vec!["--profile-directory=Profile 8", "--app-id=abc"]
        );
        assert_eq!(
            split_windows_args(r#""/K" C:\Scripts\activate.bat "foo \"bar\"""#),
            vec!["/K", r"C:\Scripts\activate.bat", r#"foo "bar""#]
        );
        assert!(split_windows_args("   ").is_empty());
    }

    #[test]
    fn preserves_empty_arguments_when_formatting_launch_args() {
        assert_eq!(
            format_launch_app_args(r"C:\tool.exe", &["-a".to_string(), "".to_string(), "-b".to_string()]).unwrap(),
            r#"-a "" -b"#
        );
        assert_eq!(
            format_launch_app_args(r"C:\tool.exe", &["--opt".to_string(), "value with spaces".to_string()]).unwrap(),
            r#"--opt "value with spaces""#
        );
        assert!(format_launch_app_args(r"C:\tool.bat", &["%OS%".to_string()]).is_err());
        assert!(format_launch_app_args(r"C:\tool.bat", &["ok\nwhoami".to_string()]).is_err());
    }

    #[test]
    fn deserializes_skip_window_placement_with_default_false() {
        let legacy: LaunchTarget = serde_json::from_str(r#"{"type":"app","path":"C:\\tool.exe"}"#).unwrap();
        assert!(!target_skips_window_placement(&legacy));
        let skipped: LaunchTarget =
            serde_json::from_str(r#"{"type":"app","path":"C:\\tool.bat","skipWindowPlacement":true}"#).unwrap();
        assert!(target_skips_window_placement(&skipped));
    }

    #[test]
    fn extracts_executable_from_appx_manifest() {
        let xml = r#"
        <Package>
          <Applications>
            <Application Id="Secondary" Executable="Helper.exe" />
            <Application Id="App" Executable="SubDir\CalculatorApp.exe" EntryPoint="Calculator.App" />
          </Applications>
        </Package>
        "#;
        assert_eq!(
            extract_manifest_executable(xml, Some("App")),
            Some("CalculatorApp.exe".to_string())
        );
        assert_eq!(
            extract_manifest_executable(xml, Some("Secondary")),
            Some("Helper.exe".to_string())
        );
        assert_eq!(
            extract_manifest_executable(xml, Some("Unknown")),
            Some("Helper.exe".to_string())
        );
    }
}
