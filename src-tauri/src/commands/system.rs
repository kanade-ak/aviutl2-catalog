use std::{
    collections::hash_map::RandomState,
    ffi::c_void,
    fs,
    hash::{BuildHasher, Hasher},
    io::{Cursor, ErrorKind, Read, Write},
    iter::once,
    mem::size_of,
    os::windows::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}},
    path::{Component, Path, PathBuf},
    process::Child,
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use windows::{
    Win32::{
        Foundation::{
            CloseHandle, ERROR_SUCCESS, FreeLibrary, HANDLE, HMODULE, HWND, LPARAM, RPC_E_CHANGED_MODE, WAIT_FAILED, WAIT_OBJECT_0, WAIT_TIMEOUT, WPARAM,
        },
        System::{
            Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize},
            LibraryLoader::{EnumResourceNamesW, FindResourceW, LOAD_LIBRARY_AS_DATAFILE, LoadLibraryExW, LoadResource, LockResource, SizeofResource},
            Registry::{HKEY, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegOpenKeyExW, RegQueryValueExW},
            Threading::{GetExitCodeProcess, TerminateProcess, WaitForSingleObject},
        },
        UI::{
            Shell::{SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW},
            WindowsAndMessaging::{
                FindWindowExW, GW_HWNDNEXT, GetClassNameW, GetDlgItem, GetTopWindow, GetWindow, GetWindowThreadProcessId, PostMessageW, SW_HIDE, SW_SHOWNORMAL, SendMessageW, WM_CLOSE,
                WM_GETTEXT, WM_GETTEXTLENGTH,
            },
        },
    },
    core::{BOOL, PCWSTR, w},
};
use zip::read::ZipArchive;

const INTERNAL_DIRECT_OP_FLAG: &str = "--internal-aviutl2-direct-op";
const INSTALLER_EXIT_TIMEOUT: Duration = Duration::from_secs(600);
const AUO_SETUP_WINDOW_TIMEOUT: Duration = Duration::from_secs(30);
const AUO_SETUP_TOTAL_TIMEOUT: Duration = Duration::from_secs(300);
const AUO_SETUP_CLOSE_GRACE_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_EMBEDDED_ZIP_ENTRIES: usize = 1_000;
const MAX_EMBEDDED_ZIP_BYTES: u64 = 256 * 1024 * 1024;
const MAX_DIRECT_OP_JOB_BYTES: u64 = 1024 * 1024;
const FILE_SHARE_READ_ONLY: u32 = 0x0000_0001;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
static DIRECT_OP_SEQ: AtomicU64 = AtomicU64::new(1);

const KNOWN_AVIUTL2_CORE_FILES: &[&str] = &[
    "aviutl2.exe",
    "aviutl2.txt",
    "credits.txt",
    "Default.aul2",
    "default.word",
    "effect.conf",
    "lua.dll",
    "lua.txt",
    "luaJIT.dll",
    "preset.params",
    "script.anm2",
    "script.cam2",
    "script.obj2",
    "script.scn2",
    "script.tra2",
    "style.conf",
    "system.conf",
];

struct OwnedProcessHandle(HANDLE);

impl Drop for OwnedProcessHandle {
    fn drop(&mut self) {
        if !self.0.0.is_null() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

struct OwnedLibraryHandle(HMODULE);

impl Drop for OwnedLibraryHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = FreeLibrary(self.0);
            }
        }
    }
}

struct OwnedRegKey(HKEY);

impl Drop for OwnedRegKey {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }
}

struct ChildProcessGuard(Option<Child>);

impl ChildProcessGuard {
    fn new(child: Child) -> Self {
        Self(Some(child))
    }

    fn as_mut(&mut self) -> Option<&mut Child> {
        self.0.as_mut()
    }

    fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for ChildProcessGuard {
    fn drop(&mut self) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn os_str_to_wide(value: &std::ffi::OsStr) -> Vec<u16> {
    value.encode_wide().chain(once(0)).collect()
}

fn str_to_wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(once(0)).collect()
}

fn wait_for_process_exit(handle: OwnedProcessHandle, timeout: Duration) -> Result<u32, String> {
    let timeout_ms = u32::try_from(timeout.as_millis()).unwrap_or(u32::MAX - 1);
    let wait_result = unsafe { WaitForSingleObject(handle.0, timeout_ms) };
    if wait_result == WAIT_TIMEOUT {
        unsafe {
            let _ = TerminateProcess(handle.0, 1);
        }
        return Err(format!("Installer process timed out after {} seconds and was terminated", timeout.as_secs()));
    }
    if wait_result == WAIT_FAILED {
        return Err(format!("WaitForSingleObject failed: {}", std::io::Error::last_os_error()));
    }
    if wait_result != WAIT_OBJECT_0 {
        return Err(format!("Unexpected WaitForSingleObject result: {:?}", wait_result));
    }

    let mut exit_code = 0u32;
    unsafe {
        GetExitCodeProcess(handle.0, &mut exit_code).map_err(|e| format!("GetExitCodeProcess failed: {e}"))?;
    }
    Ok(exit_code)
}

// ShellExecuteExW の lpParameters 用に空白を含む引数を引用する
pub(crate) fn quote_windows_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.chars().any(|c| c.is_whitespace() || c == '"') {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            out.push_str(&"\\".repeat(backslashes * 2 + 1));
            out.push('"');
            backslashes = 0;
        } else {
            if backslashes > 0 {
                out.push_str(&"\\".repeat(backslashes));
                backslashes = 0;
            }
            out.push(ch);
        }
    }
    if backslashes > 0 {
        out.push_str(&"\\".repeat(backslashes * 2));
    }
    out.push('"');
    out
}

fn has_unbalanced_double_quotes(input: &str) -> bool {
    let mut in_quotes = false;
    let mut backslashes = 0usize;
    for ch in input.chars() {
        if ch == '\\' {
            backslashes += 1;
            continue;
        }
        if ch == '"' {
            if backslashes % 2 == 0 {
                in_quotes = !in_quotes;
            }
            backslashes = 0;
            continue;
        }
        backslashes = 0;
    }
    in_quotes
}

fn is_legacy_switch_token(token: &str) -> bool {
    let rest = if let Some(stripped) = token.strip_prefix('/') {
        stripped
    } else if let Some(stripped) = token.strip_prefix("--") {
        stripped
    } else if let Some(stripped) = token.strip_prefix('-') {
        stripped
    } else {
        return false;
    };
    let mut chars = rest.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    first.is_ascii_alphanumeric() && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

/// V1 カタログの 1 要素に複数スイッチを並べた文字列 (例: `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART`) を空白入りパスと区別する
fn is_legacy_switch_list_arg(arg: &str) -> bool {
    let mut count = 0usize;
    for token in arg.split_whitespace() {
        if !is_legacy_switch_token(token) {
            return false;
        }
        count += 1;
    }
    count >= 2
}

fn join_installer_run_args(args: &[String]) -> Result<String, String> {
    if args.iter().any(|arg| arg.contains('\0')) {
        return Err("Installer arguments must not contain NUL characters".to_string());
    }
    let mut parts = Vec::with_capacity(args.len());
    for arg in args {
        if arg.is_empty() {
            // 空引数は位置ずれを防ぐため "" として保持する
            parts.push("\"\"".to_string());
            continue;
        }
        if has_unbalanced_double_quotes(arg) {
            return Err("Installer arguments contain an unclosed double quote".to_string());
        }
        if arg.contains('"') {
            // 既存の引用符付き断片 (例: "{appDir}", /DIR="{pluginsDir}") は二重クォートしない
            parts.push(arg.clone());
        } else if is_legacy_switch_list_arg(arg) {
            // 既存の複数スイッチ断片 (例: /VERYSILENT /SUPPRESSMSGBOXES /NORESTART) は 1 引数へ丸めない
            parts.push(arg.split_whitespace().collect::<Vec<_>>().join(" "));
        } else if arg.chars().any(char::is_whitespace) {
            // 空白を含む argv 要素 (登録 UI や {appDir} 展開後のパス) は Windows 規則でクォートする
            parts.push(quote_windows_arg(arg));
        } else {
            parts.push(arg.clone());
        }
    }
    let joined = parts.join(" ");
    if has_unbalanced_double_quotes(&joined) {
        return Err("Installer arguments contain an unclosed double quote".to_string());
    }
    Ok(joined)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Aviutl2SetupInstallArgs {
    target_dir: PathBuf,
    install_lang: bool,
}

fn split_windows_like_tokens(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    for ch in input.chars() {
        match ch {
            '"' => in_quotes = !in_quotes,
            c if c.is_whitespace() && !in_quotes => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(ch),
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn is_aviutl2_setup_exe_name(exe_path: &Path) -> bool {
    exe_path
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .is_some_and(|file_name| file_name.contains("aviutl2") && file_name.ends_with(".exe"))
}

fn parse_aviutl2_setup_uninstall_target(exe_path: &Path, args: &[String]) -> Option<PathBuf> {
    if !is_aviutl2_setup_exe_name(exe_path) {
        return None;
    }
    let joined = join_installer_run_args(args).ok()?;
    let tokens = split_windows_like_tokens(&joined);
    if !tokens.iter().any(|tok| tok.eq_ignore_ascii_case("-uninstall") || tok.eq_ignore_ascii_case("-u")) {
        return None;
    }
    let parent = exe_path.parent()?.to_path_buf();
    parent.is_absolute().then_some(parent)
}

fn parse_aviutl2_setup_install_args(exe_path: &Path, args: &[String]) -> Option<Aviutl2SetupInstallArgs> {
    if !is_aviutl2_setup_exe_name(exe_path) {
        return None;
    }
    let joined = join_installer_run_args(args).ok()?;
    let tokens = split_windows_like_tokens(&joined);
    if tokens.iter().any(|tok| tok.eq_ignore_ascii_case("-uninstall") || tok.eq_ignore_ascii_case("-u")) {
        return None;
    }
    let mut target_dir: Option<PathBuf> = None;
    let mut install_lang = false;
    let mut idx = 0usize;
    while idx < tokens.len() {
        let tok = &tokens[idx];
        if tok.eq_ignore_ascii_case("-l") {
            install_lang = true;
            idx += 1;
            continue;
        }
        if tok.eq_ignore_ascii_case("-i") {
            if let Some(next) = tokens.get(idx + 1) {
                let cleaned = next.trim();
                if !cleaned.is_empty() {
                    let path = PathBuf::from(cleaned);
                    if path.is_absolute() {
                        target_dir = Some(path);
                    }
                }
            }
            idx += 2;
            continue;
        }
        idx += 1;
    }
    Some(Aviutl2SetupInstallArgs { target_dir: target_dir?, install_lang })
}

fn normalize_windows_dir_key(path: &Path) -> String {
    path.to_string_lossy()
        .trim()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn should_extract_aviutl2_directly(active_profile_id: &str, target_dir: &Path, registry_install_path: Option<&Path>) -> bool {
    // 追加環境 (default 以外) は常に内蔵 ZIP を直接展開する
    // setup.exe は HKLM\...\Uninstall\AviUtl2\InstallPath があると -I を無視して上書きし
    // 追加環境でもシステム既定のレジストリ/関連付け/ショートカットを上書きしてしまうため
    let profile = active_profile_id.trim();
    if !profile.is_empty() && !profile.eq_ignore_ascii_case("default") {
        return true;
    }
    // default 環境でも既存 InstallPath が別フォルダなら setup.exe が -I を無視して上書きするため直接展開する
    if let Some(reg_path) = registry_install_path {
        let reg_key = normalize_windows_dir_key(reg_path);
        let target_key = normalize_windows_dir_key(target_dir);
        if !reg_key.is_empty() && reg_key != target_key {
            return true;
        }
    }
    false
}

fn expand_windows_env_vars_with<F>(input: &str, mut lookup: F) -> String
where
    F: FnMut(&str) -> Option<String>,
{
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('%') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let var_name = &after[..end];
        if var_name.is_empty() {
            out.push('%');
        } else if let Some(val) = lookup(var_name) {
            out.push_str(&val);
        } else {
            out.push('%');
            out.push_str(var_name);
            out.push('%');
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

fn expand_windows_env_vars(input: &str) -> String {
    expand_windows_env_vars_with(input, |name| std::env::var(name).ok())
}

fn read_aviutl2_registry_install_path() -> Option<PathBuf> {
    let mut raw_key = HKEY::default();
    let open_status = unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            w!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\AviUtl2"),
            Some(0),
            KEY_READ | KEY_WOW64_64KEY,
            &mut raw_key,
        )
    };
    if open_status != ERROR_SUCCESS {
        return None;
    }
    let key = OwnedRegKey(raw_key);
    let mut value_type = REG_VALUE_TYPE(0);
    let mut byte_len = 0u32;
    let query_size = unsafe { RegQueryValueExW(key.0, w!("InstallPath"), None, Some(&mut value_type), None, Some(&mut byte_len)) };
    if query_size != ERROR_SUCCESS || byte_len == 0 || (value_type != REG_SZ && value_type != REG_EXPAND_SZ) {
        return None;
    }
    let mut buf = vec![0u8; byte_len as usize];
    let query_data = unsafe { RegQueryValueExW(key.0, w!("InstallPath"), None, Some(&mut value_type), Some(buf.as_mut_ptr()), Some(&mut byte_len)) };
    if query_data != ERROR_SUCCESS {
        return None;
    }
    let valid_len = (byte_len as usize).min(buf.len());
    let utf16: Vec<u16> = buf[..valid_len]
        .chunks_exact(2)
        .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
        .collect();
    let end = utf16.iter().position(|&c| c == 0).unwrap_or(utf16.len());
    let raw = String::from_utf16_lossy(&utf16[..end]);
    let expanded = if value_type == REG_EXPAND_SZ {
        expand_windows_env_vars(&raw)
    } else {
        raw
    };
    let trimmed = expanded.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    path.is_dir().then_some(path)
}

unsafe extern "system" fn collect_rcdata_proc(hmodule: HMODULE, lptype: PCWSTR, lpname: PCWSTR, lparam: isize) -> BOOL {
    let out = unsafe { &mut *(lparam as *mut Vec<Vec<u8>>) };
    let hrsrc = unsafe { FindResourceW(Some(hmodule), lpname, lptype) };
    if hrsrc.is_invalid() {
        return BOOL(1);
    }
    let size = unsafe { SizeofResource(Some(hmodule), hrsrc) } as usize;
    if size == 0 {
        return BOOL(1);
    }
    if let Ok(hglobal) = unsafe { LoadResource(Some(hmodule), hrsrc) } {
        let ptr = unsafe { LockResource(hglobal) } as *const c_void;
        if !ptr.is_null() {
            let slice = unsafe { std::slice::from_raw_parts(ptr as *const u8, size) };
            out.push(slice.to_vec());
        }
    }
    BOOL(1)
}

fn read_rcdata_resources(exe_path: &Path) -> Result<Vec<Vec<u8>>, String> {
    let file_wide = os_str_to_wide(exe_path.as_os_str());
    let hmodule = unsafe { LoadLibraryExW(PCWSTR(file_wide.as_ptr()), None, LOAD_LIBRARY_AS_DATAFILE) }
        .map_err(|e| format!("Failed to open AviUtl2 setup binary '{}' as datafile: {e}", exe_path.display()))?;
    let owned = OwnedLibraryHandle(hmodule);
    let mut resources: Vec<Vec<u8>> = Vec::new();
    const RT_RCDATA_ID: PCWSTR = PCWSTR(10usize as *const u16);
    unsafe {
        let _ = EnumResourceNamesW(
            Some(owned.0),
            RT_RCDATA_ID,
            Some(collect_rcdata_proc),
            (&mut resources as *mut Vec<Vec<u8>>) as isize,
        );
    }
    Ok(resources)
}

fn zip_matches_predicate(bytes: &[u8], mut predicate: impl FnMut(&Path) -> bool) -> bool {
    if !bytes.starts_with(b"PK\x03\x04") {
        return false;
    }
    let Ok(mut archive) = ZipArchive::new(Cursor::new(bytes)) else {
        return false;
    };
    for idx in 0..archive.len() {
        let Ok(entry) = archive.by_index(idx) else {
            return false;
        };
        if entry.is_dir() {
            continue;
        }
        if let Some(path) = entry.enclosed_name()
            && predicate(&path)
        {
            return true;
        }
    }
    false
}

fn find_aviutl2_core_zip(resources: &[Vec<u8>]) -> Option<&[u8]> {
    resources.iter().map(Vec::as_slice).find(|bytes| {
        zip_matches_predicate(bytes, |path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.eq_ignore_ascii_case("aviutl2.exe"))
        })
    })
}

fn find_aviutl2_lang_zip(resources: &[Vec<u8>]) -> Option<&[u8]> {
    resources.iter().map(Vec::as_slice).find(|bytes| {
        !zip_matches_predicate(bytes, |path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.eq_ignore_ascii_case("aviutl2.exe"))
        }) && zip_matches_predicate(bytes, |path| {
            path.extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("aul2"))
        })
    })
}

#[derive(Debug, Clone)]
struct DirectOpError {
    message: String,
    permission_denied: bool,
}

impl DirectOpError {
    fn other(message: impl Into<String>) -> Self {
        Self { message: message.into(), permission_denied: false }
    }

    fn from_io(context: &str, err: std::io::Error) -> Self {
        let permission_denied = err.kind() == ErrorKind::PermissionDenied || err.raw_os_error() == Some(5);
        Self { message: format!("{context}: {err}"), permission_denied }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DirectInstallManifest {
    target_dir: PathBuf,
    files: Vec<PathBuf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum DirectOpKind {
    Extract {
        exe_path: PathBuf,
        target_dir: PathBuf,
        lang_dir: Option<PathBuf>,
    },
    Uninstall {
        target_dir: PathBuf,
        files: Vec<PathBuf>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DirectOpJob {
    nonce: String,
    op: DirectOpKind,
    result_path: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DirectOpResult {
    nonce: String,
    ok: bool,
    files: Vec<PathBuf>,
    error: Option<String>,
}

fn read_zip_entries_bounded(zip_bytes: &[u8], dest_dir: &Path) -> Result<Vec<(PathBuf, Vec<u8>)>, DirectOpError> {
    let mut archive = ZipArchive::new(Cursor::new(zip_bytes)).map_err(|e| DirectOpError::other(format!("Failed to read embedded ZIP: {e}")))?;
    if archive.len() > MAX_EMBEDDED_ZIP_ENTRIES {
        return Err(DirectOpError::other(format!(
            "Embedded ZIP entry count exceeds limit ({} > {})",
            archive.len(),
            MAX_EMBEDDED_ZIP_ENTRIES
        )));
    }
    let mut staged_files: Vec<(PathBuf, Vec<u8>)> = Vec::new();
    let mut total_bytes: u64 = 0;
    let mut chunk = [0u8; 64 * 1024];
    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .map_err(|e| DirectOpError::other(format!("Failed to read embedded ZIP entry #{idx}: {e}")))?;
        if entry.is_symlink() {
            return Err(DirectOpError::other(format!("Embedded ZIP contains symlink entry: {}", entry.name())));
        }
        let rel_path = entry
            .enclosed_name()
            .ok_or_else(|| DirectOpError::other(format!("Embedded ZIP contains unsafe path: {}", entry.name())))?
            .to_path_buf();
        if entry.is_dir() {
            continue;
        }
        let mut buf = Vec::with_capacity(entry.size().min(32 * 1024 * 1024) as usize);
        loop {
            let read = entry
                .read(&mut chunk)
                .map_err(|e| DirectOpError::other(format!("Failed to decompress '{}': {e}", rel_path.display())))?;
            if read == 0 {
                break;
            }
            total_bytes = total_bytes
                .checked_add(read as u64)
                .ok_or_else(|| DirectOpError::other("Embedded ZIP size overflow"))?;
            if total_bytes > MAX_EMBEDDED_ZIP_BYTES {
                return Err(DirectOpError::other(format!(
                    "Embedded ZIP uncompressed size exceeds limit ({MAX_EMBEDDED_ZIP_BYTES} bytes)"
                )));
            }
            buf.extend_from_slice(&chunk[..read]);
        }
        staged_files.push((dest_dir.join(rel_path), buf));
    }
    if staged_files.is_empty() {
        return Err(DirectOpError::other("Embedded AviUtl2 ZIP archive contained no files"));
    }
    Ok(staged_files)
}

fn write_files_transactional(
    staged_files: &[(PathBuf, Vec<u8>)],
) -> Result<(Vec<PathBuf>, Vec<(PathBuf, Option<Vec<u8>>)>), DirectOpError> {
    let mut applied: Vec<(PathBuf, Option<Vec<u8>>)> = Vec::with_capacity(staged_files.len());
    for (out_path, data) in staged_files {
        let previous = match fs::read(out_path) {
            Ok(bytes) => Some(bytes),
            Err(err) if err.kind() == ErrorKind::NotFound => None,
            Err(err) => {
                rollback_written_files(&applied);
                return Err(DirectOpError::from_io(&format!("Failed to read existing '{}'", out_path.display()), err));
            }
        };
        if let Err(err) = crate::paths::atomic_write_bytes(out_path, data) {
            rollback_written_files(&applied);
            return Err(DirectOpError::from_io(&format!("Failed to write '{}'", out_path.display()), err));
        }
        applied.push((out_path.clone(), previous));
    }
    let written = applied.iter().map(|(path, _)| path.clone()).collect();
    Ok((written, applied))
}

fn rollback_written_files(applied: &[(PathBuf, Option<Vec<u8>>)]) {
    for (path, previous) in applied.iter().rev() {
        match previous {
            Some(bytes) => {
                if let Err(err) = crate::paths::atomic_write_bytes(path, bytes) {
                    tracing::error!("Failed to restore '{}' during rollback: {err}", path.display());
                }
            }
            None => {
                if let Err(err) = fs::remove_file(path)
                    && err.kind() != ErrorKind::NotFound
                {
                    tracing::error!("Failed to remove '{}' during rollback: {err}", path.display());
                }
            }
        }
    }
}

#[cfg(test)]
fn extract_zip_bytes_to_dir(zip_bytes: &[u8], dest_dir: &Path) -> Result<usize, String> {
    let staged = read_zip_entries_bounded(zip_bytes, dest_dir).map_err(|e| e.message)?;
    fs::create_dir_all(dest_dir).map_err(|e| format!("Failed to create target directory '{}': {e}", dest_dir.display()))?;
    let (written, _) = write_files_transactional(&staged).map_err(|e| e.message)?;
    Ok(written.len())
}

fn extract_aviutl2_setup_payload_transactional(
    exe_path: &Path,
    target_dir: &Path,
    lang_dir: Option<&Path>,
) -> Result<(Vec<PathBuf>, Vec<(PathBuf, Option<Vec<u8>>)>), DirectOpError> {
    let resources = read_rcdata_resources(exe_path).map_err(DirectOpError::other)?;
    let core_zip = find_aviutl2_core_zip(&resources)
        .ok_or_else(|| DirectOpError::other(format!("Embedded AviUtl2 core ZIP (aviutl2.exe) was not found in '{}'", exe_path.display())))?;
    let mut staged = read_zip_entries_bounded(core_zip, target_dir)?;
    let core_count = staged.len();
    let mut lang_count = 0usize;
    if let Some(lang_target) = lang_dir
        && let Some(lang_zip) = find_aviutl2_lang_zip(&resources)
    {
        let lang_staged = read_zip_entries_bounded(lang_zip, lang_target)?;
        lang_count = lang_staged.len();
        staged.extend(lang_staged);
    }

    fs::create_dir_all(target_dir).map_err(|e| DirectOpError::from_io(&format!("Failed to create target directory '{}'", target_dir.display()), e))?;
    if lang_count > 0
        && let Some(lang_target) = lang_dir
    {
        fs::create_dir_all(lang_target).map_err(|e| DirectOpError::from_io(&format!("Failed to create language directory '{}'", lang_target.display()), e))?;
    }

    let (written, applied_backups) = write_files_transactional(&staged)?;
    tracing::info!(
        "Extracted {} AviUtl2 core files (+{} language files) from {} directly to {}",
        core_count,
        lang_count,
        exe_path.display(),
        target_dir.display()
    );
    Ok((written, applied_backups))
}

fn is_path_strictly_within_dir(dir: &Path, candidate: &Path) -> bool {
    if !candidate.is_absolute() || path_has_parent_traversal(candidate) {
        return false;
    }
    let dir_key = normalize_windows_dir_key(dir);
    let cand_key = normalize_windows_dir_key(candidate);
    !dir_key.is_empty() && cand_key.starts_with(&format!("{dir_key}\\"))
}

fn is_allowed_aviutl2_lang_dir(target_dir: &Path, lang_dir: &Path) -> bool {
    if !is_safe_direct_op_target_dir(lang_dir) {
        return false;
    }
    let lang_key = normalize_windows_dir_key(lang_dir);
    if lang_key.is_empty() {
        return false;
    }
    let portable_lang = normalize_windows_dir_key(&target_dir.join("data").join("Language"));
    let standard_lang = normalize_windows_dir_key(&crate::paths::default_aviutl2_data_dir(false, target_dir).join("Language"));
    lang_key == portable_lang || lang_key == standard_lang
}

fn is_safe_direct_uninstall_target(target_dir: &Path, candidate: &Path) -> bool {
    if !candidate.is_absolute() || path_has_parent_traversal(candidate) || path_is_reparse_or_symlink(candidate) {
        return false;
    }
    let Some(parent) = candidate.parent() else {
        return false;
    };
    let is_aul2 = candidate
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("aul2"));
    if is_aul2 && is_allowed_aviutl2_lang_dir(target_dir, parent) {
        return true;
    }
    if !is_path_strictly_within_dir(target_dir, candidate) {
        return false;
    }
    // target_dir 配下のユーザーデータフォルダ (data/...) は Language/*.aul2 以外を保護する
    let data_dir = target_dir.join("data");
    !is_path_strictly_within_dir(&data_dir, candidate)
}

fn uninstall_aviutl2_direct_files_transactional(target_dir: &Path, recorded_files: &[PathBuf]) -> Result<(), DirectOpError> {
    let mut targets: Vec<PathBuf> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for path in recorded_files {
        if !is_safe_direct_uninstall_target(target_dir, path) {
            continue;
        }
        let key = normalize_windows_dir_key(path);
        if seen.insert(key) {
            targets.push(path.clone());
        }
    }
    for name in KNOWN_AVIUTL2_CORE_FILES {
        let path = target_dir.join(name);
        let key = normalize_windows_dir_key(&path);
        if seen.insert(key) {
            targets.push(path);
        }
    }

    let mut removed_backups: Vec<(PathBuf, Option<Vec<u8>>)> = Vec::new();
    for path in targets {
        if !path.is_file() {
            continue;
        }
        let backup = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(err) => {
                rollback_written_files(&removed_backups);
                return Err(DirectOpError::from_io(&format!("Failed to read '{}' before uninstall", path.display()), err));
            }
        };
        if let Err(err) = fs::remove_file(&path) {
            rollback_written_files(&removed_backups);
            return Err(DirectOpError::from_io(&format!("Failed to remove '{}'", path.display()), err));
        }
        removed_backups.push((path, Some(backup)));
    }
    Ok(())
}

fn can_write_to_dir(dir: &Path) -> bool {
    let mut probe_dir = dir.to_path_buf();
    while !probe_dir.exists() {
        let Some(parent) = probe_dir.parent() else {
            return false;
        };
        if parent == probe_dir {
            return false;
        }
        probe_dir = parent.to_path_buf();
    }
    if !probe_dir.is_dir() {
        return false;
    }
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let probe_path = probe_dir.join(format!(".aviutl2_catalog_write_probe_{}_{}.tmp", std::process::id(), stamp));
    match fs::OpenOptions::new().create_new(true).write(true).open(&probe_path) {
        Ok(file) => {
            drop(file);
            let _ = fs::remove_file(&probe_path);
            true
        }
        Err(_) => false,
    }
}

fn direct_install_manifest_path(app: &AppHandle, profile_id: &str) -> Option<PathBuf> {
    let config_dir = app.path().app_config_dir().ok()?;
    let segment = crate::safe_profile_id_segment(profile_id);
    Some(config_dir.join("direct-install-manifests").join(format!("{segment}.json")))
}

fn save_direct_install_manifest(app: &AppHandle, profile_id: &str, target_dir: &Path, files: &[PathBuf]) -> Result<(), String> {
    let path = direct_install_manifest_path(app, profile_id)
        .ok_or_else(|| "Failed to resolve direct install manifest path".to_string())?;
    let manifest = DirectInstallManifest { target_dir: target_dir.to_path_buf(), files: files.to_vec() };
    let json = serde_json::to_string_pretty(&manifest)
        .map_err(|err| format!("Failed to serialize direct install manifest '{}': {err}", path.display()))?;
    crate::paths::atomic_write_bytes(&path, json.as_bytes())
        .map_err(|err| format!("Failed to write direct install manifest '{}': {err}", path.display()))
}

enum DirectInstallManifestLookup {
    Matched(Vec<PathBuf>),
    MissingForActiveRoot,
    TargetMismatch,
}

fn load_direct_install_manifest(app: &AppHandle, profile_id: &str, target_dir: &Path) -> Result<DirectInstallManifestLookup, String> {
    let target_key = normalize_windows_dir_key(target_dir);
    let matches_active_root = !target_key.is_empty()
        && target_key == normalize_windows_dir_key(&crate::paths::dirs().aviutl2_root);
    let Some(path) = direct_install_manifest_path(app, profile_id) else {
        return Ok(if matches_active_root {
            DirectInstallManifestLookup::MissingForActiveRoot
        } else {
            DirectInstallManifestLookup::TargetMismatch
        });
    };
    let raw = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Ok(if matches_active_root {
                DirectInstallManifestLookup::MissingForActiveRoot
            } else {
                DirectInstallManifestLookup::TargetMismatch
            });
        }
        Err(err) => {
            return Err(format!("Failed to read direct install manifest '{}': {err}", path.display()));
        }
    };
    let manifest = serde_json::from_str::<DirectInstallManifest>(&raw)
        .map_err(|err| format!("Failed to parse direct install manifest '{}': {err}", path.display()))?;
    if normalize_windows_dir_key(&manifest.target_dir) != target_key {
        return Ok(DirectInstallManifestLookup::TargetMismatch);
    }
    Ok(DirectInstallManifestLookup::Matched(manifest.files))
}

fn remove_direct_install_manifest(app: &AppHandle, profile_id: &str) {
    if let Some(path) = direct_install_manifest_path(app, profile_id)
        && let Err(err) = fs::remove_file(&path)
        && err.kind() != ErrorKind::NotFound
    {
        tracing::warn!("Failed to remove direct install manifest '{}': {err}", path.display());
    }
}

fn resolve_aviutl2_lang_dir(app: &AppHandle, target_dir: &Path) -> PathBuf {
    let active_dirs = crate::paths::dirs();
    let target_key = normalize_windows_dir_key(target_dir);
    if !target_key.is_empty() && target_key == normalize_windows_dir_key(&active_dirs.aviutl2_root) {
        return active_dirs.aviutl2_data.join("Language");
    }
    let settings = crate::paths::read_settings_snapshot(app);
    if let Some(profile) = settings
        .aviutl2_profiles
        .iter()
        .find(|p| normalize_windows_dir_key(&p.aviutl2_root) == target_key)
    {
        return crate::paths::default_aviutl2_data_dir(profile.is_portable_mode, target_dir).join("Language");
    }
    if target_dir.join("data").is_dir() {
        return target_dir.join("data").join("Language");
    }
    crate::paths::default_aviutl2_data_dir(false, target_dir).join("Language")
}

fn generate_direct_op_hex_token() -> String {
    let mut hasher = Sha256::new();
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let seq = DIRECT_OP_SEQ.fetch_add(1, Ordering::Relaxed);
    hasher.update(std::process::id().to_le_bytes());
    hasher.update(nanos.to_le_bytes());
    hasher.update(seq.to_le_bytes());
    for i in 0u64..4 {
        let mut s = RandomState::new().build_hasher();
        s.write_u64(i);
        hasher.update(s.finish().to_le_bytes());
    }
    format!("{:x}", hasher.finalize())
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn is_hex_string(value: &str, min_len: usize, max_len: usize) -> bool {
    value.len() >= min_len && value.len() <= max_len && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn path_has_parent_traversal(path: &Path) -> bool {
    path.components().any(|c| matches!(c, Component::ParentDir))
}

fn path_is_reparse_or_symlink(path: &Path) -> bool {
    let Ok(md) = fs::symlink_metadata(path) else {
        return false;
    };
    md.file_type().is_symlink() || (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
}

fn is_safe_direct_op_target_dir(target_dir: &Path) -> bool {
    if !target_dir.is_absolute() || path_has_parent_traversal(target_dir) {
        return false;
    }
    // ドライブ直下 (例: C:\) への直接展開と削除を拒否する
    let normal_count = target_dir.components().filter(|c| matches!(c, Component::Normal(_))).count();
    if normal_count == 0 {
        return false;
    }
    let key = normalize_windows_dir_key(target_dir);
    if key.is_empty() {
        return false;
    }
    for env_name in ["SystemRoot", "WINDIR"] {
        if let Ok(sys_root) = std::env::var(env_name) {
            let sys_key = normalize_windows_dir_key(Path::new(&sys_root));
            if !sys_key.is_empty() && (key == sys_key || key.starts_with(&format!("{sys_key}\\"))) {
                return false;
            }
        }
    }
    true
}

fn validate_direct_op_job(job_path: &Path, job: &DirectOpJob) -> Result<(), String> {
    if !is_hex_string(&job.nonce, 32, 128) {
        return Err("Direct op job nonce is invalid".to_string());
    }
    if !job.result_path.is_absolute() || path_has_parent_traversal(&job.result_path) {
        return Err("Direct op result path is invalid".to_string());
    }
    if path_is_reparse_or_symlink(&job.result_path) {
        return Err("Direct op result path must not be a symlink or reparse point".to_string());
    }
    let job_parent = job_path.parent().ok_or_else(|| "Direct op job path has no parent".to_string())?;
    let res_parent = job.result_path.parent().ok_or_else(|| "Direct op result path has no parent".to_string())?;
    if normalize_windows_dir_key(job_parent) != normalize_windows_dir_key(res_parent) {
        return Err("Direct op result path must reside in the same directory as job file".to_string());
    }
    let res_name = job.result_path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !res_name.starts_with("aviutl2_direct_res_") || !res_name.ends_with(".json") {
        return Err("Direct op result filename does not match expected pattern".to_string());
    }

    match &job.op {
        DirectOpKind::Extract { exe_path, target_dir, lang_dir } => {
            if !exe_path.is_absolute()
                || path_has_parent_traversal(exe_path)
                || path_is_reparse_or_symlink(exe_path)
                || !exe_path.is_file()
                || !is_aviutl2_setup_exe_name(exe_path)
            {
                return Err("Direct op extract executable path is invalid".to_string());
            }
            if !is_safe_direct_op_target_dir(target_dir) {
                return Err("Direct op extract target directory is not permitted".to_string());
            }
            if let Some(lang) = lang_dir {
                if !is_allowed_aviutl2_lang_dir(target_dir, lang) {
                    return Err("Direct op language directory is not permitted".to_string());
                }
            }
        }
        DirectOpKind::Uninstall { target_dir, files } => {
            if !is_safe_direct_op_target_dir(target_dir) {
                return Err("Direct op uninstall target directory is not permitted".to_string());
            }
            for file in files {
                if path_has_parent_traversal(file) || !is_safe_direct_uninstall_target(target_dir, file) {
                    return Err(format!("Direct op uninstall path is not permitted: {}", file.display()));
                }
            }
        }
    }
    Ok(())
}

fn read_and_verify_direct_op_job(job_path: &Path, expected_sha256: &str) -> Result<DirectOpJob, String> {
    if !is_hex_string(expected_sha256, 64, 64) {
        return Err("Direct op job SHA-256 argument is invalid".to_string());
    }
    if !job_path.is_absolute() || path_has_parent_traversal(job_path) {
        return Err("Direct op job path must be an absolute path without traversal".to_string());
    }
    if path_is_reparse_or_symlink(job_path) {
        return Err("Direct op job path must not be a symlink or reparse point".to_string());
    }
    let file = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ_ONLY)
        .open(job_path)
        .map_err(|e| format!("Failed to open direct op job file: {e}"))?;
    let mut bytes = Vec::new();
    file.take(MAX_DIRECT_OP_JOB_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Failed to read direct op job file: {e}"))?;
    if bytes.len() as u64 > MAX_DIRECT_OP_JOB_BYTES {
        return Err("Direct op job file exceeds maximum allowed size".to_string());
    }
    let actual_sha256 = sha256_hex(&bytes);
    if !actual_sha256.eq_ignore_ascii_case(expected_sha256) {
        return Err("Direct op job integrity check failed (SHA-256 mismatch)".to_string());
    }
    let job: DirectOpJob = serde_json::from_slice(&bytes).map_err(|e| format!("Failed to parse direct op job: {e}"))?;
    validate_direct_op_job(job_path, &job)?;
    Ok(job)
}

fn parse_elevated_direct_op_result(result_path: &Path, exit_code: u32, expected_nonce: &str) -> Result<Vec<PathBuf>, String> {
    let raw = fs::read_to_string(result_path).map_err(|err| {
        format!(
            "Elevated direct operation did not produce a readable result file '{}' (exit={exit_code}): {err}",
            result_path.display()
        )
    })?;
    let res = serde_json::from_str::<DirectOpResult>(&raw).map_err(|err| {
        format!(
            "Elevated direct operation produced an invalid result JSON '{}' (exit={exit_code}): {err}",
            result_path.display()
        )
    })?;
    if res.nonce != expected_nonce {
        return Err("Elevated direct operation result nonce mismatch".to_string());
    }
    if res.ok && exit_code == 0 {
        return Ok(res.files);
    }
    Err(res
        .error
        .unwrap_or_else(|| format!("Elevated direct operation failed (exit={exit_code}, ok={})", res.ok)))
}

fn run_direct_op_elevated(app: &AppHandle, op: DirectOpKind) -> Result<Vec<PathBuf>, String> {
    let current_exe = std::env::current_exe().map_err(|e| format!("Failed to resolve current executable: {e}"))?;
    let work_dir = app
        .path()
        .app_config_dir()
        .map(|d| d.join("direct-op-tmp"))
        .unwrap_or_else(|_| std::env::temp_dir().join("aviutl2-direct-op"));
    fs::create_dir_all(&work_dir).map_err(|e| format!("Failed to prepare direct op directory: {e}"))?;

    let token = generate_direct_op_hex_token();
    let nonce = generate_direct_op_hex_token();
    let job_path = work_dir.join(format!("aviutl2_direct_job_{token}.json"));
    let result_path = work_dir.join(format!("aviutl2_direct_res_{token}.json"));
    let _job_guard = TempFileGuard(job_path.clone());
    let _res_guard = TempFileGuard(result_path.clone());

    let job = DirectOpJob { nonce: nonce.clone(), op, result_path: result_path.clone() };
    let job_bytes = serde_json::to_vec(&job).map_err(|e| format!("Failed to serialize direct op job: {e}"))?;
    let job_sha256 = sha256_hex(&job_bytes);
    {
        let mut job_file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&job_path)
            .map_err(|e| format!("Failed to create direct op job file: {e}"))?;
        job_file.write_all(&job_bytes).map_err(|e| format!("Failed to write direct op job file: {e}"))?;
        job_file.flush().map_err(|e| format!("Failed to flush direct op job file: {e}"))?;
    }

    let file_wide = os_str_to_wide(current_exe.as_os_str());
    // ジョブの SHA-256 をコマンドライン引数で渡し一時ファイルの改ざん/すり替えを昇格側で検証する
    let params = format!(
        "{} {} {}",
        INTERNAL_DIRECT_OP_FLAG,
        quote_windows_arg(&job_path.to_string_lossy()),
        job_sha256
    );
    let params_wide = str_to_wide(&params);
    let verb_wide = str_to_wide("runas");
    let dir_wide = current_exe.parent().map(|p| os_str_to_wide(p.as_os_str()));

    let mut exec_info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(verb_wide.as_ptr()),
        lpFile: PCWSTR(file_wide.as_ptr()),
        lpParameters: PCWSTR(params_wide.as_ptr()),
        lpDirectory: dir_wide.as_ref().map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
        nShow: SW_HIDE.0,
        ..Default::default()
    };

    unsafe {
        ShellExecuteExW(&mut exec_info).map_err(|e| format!("Failed to start elevated direct operation helper: {e}"))?;
    }
    if exec_info.hProcess.0.is_null() {
        return Err("Process handle was not returned for elevated direct operation helper".to_string());
    }

    let exit_code = wait_for_process_exit(OwnedProcessHandle(exec_info.hProcess), INSTALLER_EXIT_TIMEOUT)?;
    parse_elevated_direct_op_result(&result_path, exit_code, &nonce)
}

pub(crate) fn maybe_run_internal_direct_op_cli() -> Option<i32> {
    let mut args = std::env::args_os();
    let _exe = args.next();
    let first = args.next()?;
    if first.to_string_lossy() != INTERNAL_DIRECT_OP_FLAG {
        return None;
    }
    let Some(job_path_os) = args.next() else {
        return Some(1);
    };
    let Some(expected_sha256_os) = args.next() else {
        return Some(1);
    };
    if args.next().is_some() {
        return Some(1);
    }
    let job_path = PathBuf::from(job_path_os);
    let expected_sha256 = expected_sha256_os.to_string_lossy();
    let job = match read_and_verify_direct_op_job(&job_path, &expected_sha256) {
        Ok(j) => j,
        Err(_) => return Some(1),
    };
    let nonce = job.nonce.clone();
    let result_path = job.result_path.clone();
    let outcome: Result<Vec<PathBuf>, String> = match job.op {
        DirectOpKind::Extract { exe_path, target_dir, lang_dir } => {
            extract_aviutl2_setup_payload_transactional(&exe_path, &target_dir, lang_dir.as_deref())
                .map(|(files, _)| files)
                .map_err(|e| e.message)
        }
        DirectOpKind::Uninstall { target_dir, files } => {
            uninstall_aviutl2_direct_files_transactional(&target_dir, &files)
                .map(|()| Vec::new())
                .map_err(|e| e.message)
        }
    };
    let (mut code, result) = match outcome {
        Ok(files) => (0, DirectOpResult { nonce, ok: true, files, error: None }),
        Err(err) => (1, DirectOpResult { nonce, ok: false, files: Vec::new(), error: Some(err) }),
    };
    if path_is_reparse_or_symlink(&result_path) {
        return Some(1);
    }
    match serde_json::to_string(&result) {
        Ok(json) => {
            if crate::paths::atomic_write_bytes(&result_path, json.as_bytes()).is_err() {
                code = 1;
            }
        }
        Err(_) => {
            code = 1;
        }
    }
    Some(code)
}

fn run_installer_executable_impl(
    app: &AppHandle,
    exe_path: PathBuf,
    args: Vec<String>,
    elevate: bool,
    override_lang_dir: Option<PathBuf>,
    skip_manifest: bool,
) -> Result<(), String> {
    if !exe_path.is_absolute() {
        return Err(format!("Installer path must be absolute: {}", exe_path.display()));
    }
    let active_profile = crate::paths::active_profile_id();
    let registry_install_path = read_aviutl2_registry_install_path();

    // 直接展開環境のアンインストール要求: aviutl2_setup.exe 不在でも動作させ
    // 本家 setup.exe -uninstall がメイン環境やレジストリを削除する事故を防ぐ
    if let Some(target_dir) = parse_aviutl2_setup_uninstall_target(&exe_path, &args) {
        if skip_manifest {
            if !is_safe_direct_op_target_dir(&target_dir) {
                return Err(format!("Direct uninstall target directory is not permitted: {}", target_dir.display()));
            }
            let mut sandbox_files = Vec::new();
            if let Some(lang_dir) = override_lang_dir.as_deref()
                && lang_dir.is_dir()
                && let Ok(entries) = fs::read_dir(lang_dir)
            {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_file()
                        && p.extension()
                            .and_then(|e| e.to_str())
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("aul2"))
                    {
                        sandbox_files.push(p);
                    }
                }
            }
            return uninstall_aviutl2_direct_files_transactional(&target_dir, &sandbox_files)
                .map_err(|err| err.message);
        }
        if should_extract_aviutl2_directly(&active_profile, &target_dir, registry_install_path.as_deref()) {
            match load_direct_install_manifest(app, &active_profile, &target_dir)? {
                DirectInstallManifestLookup::Matched(recorded) => {
                    tracing::info!(
                        "Uninstalling directly extracted AviUtl2 files (profile={}, target={}, manifest_files={})",
                        active_profile,
                        target_dir.display(),
                        recorded.len()
                    );
                    let needs_elevation = elevate && !can_write_to_dir(&target_dir);
                    if needs_elevation {
                        run_direct_op_elevated(app, DirectOpKind::Uninstall { target_dir, files: recorded })?;
                    } else {
                        match uninstall_aviutl2_direct_files_transactional(&target_dir, &recorded) {
                            Ok(()) => {}
                            Err(err) if elevate && err.permission_denied => {
                                run_direct_op_elevated(app, DirectOpKind::Uninstall { target_dir, files: recorded })?;
                            }
                            Err(err) => return Err(err.message),
                        }
                    }
                    remove_direct_install_manifest(app, &active_profile);
                    return Ok(());
                }
                DirectInstallManifestLookup::MissingForActiveRoot => {
                    tracing::info!(
                        "Uninstalling directly extracted AviUtl2 core files without manifest (profile={}, target={})",
                        active_profile,
                        target_dir.display()
                    );
                    let needs_elevation = elevate && !can_write_to_dir(&target_dir);
                    if needs_elevation {
                        run_direct_op_elevated(app, DirectOpKind::Uninstall { target_dir, files: Vec::new() })?;
                    } else {
                        match uninstall_aviutl2_direct_files_transactional(&target_dir, &[]) {
                            Ok(()) => {}
                            Err(err) if elevate && err.permission_denied => {
                                run_direct_op_elevated(app, DirectOpKind::Uninstall { target_dir, files: Vec::new() })?;
                            }
                            Err(err) => return Err(err.message),
                        }
                    }
                    return Ok(());
                }
                DirectInstallManifestLookup::TargetMismatch => {
                    tracing::warn!(
                        "Direct uninstall target '{}' does not match active profile/manifest; skipping direct uninstall",
                        target_dir.display()
                    );
                }
            }
        }
    }

    if !exe_path.is_file() {
        return Err(format!("Installer file not found: {}", exe_path.display()));
    }
    if let Some(install_args) = parse_aviutl2_setup_install_args(&exe_path, &args) {
        if skip_manifest || should_extract_aviutl2_directly(&active_profile, &install_args.target_dir, registry_install_path.as_deref()) {
            tracing::info!(
                "Extracting AviUtl2 setup payload directly (profile={}, target={}, elevate={}, skip_manifest={}, registry_install_path={:?})",
                active_profile,
                install_args.target_dir.display(),
                elevate,
                skip_manifest,
                registry_install_path
            );
            let lang_dir = if !install_args.install_lang {
                None
            } else if let Some(override_lang) = override_lang_dir {
                if !is_safe_direct_op_target_dir(&override_lang) {
                    return Err(format!("Override language directory is not permitted: {}", override_lang.display()));
                }
                Some(override_lang)
            } else if skip_manifest {
                Some(install_args.target_dir.join("data").join("Language"))
            } else {
                Some(resolve_aviutl2_lang_dir(app, &install_args.target_dir))
            };
            if skip_manifest {
                if !is_safe_direct_op_target_dir(&install_args.target_dir) {
                    return Err(format!("Direct extract target directory is not permitted: {}", install_args.target_dir.display()));
                }
                extract_aviutl2_setup_payload_transactional(&exe_path, &install_args.target_dir, lang_dir.as_deref())
                    .map_err(|err| err.message)?;
                return Ok(());
            }
            if let Some(manifest_path) = direct_install_manifest_path(app, &active_profile)
                && let Some(manifest_dir) = manifest_path.parent()
                && !can_write_to_dir(manifest_dir)
            {
                return Err(format!(
                    "Direct install manifest directory '{}' is not writable; aborting extraction before modifying files",
                    manifest_dir.display()
                ));
            }
            let needs_elevation = elevate
                && (!can_write_to_dir(&install_args.target_dir) || lang_dir.as_deref().is_some_and(|d| !can_write_to_dir(d)));
            let (written_files, rollback_backups): (Vec<PathBuf>, Option<Vec<(PathBuf, Option<Vec<u8>>)>>) = if needs_elevation {
                let files = run_direct_op_elevated(app, DirectOpKind::Extract {
                    exe_path: exe_path.clone(),
                    target_dir: install_args.target_dir.clone(),
                    lang_dir: lang_dir.clone(),
                })?;
                if files.is_empty() {
                    return Err("Elevated direct extraction reported zero written files".to_string());
                }
                (files, None)
            } else {
                match extract_aviutl2_setup_payload_transactional(&exe_path, &install_args.target_dir, lang_dir.as_deref()) {
                    Ok((files, backups)) => (files, Some(backups)),
                    Err(err) if elevate && err.permission_denied => {
                        let files = run_direct_op_elevated(app, DirectOpKind::Extract {
                            exe_path: exe_path.clone(),
                            target_dir: install_args.target_dir.clone(),
                            lang_dir: lang_dir.clone(),
                        })?;
                        if files.is_empty() {
                            return Err("Elevated direct extraction reported zero written files".to_string());
                        }
                        (files, None)
                    }
                    Err(err) => return Err(err.message),
                }
            };
            if let Err(manifest_err) = save_direct_install_manifest(app, &active_profile, &install_args.target_dir, &written_files) {
                if let Some(backups) = rollback_backups {
                    rollback_written_files(&backups);
                    return Err(format!(
                        "{manifest_err} (extracted files were rolled back)"
                    ));
                }
                let sample_files: Vec<String> = written_files
                    .iter()
                    .take(5)
                    .map(|p| p.display().to_string())
                    .collect();
                return Err(format!(
                    "{manifest_err} (elevated extraction already wrote {} files including: {}; subsequent uninstall may leave untracked files)",
                    written_files.len(),
                    sample_files.join(", ")
                ));
            }
            return Ok(());
        }
    }
    let file_wide = os_str_to_wide(exe_path.as_os_str());
    let params = join_installer_run_args(&args)?;
    let params_wide = (!params.is_empty()).then(|| str_to_wide(&params));
    let verb_wide = elevate.then(|| str_to_wide("runas"));
    let dir_wide = os_str_to_wide(exe_path.parent().ok_or_else(|| format!("Installer path has no parent directory: {}", exe_path.display()))?.as_os_str());

    let mut exec_info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: verb_wide.as_ref().map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
        lpFile: PCWSTR(file_wide.as_ptr()),
        lpParameters: params_wide.as_ref().map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
        lpDirectory: PCWSTR(dir_wide.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };

    unsafe {
        ShellExecuteExW(&mut exec_info).map_err(|e| format!("Failed to start '{}': {e}", exe_path.display()))?;
    }

    if exec_info.hProcess.0.is_null() {
        return Err(format!("Process handle was not returned for '{}'", exe_path.display()));
    }

    let exit_code = wait_for_process_exit(OwnedProcessHandle(exec_info.hProcess), INSTALLER_EXIT_TIMEOUT)?;
    if exit_code != 0 {
        return Err(format!(
            "runInstallerExecutable failed (exe={}, args={}, elevate={}) exit={exit_code}",
            exe_path.display(),
            serde_json::to_string(&args).unwrap_or_else(|_| String::from("[]")),
            elevate
        ));
    }
    Ok(())
}

enum WindowWaitOutcome {
    Found(HWND),
    ExitedEarly(i32),
    TimedOut,
}

fn wait_find_window_by_class_and_pid(class_name: &str, pid: u32, timeout: Duration, child_guard: &mut ChildProcessGuard) -> Result<WindowWaitOutcome, String> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        unsafe {
            let mut cur = GetTopWindow(None).ok();
            while let Some(hwnd) = cur {
                let mut buf = [0u16; 256];
                if let len @ 1..=256 = GetClassNameW(hwnd, &mut buf) as usize {
                    if String::from_utf16_lossy(&buf[..len]) == class_name {
                        let mut win_pid = 0u32;
                        GetWindowThreadProcessId(hwnd, Some(&mut win_pid));
                        if win_pid == pid {
                            return Ok(WindowWaitOutcome::Found(hwnd));
                        }
                    }
                }
                cur = GetWindow(hwnd, GW_HWNDNEXT).ok();
            }
        }
        if let Some(child) = child_guard.as_mut()
            && let Some(status) = child.try_wait().map_err(|e| format!("try_wait failed: {e}"))?
        {
            child_guard.disarm();
            return Ok(WindowWaitOutcome::ExitedEarly(status.code().unwrap_or(-1)));
        }
        thread::sleep(Duration::from_millis(300));
    }
    Ok(WindowWaitOutcome::TimedOut)
}

fn drain_new_text_from_edit_and_check(hwnd_edit: HWND, last_len_u16: &mut usize, keyword: &str) -> bool {
    const OVERLAP: usize = 128;
    unsafe {
        let len = SendMessageW(hwnd_edit, WM_GETTEXTLENGTH, None, None).0 as usize;
        if len < *last_len_u16 {
            return false;
        }
        let mut buf = vec![0u16; len + 1];
        let _ = SendMessageW(hwnd_edit, WM_GETTEXT, Some(WPARAM(buf.len())), Some(LPARAM(buf.as_mut_ptr() as isize)));
        if let Some(z) = buf.iter().position(|&c| c == 0) {
            buf.truncate(z);
        }
        let start = last_len_u16.saturating_sub(OVERLAP).min(buf.len());
        let matched = !keyword.is_empty() && String::from_utf16_lossy(&buf[start..]).contains(keyword);
        *last_len_u16 = buf.len();
        matched
    }
}

fn run_auo_setup_impl(exe_path: PathBuf, args: Vec<String>) -> Result<i32, String> {
    let mut cmd = std::process::Command::new(&exe_path);
    cmd.args(&args);
    let child = cmd.spawn().map_err(|e| format!("Failed to start '{}': {e}", exe_path.display()))?;
    let pid = child.id();
    let mut child_guard = ChildProcessGuard::new(child);

    let hwnd_dialog = match wait_find_window_by_class_and_pid("AUO_SETUP", pid, AUO_SETUP_WINDOW_TIMEOUT, &mut child_guard)? {
        WindowWaitOutcome::Found(hwnd) => hwnd,
        WindowWaitOutcome::ExitedEarly(code) => {
            return Err(format!("AUO_SETUP process exited before window appeared (exit={code})"));
        }
        WindowWaitOutcome::TimedOut => {
            return Err("Timed out waiting for AUO_SETUP window".to_string());
        }
    };
    let hwnd_edit = unsafe {
        GetDlgItem(Some(hwnd_dialog), 100)
            .ok()
            .filter(|h| !h.0.is_null())
            .or_else(|| FindWindowExW(Some(hwnd_dialog), None, w!("EDIT"), PCWSTR::null()).ok())
            .unwrap_or(HWND(std::ptr::null_mut()))
    };
    if hwnd_edit.0.is_null() {
        return Err("EDIT control not found in AUO_SETUP window".into());
    }
    let keyword = crate::paths::AUO_SETUP_READY_KEYWORD;
    let mut last_len_u16 = 0usize;
    let mut close_sent_at: Option<Instant> = None;
    let overall_deadline = Instant::now() + AUO_SETUP_TOTAL_TIMEOUT;
    loop {
        if close_sent_at.is_none() && drain_new_text_from_edit_and_check(hwnd_edit, &mut last_len_u16, keyword) {
            unsafe {
                let _ = PostMessageW(Some(hwnd_dialog), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
            close_sent_at = Some(Instant::now());
        }
        thread::sleep(Duration::from_millis(500));

        if let Some(child) = child_guard.as_mut()
            && let Some(status) = child.try_wait().map_err(|e| format!("try_wait failed: {e}"))?
        {
            child_guard.disarm();
            let _ = drain_new_text_from_edit_and_check(hwnd_edit, &mut last_len_u16, "");
            return Ok(status.code().unwrap_or_default());
        }

        if let Some(sent_at) = close_sent_at
            && sent_at.elapsed() >= AUO_SETUP_CLOSE_GRACE_TIMEOUT
        {
            tracing::error!("AUO_SETUP did not exit after WM_CLOSE; terminating child process");
            return Err(format!(
                "AUO_SETUP did not exit within {} seconds after completion",
                AUO_SETUP_CLOSE_GRACE_TIMEOUT.as_secs()
            ));
        }

        if Instant::now() >= overall_deadline {
            tracing::error!("AUO_SETUP timed out after {} seconds; terminating child process", AUO_SETUP_TOTAL_TIMEOUT.as_secs());
            return Err(format!(
                "AUO_SETUP timed out after {} seconds",
                AUO_SETUP_TOTAL_TIMEOUT.as_secs()
            ));
        }
    }
}

#[tauri::command]
pub async fn is_aviutl_running() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        use sysinfo::{ProcessRefreshKind, RefreshKind, System};
        let sys = System::new_with_specifics(RefreshKind::nothing().with_processes(ProcessRefreshKind::nothing()));
        sys.processes().values().any(|proc| proc.name().eq_ignore_ascii_case("aviutl2.exe"))
    })
    .await
    .map_err(|e| e.to_string())
}

fn is_batch_script(target: &str) -> bool {
    let lower = target.trim().to_ascii_lowercase();
    lower.ends_with(".bat") || lower.ends_with(".cmd")
}

fn quote_cmd_arg(arg: &str) -> Result<String, String> {
    if arg.contains(['\0', '\r', '\n']) {
        return Err("Batch script arguments must not contain NUL, CR, or LF characters".to_string());
    }
    if arg.contains('%') {
        return Err("Batch script arguments must not contain '%' characters".to_string());
    }
    let needs_quote = arg.is_empty()
        || arg.chars().any(|c| c.is_whitespace() || matches!(c, '"' | '&' | '|' | '^' | '<' | '>' | '(' | ')' | '!'));
    if !needs_quote {
        return Ok(arg.to_string());
    }
    let escaped = arg.replace('"', "\"\"");
    Ok(format!("\"{escaped}\""))
}

pub(crate) fn format_shell_launch_args(target: &str, args: &[String]) -> Result<String, String> {
    if target.contains(['\0', '\r', '\n']) {
        return Err("Launch target must not contain NUL, CR, or LF characters".to_string());
    }
    let batch = is_batch_script(target);
    let mut formatted = Vec::with_capacity(args.len());
    for arg in args {
        if arg.contains(['\0', '\r', '\n']) {
            return Err("Launch arguments must not contain NUL, CR, or LF characters".to_string());
        }
        if batch {
            formatted.push(quote_cmd_arg(arg)?);
        } else {
            formatted.push(quote_windows_arg(arg));
        }
    }
    Ok(formatted.join(" "))
}

fn shell_execute_open_impl(target: &str, args: &[String], working_dir: &str) -> Result<(), String> {
    let trimmed_target = target.trim();
    if trimmed_target.is_empty() {
        return Err("Launch target is empty".to_string());
    }
    if working_dir.contains(['\0', '\r', '\n']) {
        return Err("Working directory must not contain NUL, CR, or LF characters".to_string());
    }
    let trimmed_dir = working_dir.trim();
    let params = format_shell_launch_args(trimmed_target, args)?;
    let file_wide = str_to_wide(trimmed_target);
    let params_wide = (!params.is_empty()).then(|| str_to_wide(&params));
    let dir_wide = (!trimmed_dir.is_empty()).then(|| str_to_wide(trimmed_dir));
    let mut exec_info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        lpFile: PCWSTR(file_wide.as_ptr()),
        lpParameters: params_wide.as_ref().map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
        lpDirectory: dir_wide.as_ref().map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    unsafe {
        ShellExecuteExW(&mut exec_info).map_err(|e| format!("Failed to start '{}': {e}", trimmed_target))?;
    }
    Ok(())
}

struct StaComGuard(bool);

impl StaComGuard {
    fn init() -> Self {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        if hr.is_ok() {
            Self(true)
        } else {
            if hr != RPC_E_CHANGED_MODE {
                tracing::warn!("CoInitializeEx(STA) failed before ShellExecuteExW: {hr:?}");
            }
            Self(false)
        }
    }
}

impl Drop for StaComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("External URL is empty".to_string());
    }
    if trimmed.chars().any(char::is_control) {
        return Err("External URL must not contain control characters".to_string());
    }
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("Invalid external URL: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => {
            if parsed.host_str().is_none_or(|host| host.is_empty()) {
                return Err("External HTTP(S) URL must include a host".to_string());
            }
        }
        "mailto" => {}
        scheme => {
            return Err(format!("Unsupported external URL scheme: {scheme}"));
        }
    }
    Ok(parsed.to_string())
}

fn open_external_url_impl(raw_url: &str) -> Result<(), String> {
    let validated = validate_external_url(raw_url)?;
    let _com = StaComGuard::init();
    let url_wide = str_to_wide(&validated);
    let mut exec_info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        lpVerb: w!("open"),
        lpFile: PCWSTR(url_wide.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    unsafe {
        ShellExecuteExW(&mut exec_info).map_err(|e| format!("Failed to open external URL '{validated}': {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_external_url_impl(&url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_directory(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = path.trim();
        if trimmed.is_empty() || trimmed.contains(['\0', '\r', '\n']) {
            return Err("Invalid directory path".to_string());
        }
        let dir = PathBuf::from(trimmed);
        if !dir.is_absolute() || !dir.is_dir() {
            return Err(format!("Directory does not exist: {}", dir.display()));
        }
        let _com = StaComGuard::init();
        let path_wide = os_str_to_wide(dir.as_os_str());
        let mut exec_info = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
            lpVerb: w!("open"),
            lpFile: PCWSTR(path_wide.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        unsafe {
            ShellExecuteExW(&mut exec_info).map_err(|e| format!("Failed to open directory '{}': {e}", dir.display()))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn launch_custom_shortcut(target: String, args: Vec<String>, working_dir: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || shell_execute_open_impl(&target, &args, &working_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn launch_aviutl2() -> Result<(), String> {
    let dirs = crate::paths::dirs();
    let exe_path = dirs.aviutl2_root.join("aviutl2.exe");
    let locale = crate::paths::current_ui_locale();
    if !exe_path.exists() {
        let path = exe_path.display().to_string();
        return Err(crate::paths::common_message_with_args(locale, "backend.errors.aviutlExeNotFound", &[("path", &path)]));
    }

    std::process::Command::new(&exe_path).current_dir(&dirs.aviutl2_root).spawn().map_err(|e| {
        let detail = e.to_string();
        crate::paths::common_message_with_args(locale, "backend.errors.launchAviutlFailed", &[("detail", &detail)])
    })?;

    tracing::info!("Launched AviUtl2: {}", exe_path.display());
    Ok(())
}

#[tauri::command]
pub async fn run_installer_executable(
    app: AppHandle,
    exe_path: String,
    args: Vec<String>,
    elevate: bool,
    override_lang_dir: Option<String>,
    skip_manifest: Option<bool>,
) -> Result<(), String> {
    let exe_path = PathBuf::from(exe_path);
    let override_lang_dir = override_lang_dir
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let skip_manifest = skip_manifest.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        run_installer_executable_impl(&app, exe_path, args, elevate, override_lang_dir, skip_manifest)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn has_portable_aviutl2_core(installed_map: &std::collections::HashMap<String, String>, aviutl2_root: &Path) -> bool {
    installed_map.keys().any(|id| id.eq_ignore_ascii_case("Kenkun.AviUtlExEdit2"))
        || aviutl2_root.join("aviutl2.exe").is_file()
}

#[tauri::command]
pub async fn run_auo_setup(
    app: AppHandle,
    exe_path: String,
    override_aviutl2_root: Option<String>,
) -> Result<i32, String> {
    let exe_path = PathBuf::from(exe_path);
    let exe_path = std::fs::canonicalize(exe_path).map_err(|e| e.to_string())?;
    if !exe_path.is_file() {
        return Err(format!("Installer file not found: {}", exe_path.display()));
    }
    let mut args_vec = Vec::new();
    if let Some(override_root) = override_aviutl2_root.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let root_path = PathBuf::from(override_root);
        if !root_path.is_absolute() || path_has_parent_traversal(&root_path) {
            return Err(format!("Override AviUtl2 root must be an absolute path: {override_root}"));
        }
        tracing::info!("Running AUO setup in isolated override root: {}", root_path.display());
        args_vec.push("-aviutldir".to_string());
        args_vec.push(root_path.to_string_lossy().to_string());
    } else {
        let settings = crate::paths::read_settings_snapshot(&app);
        if settings.is_portable_mode {
            tracing::info!("Running in portable mode");
            if settings.aviutl2_root.as_os_str().is_empty() {
                let msg = crate::paths::common_message(crate::paths::UiLocale::parse(&settings.locale), "backend.errors.aviutlRootNotConfigured");
                tracing::error!("{}", msg);
                return Err(msg);
            }
            // 新カタログの ID は小文字 (legacyId は Kenkun.AviUtlExEdit2) のため大小文字を無視して照合する
            // 既存環境の初回セットアップ等では installed.json 未登録のことがあるため aviutl2.exe の実在も確認する
            let installed_map = match crate::read_installed_map(&app, None) {
                Ok(map) => map,
                Err(err) => {
                    tracing::warn!("run_auo_setup: failed to read installed map ({err}); checking aviutl2.exe directly");
                    std::collections::HashMap::new()
                }
            };
            if !has_portable_aviutl2_core(&installed_map, &settings.aviutl2_root) {
                let msg = crate::paths::common_message(crate::paths::UiLocale::parse(&settings.locale), "backend.errors.exedit2NotInstalled");
                tracing::error!("{}", msg);
                return Err(msg);
            }
            let root_arg = settings.aviutl2_root.to_string_lossy().to_string();
            args_vec.push("-aviutldir".to_string());
            args_vec.push(root_arg);
        } else {
            tracing::info!("Running in standard mode");
            args_vec.push("-aviutldir-default".to_string());
        }
    }
    tauri::async_runtime::spawn_blocking(move || run_auo_setup_impl(exe_path, args_vec)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::{SimpleFileOptions, ZipWriter};

    fn make_test_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = ZipWriter::new(&mut cursor);
            let options = SimpleFileOptions::default();
            for (name, data) in files {
                writer.start_file(*name, options).unwrap();
                writer.write_all(data).unwrap();
            }
            writer.finish().unwrap();
        }
        cursor.into_inner()
    }

    #[test]
    fn joins_catalog_installer_args_without_double_quoting() {
        let args = vec![
            "-F".to_string(),
            "-S".to_string(),
            "-I".to_string(),
            r#""C:\AviUtl2\test_env""#.to_string(),
        ];
        assert_eq!(join_installer_run_args(&args).unwrap(), r#"-F -S -I "C:\AviUtl2\test_env""#);

        let inno = vec![
            "/VERYSILENT".to_string(),
            r#"/DIR="C:\ProgramData\aviutl2\Plugin""#.to_string(),
        ];
        assert_eq!(join_installer_run_args(&inno).unwrap(), r#"/VERYSILENT /DIR="C:\ProgramData\aviutl2\Plugin""#);

        assert!(join_installer_run_args(&["bad\0arg".to_string()]).is_err());
        assert!(join_installer_run_args(&[r#"-I "C:\Unclosed"#.to_string()]).is_err());
        assert_eq!(join_installer_run_args(&["-a".to_string(), "".to_string(), "-b".to_string()]).unwrap(), r#"-a "" -b"#);

        let spaced = vec!["-I".to_string(), r"C:\My AviUtl".to_string()];
        assert_eq!(join_installer_run_args(&spaced).unwrap(), r#"-I "C:\My AviUtl""#);
        let spaced_trailing = vec!["-I".to_string(), r"C:\My AviUtl\".to_string()];
        assert_eq!(join_installer_run_args(&spaced_trailing).unwrap(), r#"-I "C:\My AviUtl\\""#);
        let spaced_switch_value = vec![r"/DIR=C:\Program Files\AviUtl2".to_string()];
        assert_eq!(
            join_installer_run_args(&spaced_switch_value).unwrap(),
            r#""/DIR=C:\Program Files\AviUtl2""#
        );
        let unix_like_path = vec!["/Users/my user/file.txt".to_string()];
        assert_eq!(join_installer_run_args(&unix_like_path).unwrap(), r#""/Users/my user/file.txt""#);

        let legacy_switches = vec!["/VERYSILENT /SUPPRESSMSGBOXES /NORESTART".to_string()];
        assert_eq!(
            join_installer_run_args(&legacy_switches).unwrap(),
            "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART"
        );
        let legacy_dash_switches = vec!["-F  -S --no-restart".to_string()];
        assert_eq!(join_installer_run_args(&legacy_dash_switches).unwrap(), "-F -S --no-restart");
        let legacy_inno_install = vec![
            r#"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR="C:\ProgramData\aviutl2\Plugin""#.to_string(),
        ];
        assert_eq!(
            join_installer_run_args(&legacy_inno_install).unwrap(),
            r#"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR="C:\ProgramData\aviutl2\Plugin""#
        );
    }

    #[test]
    fn verifies_direct_op_job_integrity_and_rejects_tampering() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("aviutl2-direct-job-sec-{stamp}"));
        let target_dir = dir.join("AviUtl2");
        fs::create_dir_all(&target_dir).unwrap();
        let job_path = dir.join("aviutl2_direct_job_test.json");
        let res_path = dir.join("aviutl2_direct_res_test.json");
        let nonce = "a".repeat(64);
        let job = DirectOpJob {
            nonce: nonce.clone(),
            op: DirectOpKind::Uninstall {
                target_dir: target_dir.clone(),
                files: vec![target_dir.join("aviutl2.exe")],
            },
            result_path: res_path.clone(),
        };
        let bytes = serde_json::to_vec(&job).unwrap();
        let digest = sha256_hex(&bytes);
        fs::write(&job_path, &bytes).unwrap();

        let verified = read_and_verify_direct_op_job(&job_path, &digest).unwrap();
        assert_eq!(verified.nonce, nonce);

        let mut tampered = bytes.clone();
        tampered.push(b' ');
        fs::write(&job_path, &tampered).unwrap();
        assert!(read_and_verify_direct_op_job(&job_path, &digest).is_err());

        // 不正な削除パス (対象ディレクトリ外) は SHA-256 が一致しても拒否される
        let evil_job = DirectOpJob {
            nonce: nonce.clone(),
            op: DirectOpKind::Uninstall {
                target_dir: target_dir.clone(),
                files: vec![dir.join("outside.txt")],
            },
            result_path: res_path,
        };
        let evil_bytes = serde_json::to_vec(&evil_job).unwrap();
        let evil_digest = sha256_hex(&evil_bytes);
        fs::write(&job_path, &evil_bytes).unwrap();
        assert!(read_and_verify_direct_op_job(&job_path, &evil_digest).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn expands_windows_env_vars_in_reg_expand_sz() {
        let expanded = expand_windows_env_vars_with(r"%ProgramFiles%\AviUtl2", |name| {
            if name.eq_ignore_ascii_case("ProgramFiles") {
                Some(r"C:\Program Files".to_string())
            } else {
                None
            }
        });
        assert_eq!(expanded, r"C:\Program Files\AviUtl2");
    }

    #[test]
    fn rejects_elevated_direct_op_without_valid_result_json() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("aviutl2-direct-res-test-{stamp}"));
        fs::create_dir_all(&dir).unwrap();
        let nonce = "a".repeat(64);

        let missing_path = dir.join("missing.json");
        assert!(parse_elevated_direct_op_result(&missing_path, 0, &nonce).is_err());

        let invalid_path = dir.join("invalid.json");
        fs::write(&invalid_path, "{broken").unwrap();
        assert!(parse_elevated_direct_op_result(&invalid_path, 0, &nonce).is_err());

        let fail_flag_path = dir.join("fail.json");
        fs::write(&fail_flag_path, format!(r#"{{"nonce":"{nonce}","ok":false,"files":[],"error":"denied"}}"#)).unwrap();
        assert!(parse_elevated_direct_op_result(&fail_flag_path, 0, &nonce).is_err());

        let bad_nonce_path = dir.join("bad_nonce.json");
        fs::write(&bad_nonce_path, r#"{"nonce":"wrong","ok":true,"files":["C:\\AviUtl2\\aviutl2.exe"],"error":null}"#).unwrap();
        assert!(parse_elevated_direct_op_result(&bad_nonce_path, 0, &nonce).is_err());

        let ok_path = dir.join("ok.json");
        fs::write(&ok_path, format!(r#"{{"nonce":"{nonce}","ok":true,"files":["C:\\AviUtl2\\aviutl2.exe"],"error":null}}"#)).unwrap();
        assert!(parse_elevated_direct_op_result(&ok_path, 1, &nonce).is_err());
        let files = parse_elevated_direct_op_result(&ok_path, 0, &nonce).unwrap();
        assert_eq!(files, vec![PathBuf::from(r"C:\AviUtl2\aviutl2.exe")]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_portable_core_from_installed_map_or_aviutl2_exe() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("aviutl2-core-detect-{stamp}"));
        fs::create_dir_all(&root).unwrap();
        let empty_map = std::collections::HashMap::new();
        assert!(!has_portable_aviutl2_core(&empty_map, &root));

        fs::write(root.join("aviutl2.exe"), b"MZ").unwrap();
        assert!(has_portable_aviutl2_core(&empty_map, &root));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn uninstalls_direct_aviutl2_files_without_touching_user_data() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("aviutl2-direct-uninstall-{stamp}"));
        let data_dir = root.join("data");
        let lang_dir = data_dir.join("Language");
        fs::create_dir_all(&lang_dir).unwrap();
        fs::write(root.join("aviutl2.exe"), b"exe").unwrap();
        fs::write(root.join("lua.dll"), b"lua").unwrap();
        fs::write(data_dir.join("aviutl2.ini"), b"keep-me").unwrap();
        let lang_file = lang_dir.join("English.aul2");
        fs::write(&lang_file, b"lang").unwrap();

        let recorded = vec![root.join("aviutl2.exe"), lang_file.clone(), data_dir.join("aviutl2.ini")];
        uninstall_aviutl2_direct_files_transactional(&root, &recorded).unwrap();

        assert!(!root.join("aviutl2.exe").exists());
        assert!(!root.join("lua.dll").exists());
        assert!(!lang_file.exists());
        assert!(data_dir.join("aviutl2.ini").is_file());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parses_aviutl2_setup_install_args() {
        let exe = Path::new(r"C:\tmp\AviUtl2_v2.1.23_setup.exe");
        let parsed = parse_aviutl2_setup_install_args(
            exe,
            &[
                "-F".to_string(),
                "-S".to_string(),
                "-I".to_string(),
                r#""C:\AviUtl2\test_env2""#.to_string(),
            ],
        )
        .unwrap();
        assert_eq!(parsed.target_dir, PathBuf::from(r"C:\AviUtl2\test_env2"));
        assert!(!parsed.install_lang);

        let with_spaces = parse_aviutl2_setup_install_args(
            exe,
            &[r#"-F -S -L -I "C:\My AviUtl2\Test Env""#.to_string()],
        )
        .unwrap();
        assert_eq!(with_spaces.target_dir, PathBuf::from(r"C:\My AviUtl2\Test Env"));
        assert!(with_spaces.install_lang);

        assert!(parse_aviutl2_setup_install_args(exe, &["-uninstall".to_string()]).is_none());
        assert!(parse_aviutl2_setup_install_args(exe, &["-U".to_string()]).is_none());
        assert!(
            parse_aviutl2_setup_install_args(
                Path::new(r"C:\tmp\other_setup.exe"),
                &["-I".to_string(), r#""C:\AviUtl2\test_env2""#.to_string()],
            )
            .is_none()
        );
    }

    #[test]
    fn decides_direct_aviutl2_extraction_for_secondary_profiles_and_registry_mismatch() {
        let default_dir = Path::new(r"C:\AviUtl2\test_env");
        let secondary_dir = Path::new(r"C:\AviUtl2\test_env2");

        assert!(should_extract_aviutl2_directly("profile-1797755145623", secondary_dir, Some(default_dir)));
        assert!(should_extract_aviutl2_directly("profile-1797755145623", secondary_dir, None));

        assert!(!should_extract_aviutl2_directly("default", default_dir, None));
        assert!(!should_extract_aviutl2_directly("default", Path::new(r"c:/aviutl2/test_env\"), Some(default_dir)));

        assert!(should_extract_aviutl2_directly("default", secondary_dir, Some(default_dir)));
    }

    #[test]
    fn finds_and_extracts_embedded_aviutl2_core_zip_safely() {
        let noise = b"not a zip".to_vec();
        let lang_zip = make_test_zip(&[("English.aul2", b"lang-v2")]);
        let core_zip = make_test_zip(&[("aviutl2.exe", b"exe-v2.1.23"), ("aviutl2.txt", b"readme-v2.1.23")]);
        let resources = vec![noise, lang_zip.clone(), core_zip.clone()];

        assert_eq!(find_aviutl2_core_zip(&resources), Some(core_zip.as_slice()));
        assert_eq!(find_aviutl2_lang_zip(&resources), Some(lang_zip.as_slice()));

        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dest = std::env::temp_dir().join(format!("aviutl2-direct-extract-test-{stamp}"));
        let data_dir = dest.join("data");
        std::fs::create_dir_all(&data_dir).unwrap();
        std::fs::write(dest.join("aviutl2.exe"), b"exe-v2.1.22").unwrap();
        std::fs::write(data_dir.join("aviutl2.ini"), b"user-config").unwrap();

        let count = extract_zip_bytes_to_dir(&core_zip, &dest).unwrap();
        assert_eq!(count, 2);
        assert_eq!(std::fs::read(dest.join("aviutl2.exe")).unwrap(), b"exe-v2.1.23");
        assert_eq!(std::fs::read(dest.join("aviutl2.txt")).unwrap(), b"readme-v2.1.23");
        assert_eq!(std::fs::read(data_dir.join("aviutl2.ini")).unwrap(), b"user-config");

        let _ = std::fs::remove_dir_all(&dest);
    }

    #[test]
    fn extracts_real_aviutl2_setup_binary_when_env_provided() {
        let Ok(setup_path_str) = std::env::var("AVIUTL2_TEST_SETUP_EXE") else {
            return;
        };
        let setup_path = PathBuf::from(setup_path_str);
        assert!(setup_path.is_file(), "AVIUTL2_TEST_SETUP_EXE not found: {}", setup_path.display());

        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dest = std::env::temp_dir().join(format!("aviutl2-real-setup-extract-{stamp}"));
        extract_aviutl2_setup_payload_transactional(&setup_path, &dest, None).unwrap();

        let extracted_exe = dest.join("aviutl2.exe");
        assert!(extracted_exe.is_file());
        assert!(std::fs::metadata(&extracted_exe).unwrap().len() > 1_000_000);
        assert!(dest.join("aviutl2.txt").is_file());
        assert!(dest.join("lua.dll").is_file());

        let _ = std::fs::remove_dir_all(&dest);
    }

    #[test]
    fn validates_external_urls_strictly() {
        assert_eq!(
            validate_external_url(" https://github.com/kanade-ak/aviutl2-catalog ").unwrap(),
            "https://github.com/kanade-ak/aviutl2-catalog"
        );
        assert_eq!(
            validate_external_url("http://spring-fragrance.mints.ne.jp/aviutl/").unwrap(),
            "http://spring-fragrance.mints.ne.jp/aviutl/"
        );
        assert_eq!(
            validate_external_url("mailto:test@example.com").unwrap(),
            "mailto:test@example.com"
        );
        assert!(validate_external_url("").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///C:/Windows/System32/cmd.exe").is_err());
        assert!(validate_external_url("https://example.com/\nfoo").is_err());
    }
}
