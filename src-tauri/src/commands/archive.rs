use std::fs::{self, File, FileTimes, OpenOptions};
use std::io::{self, BufWriter, Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use encoding_rs::SHIFT_JIS;
use memchr::memmem::Finder;
use memmap2::MmapOptions;
use percent_encoding::percent_decode_str;
use serde::Serialize;
use sevenz_rust2::{ArchiveReader, Password, decompress_with_extract_fn_and_password};
use url::Url;
use walkdir::WalkDir;
use xxhash_rust::xxh3::Xxh3;
use zip::read::ZipArchive;

use crate::commands::download::{filename_from_content_disposition, sanitize_filename};

const MAX_INSPECT_URL_BYTES: u64 = 512 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 10_000;
static INSPECT_TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);
#[cfg(test)]
const DEFAULT_MAX_ARCHIVE_EXTRACTED_BYTES: u64 = crate::paths::DEFAULT_MAX_EXTRACT_SIZE_MB * 1024 * 1024;

fn format_extract_limit(max_total_bytes: u64) -> String {
    let mb = max_total_bytes / (1024 * 1024);
    if mb > 0 {
        format!("{mb} MB ({max_total_bytes} bytes)")
    } else {
        format!("{max_total_bytes} bytes")
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipPackageEntryInfo {
    pub path: String,
    pub size: u64,
    pub xxh128: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectedPackageFile {
    pub file_name: String,
    pub is_archive: bool,
    pub entries: Vec<ZipPackageEntryInfo>,
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn decode_zip_entry_raw_name(raw_bytes: &[u8]) -> String {
    match std::str::from_utf8(raw_bytes) {
        Ok(s) => s.to_string(),
        Err(_) => {
            let (cow, _, _) = SHIFT_JIS.decode(raw_bytes);
            cow.into_owned()
        }
    }
}

#[cfg(test)]
fn decode_zip_entry_name(raw_bytes: &[u8]) -> String {
    let decoded = decode_zip_entry_raw_name(raw_bytes);
    decoded.replace('\\', "/").trim_start_matches("./").trim_start_matches('/').to_string()
}

fn sanitize_archive_entry_path(raw_name: &str) -> Result<PathBuf, String> {
    if raw_name.contains('\0') {
        return Err("Archive entry path contains NUL character".to_string());
    }
    let normalized = raw_name.replace('\\', "/");
    if normalized.starts_with('/') {
        return Err(format!("Archive entry path must not be absolute: {raw_name}"));
    }
    let mut safe_path = PathBuf::new();
    for component in Path::new(&normalized).components() {
        match component {
            Component::Normal(segment) => {
                let text = segment.to_string_lossy();
                if text.len() >= 2 && text.as_bytes()[0].is_ascii_alphabetic() && text.as_bytes()[1] == b':' {
                    return Err(format!("Archive entry path must not contain drive prefix: {raw_name}"));
                }
                safe_path.push(segment);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Archive entry path escapes destination directory: {raw_name}"));
            }
        }
    }
    if safe_path.as_os_str().is_empty() {
        return Err(format!("Archive entry path is empty: {raw_name}"));
    }
    Ok(safe_path)
}

fn ensure_path_within_dest(dest_root: &Path, candidate: &Path) -> Result<(), String> {
    let canonical_root = fs::canonicalize(dest_root).map_err(|e| format!("canonicalize dest error: {e}"))?;
    let mut existing = candidate.to_path_buf();
    while !existing.exists() {
        let Some(parent) = existing.parent() else {
            break;
        };
        existing = parent.to_path_buf();
    }
    let canonical_existing = fs::canonicalize(&existing).map_err(|e| format!("canonicalize target error: {e}"))?;
    if !canonical_existing.starts_with(&canonical_root) {
        return Err(format!("Archive entry resolves outside destination directory: {}", candidate.display()));
    }
    Ok(())
}

fn copy_with_size_limit<R: Read + ?Sized, W: Write>(reader: &mut R, writer: &mut W, total_written: &mut u64, max_total_bytes: u64) -> io::Result<u64> {
    let mut buf = [0u8; 64 * 1024];
    let mut entry_written: u64 = 0;
    loop {
        let read = reader.read(&mut buf)?;
        if read == 0 {
            break;
        }
        let next_total = total_written
            .checked_add(read as u64)
            .ok_or_else(|| io::Error::other("Archive extracted size overflow"))?;
        if next_total > max_total_bytes {
            return Err(io::Error::other(format!(
                "Archive extracted size exceeds limit ({})",
                format_extract_limit(max_total_bytes)
            )));
        }
        writer.write_all(&buf[..read])?;
        *total_written = next_total;
        entry_written += read as u64;
    }
    Ok(entry_written)
}

fn extract_zip_sync(zip_path: &Path, dest_dir: &Path, max_entries: usize, max_total_bytes: u64) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("open zip error: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("zip open error: {e}"))?;
    if archive.len() > max_entries {
        return Err(format!("zip entry count exceeds limit ({} > {})", archive.len(), max_entries));
    }
    fs::create_dir_all(dest_dir).map_err(|e| format!("create dest dir error: {e}"))?;
    let mut total_written: u64 = 0;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| format!("zip read error: {e}"))?;
        let raw_decoded = decode_zip_entry_raw_name(entry.name_raw());
        if entry.is_symlink() {
            return Err(format!("zip symlink entry is not permitted: {raw_decoded}"));
        }
        let is_dir_entry = entry.is_dir() || raw_decoded.ends_with('/') || raw_decoded.ends_with('\\');
        if is_dir_entry && raw_decoded.trim_matches(|c| matches!(c, '/' | '\\' | '.')).is_empty() {
            // ルート自身を指す空ディレクトリエントリのみスキップする。不正パスは下の検査で拒否する
            if !raw_decoded.contains("..") && !raw_decoded.starts_with('/') && !raw_decoded.starts_with('\\') {
                continue;
            }
        }
        let rel_path = sanitize_archive_entry_path(&raw_decoded)?;
        let out_path = dest_dir.join(&rel_path);
        ensure_path_within_dest(dest_dir, &out_path)?;
        if is_dir_entry {
            fs::create_dir_all(&out_path).map_err(|e| format!("extract mkdir error: {e}"))?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("extract mkdir error: {e}"))?;
            ensure_path_within_dest(dest_dir, parent)?;
        }
        let out_file = File::create(&out_path).map_err(|e| format!("extract create file error: {e}"))?;
        let mut writer = BufWriter::new(out_file);
        copy_with_size_limit(&mut entry, &mut writer, &mut total_written, max_total_bytes)
            .map_err(|e| format!("extract error ({}): {e}", rel_path.display()))?;
        writer.flush().map_err(|e| format!("extract flush error: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn extract_zip(app: tauri::AppHandle, zip_path: String, dest_path: String) -> Result<(), String> {
    let max_total_bytes = crate::paths::configured_max_extract_bytes(&app);
    tauri::async_runtime::spawn_blocking(move || {
        extract_zip_sync(Path::new(&zip_path), Path::new(&dest_path), MAX_ARCHIVE_ENTRIES, max_total_bytes)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
pub fn list_zip_entries(_app: tauri::AppHandle, zip_path: String) -> Result<Vec<String>, String> {
    let file = File::open(&zip_path).map_err(|e| format!("open zip error: {}", e))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("zip open error: {}", e))?;
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(format!("zip entry count exceeds limit ({} > {})", archive.len(), MAX_ARCHIVE_ENTRIES));
    }
    let mut entries = Vec::new();
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|e| format!("zip read error: {}", e))?;
        let raw_decoded = decode_zip_entry_raw_name(entry.name_raw());
        if entry.is_symlink() {
            return Err(format!("zip symlink entry is not permitted: {raw_decoded}"));
        }
        if entry.is_dir() || raw_decoded.ends_with('/') || raw_decoded.ends_with('\\') {
            continue;
        }
        let safe_rel = sanitize_archive_entry_path(&raw_decoded)?;
        let normalized = safe_rel.to_string_lossy().replace('\\', "/");
        if !normalized.is_empty() {
            entries.push(normalized);
        }
    }
    Ok(entries)
}

fn inspect_zip_package_sync(zip_path: &str, max_total_bytes: u64) -> Result<Vec<ZipPackageEntryInfo>, String> {
    let file = File::open(zip_path).map_err(|e| format!("open zip error: {}", e))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("zip open error: {}", e))?;
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(format!("zip entry count exceeds limit ({} > {})", archive.len(), MAX_ARCHIVE_ENTRIES));
    }
    let mut results = Vec::new();
    let mut total_uncompressed: u64 = 0;
    let mut buf = [0u8; 64 * 1024];
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| format!("zip read error: {}", e))?;
        let raw_decoded = decode_zip_entry_raw_name(entry.name_raw());
        if entry.is_symlink() {
            return Err(format!("zip symlink entry is not permitted: {raw_decoded}"));
        }
        if entry.is_dir() || raw_decoded.ends_with('/') || raw_decoded.ends_with('\\') {
            continue;
        }
        let safe_rel = sanitize_archive_entry_path(&raw_decoded)?;
        let path = safe_rel.to_string_lossy().replace('\\', "/");
        if path.is_empty() {
            continue;
        }
        let mut hasher = Xxh3::new();
        let mut entry_size: u64 = 0;
        loop {
            let read = entry.read(&mut buf).map_err(|e| format!("zip entry read error ({}): {}", path, e))?;
            if read == 0 {
                break;
            }
            total_uncompressed = total_uncompressed
                .checked_add(read as u64)
                .ok_or_else(|| "zip uncompressed size overflow".to_string())?;
            if total_uncompressed > max_total_bytes {
                return Err(format!("zip uncompressed size exceeds limit ({})", format_extract_limit(max_total_bytes)));
            }
            hasher.update(&buf[..read]);
            entry_size += read as u64;
        }
        let hash = format!("{:032x}", hasher.digest128());
        results.push(ZipPackageEntryInfo {
            path,
            size: entry_size,
            xxh128: hash,
        });
    }
    Ok(results)
}

#[tauri::command]
pub async fn inspect_zip_package(app: tauri::AppHandle, zip_path: String) -> Result<Vec<ZipPackageEntryInfo>, String> {
    let max_total_bytes = crate::paths::configured_max_extract_bytes(&app);
    tauri::async_runtime::spawn_blocking(move || inspect_zip_package_sync(&zip_path, max_total_bytes))
        .await
        .map_err(|e| format!("task join error: {}", e))?
}

fn compute_file_xxh128_and_size(path: &Path) -> Result<(u64, String), String> {
    let mut file = File::open(path).map_err(|e| format!("open file error: {}", e))?;
    let mut hasher = Xxh3::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total_size: u64 = 0;
    loop {
        let read = file.read(&mut buf).map_err(|e| format!("read file error: {}", e))?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
        total_size += read as u64;
    }
    Ok((total_size, format!("{:032x}", hasher.digest128())))
}

fn has_zip_magic(path: &Path) -> bool {
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let mut header = [0u8; 4];
    let Ok(read) = file.read(&mut header) else {
        return false;
    };
    read == 4 && matches!(&header, b"PK\x03\x04" | b"PK\x05\x06" | b"PK\x07\x08")
}

fn inspect_package_file_sync(path: &Path, display_name: Option<&str>, max_total_bytes: u64) -> Result<InspectedPackageFile, String> {
    if !path.is_file() {
        return Err("対象ファイルが見つかりません。".to_string());
    }
    let resolved_name = display_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| path.file_name().and_then(|s| s.to_str()).map(str::to_string))
        .unwrap_or_else(|| "download.bin".to_string());

    let lower = resolved_name.to_ascii_lowercase();
    let explicit_zip = lower.ends_with(".zip");
    let has_no_or_generic_ext = !lower.contains('.') || lower.ends_with(".bin");

    if explicit_zip {
        let entries = inspect_zip_package_sync(&path.to_string_lossy(), max_total_bytes)?;
        return Ok(InspectedPackageFile {
            file_name: resolved_name,
            is_archive: true,
            entries,
        });
    }

    if has_no_or_generic_ext && has_zip_magic(path) {
        if let Ok(entries) = inspect_zip_package_sync(&path.to_string_lossy(), max_total_bytes) {
            return Ok(InspectedPackageFile {
                file_name: resolved_name,
                is_archive: true,
                entries,
            });
        }
    }

    let (size, xxh128) = compute_file_xxh128_and_size(path)?;
    Ok(InspectedPackageFile {
        file_name: resolved_name.clone(),
        is_archive: false,
        entries: vec![ZipPackageEntryInfo {
            path: resolved_name,
            size,
            xxh128,
        }],
    })
}

#[tauri::command]
pub async fn inspect_package_file(app: tauri::AppHandle, file_path: String) -> Result<InspectedPackageFile, String> {
    let max_total_bytes = crate::paths::configured_max_extract_bytes(&app);
    tauri::async_runtime::spawn_blocking(move || inspect_package_file_sync(Path::new(&file_path), None, max_total_bytes))
        .await
        .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
pub async fn inspect_package_url(app: tauri::AppHandle, url: String) -> Result<InspectedPackageFile, String> {
    let trimmed = url.trim().to_string();
    if !trimmed.to_ascii_lowercase().starts_with("https://") {
        return Err("https:// で始まる URL を指定してください。".to_string());
    }
    let parsed_url = Url::parse(&trimmed).map_err(|e| format!("URL の形式が不正です: {}", e))?;

    let client = reqwest::Client::builder()
        .user_agent("AviUtl2Catalog")
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("HTTP クライアントの初期化に失敗しました: {}", e))?;

    let mut current_url = parsed_url.clone();
    let mut hops = 0usize;
    let mut response = client
        .get(current_url.clone())
        .send()
        .await
        .map_err(|e| format!("URL の取得に失敗しました: {}", e))?;
    while response.status().is_redirection() {
        hops += 1;
        if hops > 10 {
            return Err("リダイレクト回数が上限を超えました。".to_string());
        }
        let Some(location) = response.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()) else {
            return Err("リダイレクト先の Location ヘッダーが見つかりません。".to_string());
        };
        let next_url = current_url
            .join(location.trim())
            .map_err(|e| format!("リダイレクト先 URL の解析に失敗しました: {}", e))?;
        if next_url.scheme() != "https" {
            return Err(format!("リダイレクト先が https:// ではないため中止しました: {}", next_url));
        }
        current_url = next_url;
        response = client
            .get(current_url.clone())
            .send()
            .await
            .map_err(|e| format!("URL の取得に失敗しました: {}", e))?;
    }

    let status = response.status();
    if !status.is_success() {
        return Err(format!("URL のダウンロードに失敗しました (HTTP {})", status));
    }
    let expected_len = response.content_length();
    if let Some(len) = expected_len {
        if len > MAX_INSPECT_URL_BYTES {
            return Err("ファイルサイズが大きすぎるため解析を中止しました (上限 512MB)。".to_string());
        }
    }

    // download_file_to_path と同一ルールでリダイレクト後の最終 URL から保存ファイル名を確定させる
    let file_name_raw = current_url
        .path_segments()
        .and_then(|mut segments| segments.rfind(|s| !s.is_empty()))
        .or_else(|| parsed_url.path_segments().and_then(|mut segments| segments.rfind(|s| !s.is_empty())))
        .map(|s| s.to_string())
        .unwrap_or_else(|| "download.bin".to_string());
    let url_file_name = sanitize_filename(&percent_decode_str(&file_name_raw).decode_utf8_lossy());
    let final_name = filename_from_content_disposition(response.headers()).unwrap_or(url_file_name);
    let unique_nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let seq = INSPECT_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp_path = std::env::temp_dir().join(format!("aviutl2_inspect_{}_{}_{}.tmp", std::process::id(), unique_nanos, seq));
    let guard = TempFileGuard(temp_path.clone());

    {
        let mut out_file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temp_path)
            .map_err(|e| format!("一時ファイルの作成に失敗しました: {}", e))?;
        let mut total_written: u64 = 0;
        while let Some(chunk) = response.chunk().await.map_err(|e| format!("ダウンロードの読み込みに失敗しました: {}", e))? {
            total_written += chunk.len() as u64;
            if total_written > MAX_INSPECT_URL_BYTES {
                return Err("ファイルサイズが大きすぎるため解析を中止しました (上限 512MB)。".to_string());
            }
            out_file.write_all(&chunk).map_err(|e| format!("一時ファイルへの書き込みに失敗しました: {}", e))?;
        }
        if let Some(len) = expected_len
            && total_written != len
        {
            return Err(format!(
                "ダウンロードが不完全です (受信 {total_written} bytes / 期待 {len} bytes)。"
            ));
        }
        out_file.flush().map_err(|e| format!("一時ファイルのフラッシュに失敗しました: {}", e))?;
    }

    let inspect_path = temp_path.clone();
    let max_total_bytes = crate::paths::configured_max_extract_bytes(&app);
    let inspected = tauri::async_runtime::spawn_blocking(move || inspect_package_file_sync(&inspect_path, Some(&final_name), max_total_bytes))
        .await
        .map_err(|e| format!("task join error: {}", e))?;
    drop(guard);
    inspected
}

fn find_valid_7z_offset(bytes: &[u8]) -> Result<usize, String> {
    const SIGNATURE: &[u8] = b"\x37\x7A\xBC\xAF\x27\x1C";
    let mut found_any = false;
    let mut last_err = String::new();
    for offset in Finder::new(SIGNATURE).find_iter(bytes) {
        found_any = true;
        match ArchiveReader::new(Cursor::new(&bytes[offset..]), Password::empty()) {
            Ok(_) => return Ok(offset),
            Err(err) => {
                last_err = err.to_string();
            }
        }
    }
    if !found_any {
        Err("7z signature not found in SFX binary".to_string())
    } else {
        Err(format!("No valid 7z archive found at SFX signature offsets: {last_err}"))
    }
}

fn extract_7z_sfx_sync(sfx_path: &Path, dest_dir: &Path, max_entries: usize, max_total_bytes: u64) -> Result<(), String> {
    let file = File::open(sfx_path).map_err(|e| format!("open sfx error: {e}"))?;
    let mmap = unsafe { MmapOptions::new().map(&file) }.map_err(|e| format!("mmap error: {e}"))?;
    let offset = find_valid_7z_offset(&mmap)?;
    fs::create_dir_all(dest_dir).map_err(|e| format!("create dest dir error: {e}"))?;

    let mut entry_count: usize = 0;
    let mut total_written: u64 = 0;
    let dest_root = dest_dir.to_path_buf();
    let cursor = Cursor::new(&mmap[offset..]);
    decompress_with_extract_fn_and_password(cursor, &dest_root, Password::empty(), |entry, reader, _unsafe_dest| {
        entry_count += 1;
        if entry_count > max_entries {
            return Err(sevenz_rust2::Error::Other(
                format!("7z entry count exceeds limit ({max_entries})").into(),
            ));
        }
        let rel_path = sanitize_archive_entry_path(entry.name())
            .map_err(|msg| sevenz_rust2::Error::Other(msg.into()))?;
        let safe_dest = dest_root.join(&rel_path);
        ensure_path_within_dest(&dest_root, &safe_dest)
            .map_err(|msg| sevenz_rust2::Error::Other(msg.into()))?;

        if entry.is_directory() {
            if !safe_dest.exists() {
                fs::create_dir_all(&safe_dest)?;
            }
            return Ok(true);
        }

        if let Some(parent) = safe_dest.parent() {
            if !parent.exists() {
                fs::create_dir_all(parent)?;
            }
            ensure_path_within_dest(&dest_root, parent)
                .map_err(|msg| sevenz_rust2::Error::Other(msg.into()))?;
        }

        let file = File::create(&safe_dest)
            .map_err(|e| sevenz_rust2::Error::Io(e, safe_dest.to_string_lossy().into_owned().into()))?;
        if entry.size() > 0 {
            let mut writer = BufWriter::new(file);
            copy_with_size_limit(reader, &mut writer, &mut total_written, max_total_bytes)?;
            writer.flush()?;
            let file = writer.get_mut();
            let file_times = FileTimes::new()
                .set_accessed(entry.access_date().into())
                .set_modified(entry.last_modified_date().into());
            #[cfg(windows)]
            let file_times = {
                use std::os::windows::fs::FileTimesExt;
                file_times.set_created(entry.creation_date().into())
            };
            let _ = file.set_times(file_times);
        }
        Ok(true)
    })
    .map_err(|e| format!("7z decompress error: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn extract_7z_sfx(app: tauri::AppHandle, sfx_path: String, dest_path: String) -> Result<(), String> {
    let max_total_bytes = crate::paths::configured_max_extract_bytes(&app);
    tauri::async_runtime::spawn_blocking(move || {
        extract_7z_sfx_sync(Path::new(&sfx_path), Path::new(&dest_path), MAX_ARCHIVE_ENTRIES, max_total_bytes)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

fn copy_item(src: &Path, dst: &Path) -> io::Result<usize> {
    let src_meta = fs::symlink_metadata(src)?;
    if src_meta.file_type().is_symlink() {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, "Symlinks are not permitted during copy"));
    }
    let mut count = 0;
    if src_meta.file_type().is_file() {
        fs::create_dir_all(dst)?;
        let file_name = src.file_name().ok_or_else(|| io::Error::other("Failed to get file name"))?;
        let dest_path = dst.join(file_name);
        fs::copy(src, dest_path)?;
        count += 1;
        return Ok(count);
    }
    if src_meta.file_type().is_dir() {
        fs::create_dir_all(dst)?;
        for entry in WalkDir::new(src) {
            let entry = entry?;
            if entry.file_type().is_symlink() {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    format!("Symlinks are not permitted during copy: {}", entry.path().display()),
                ));
            }
            let path = entry.path();
            let rel = path.strip_prefix(src).map_err(|_| io::Error::other("Failed to calculate relative path"))?;
            let dest_path: PathBuf = dst.join(rel);
            if entry.file_type().is_dir() {
                fs::create_dir_all(&dest_path)?;
            } else {
                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::copy(path, &dest_path)?;
                count += 1;
            }
        }
        return Ok(count);
    }

    Err(io::Error::other("Source is neither a file nor a directory"))
}

#[tauri::command]
pub fn copy_item_js(src_str: String, dst_str: String) -> Result<usize, String> {
    if src_str.contains('\0') || dst_str.contains('\0') {
        return Err("copy path must not contain NUL characters".to_string());
    }
    if src_str.contains(['*', '?']) || dst_str.contains(['*', '?']) {
        return Err("copy paths must not contain wildcard characters ('*' or '?')".to_string());
    }
    let src = PathBuf::from(&src_str);
    let dst = PathBuf::from(&dst_str);
    if !src.is_absolute() || !dst.is_absolute() {
        return Err("copy paths must be absolute".to_string());
    }
    if src.components().any(|c| matches!(c, Component::ParentDir))
        || dst.components().any(|c| matches!(c, Component::ParentDir))
    {
        return Err("copy paths must not contain parent traversal ('..')".to_string());
    }
    copy_item(&src, &dst).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use xxhash_rust::xxh3::xxh3_128;
    use zip::write::SimpleFileOptions;

    #[test]
    fn rejects_unsafe_archive_entry_paths() {
        assert_eq!(sanitize_archive_entry_path("./Plugin\\sample.auf2").unwrap(), PathBuf::from("Plugin").join("sample.auf2"));
        assert!(sanitize_archive_entry_path("../escape.dll").is_err());
        assert!(sanitize_archive_entry_path("sub/../../escape.dll").is_err());
        assert!(sanitize_archive_entry_path("/etc/passwd").is_err());
        assert!(sanitize_archive_entry_path("\\Windows\\System32\\evil.dll").is_err());
        assert!(sanitize_archive_entry_path("C:\\evil.dll").is_err());
        assert!(sanitize_archive_entry_path("C:evil.dll").is_err());
        assert!(sanitize_archive_entry_path("good\0bad.dll").is_err());
        assert!(sanitize_archive_entry_path("").is_err());
    }

    #[test]
    fn enforces_zip_extraction_size_and_entry_limits() {
        let tmp_dir = std::env::temp_dir().join(format!("aviutl2_zip_limit_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).unwrap();
        let zip_path = tmp_dir.join("test.zip");
        {
            let file = File::create(&zip_path).unwrap();
            let mut writer = zip::ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            writer.start_file("a.txt", opts).unwrap();
            writer.write_all(&[b'A'; 1024]).unwrap();
            writer.start_file("b.txt", opts).unwrap();
            writer.write_all(&[b'B'; 1024]).unwrap();
            writer.finish().unwrap();
        }

        let out_over_size = tmp_dir.join("out_size");
        assert!(extract_zip_sync(&zip_path, &out_over_size, 100, 1500).is_err());

        let out_over_entries = tmp_dir.join("out_entries");
        assert!(extract_zip_sync(&zip_path, &out_over_entries, 1, 100_000).is_err());

        let out_ok = tmp_dir.join("out_ok");
        extract_zip_sync(&zip_path, &out_ok, 10, 4096).unwrap();
        assert_eq!(fs::read(out_ok.join("a.txt")).unwrap().len(), 1024);
        assert_eq!(fs::read(out_ok.join("b.txt")).unwrap().len(), 1024);

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn decodes_utf8_and_shift_jis_zip_entry_names() {
        assert_eq!(decode_zip_entry_name(b"./Plugin\\sample.auf2"), "Plugin/sample.auf2");
        let (sjis, _, _) = SHIFT_JIS.encode("プラグイン\\日本語テスト.auf2");
        assert_eq!(decode_zip_entry_name(&sjis), "プラグイン/日本語テスト.auf2");
    }

    #[test]
    fn extracts_shift_jis_and_utf8_zip_entries_and_rejects_unsafe_paths() {
        let tmp_dir = std::env::temp_dir().join(format!("aviutl2_zip_encoding_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).unwrap();

        let utf8_zip = tmp_dir.join("utf8.zip");
        {
            let file = File::create(&utf8_zip).unwrap();
            let mut writer = zip::ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            writer.start_file("Plugin/日本語UTF8.auf2", opts).unwrap();
            writer.write_all(b"utf8-payload").unwrap();
            writer.finish().unwrap();
        }
        let out_utf8 = tmp_dir.join("out_utf8");
        extract_zip_sync(&utf8_zip, &out_utf8, 100, 1024 * 1024).unwrap();
        assert_eq!(fs::read(out_utf8.join("Plugin").join("日本語UTF8.auf2")).unwrap(), b"utf8-payload");

        let sjis_zip = tmp_dir.join("sjis.zip");
        {
            let (sjis_name, _, had_errors) = SHIFT_JIS.encode("Plugin/日本語.auf2");
            assert!(!had_errors);
            let payload = b"sjis-payload";
            let crc: u32 = {
                let mut c = 0xFFFF_FFFFu32;
                for &b in payload {
                    c ^= u32::from(b);
                    for _ in 0..8 {
                        c = if c & 1 != 0 { (c >> 1) ^ 0xEDB8_8320 } else { c >> 1 };
                    }
                }
                !c
            };
            let mut raw = Vec::new();
            // Local file header (general purpose bit flag = 0 -> non-UTF8)
            raw.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
            raw.extend_from_slice(&20u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&crc.to_le_bytes());
            raw.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            raw.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            raw.extend_from_slice(&(sjis_name.len() as u16).to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&sjis_name);
            raw.extend_from_slice(payload);
            let cd_offset = raw.len() as u32;
            // Central directory header
            raw.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            raw.extend_from_slice(&20u16.to_le_bytes());
            raw.extend_from_slice(&20u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&crc.to_le_bytes());
            raw.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            raw.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            raw.extend_from_slice(&(sjis_name.len() as u16).to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u32.to_le_bytes());
            raw.extend_from_slice(&0u32.to_le_bytes());
            raw.extend_from_slice(&sjis_name);
            let cd_size = (raw.len() as u32) - cd_offset;
            // End of central directory
            raw.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            raw.extend_from_slice(&1u16.to_le_bytes());
            raw.extend_from_slice(&1u16.to_le_bytes());
            raw.extend_from_slice(&cd_size.to_le_bytes());
            raw.extend_from_slice(&cd_offset.to_le_bytes());
            raw.extend_from_slice(&0u16.to_le_bytes());
            fs::write(&sjis_zip, raw).unwrap();
        }
        let out_sjis = tmp_dir.join("out_sjis");
        extract_zip_sync(&sjis_zip, &out_sjis, 100, 1024 * 1024).unwrap();
        assert_eq!(fs::read(out_sjis.join("Plugin").join("日本語.auf2")).unwrap(), b"sjis-payload");

        for bad_name in ["../escape.auf2", "/abs/evil.auf2", "C:\\evil.auf2"] {
            let bad_zip = tmp_dir.join("bad.zip");
            let file = File::create(&bad_zip).unwrap();
            let mut writer = zip::ZipWriter::new(file);
            let opts = SimpleFileOptions::default();
            writer.start_file(bad_name, opts).unwrap();
            writer.write_all(b"evil").unwrap();
            writer.finish().unwrap();
            let out_bad = tmp_dir.join("out_bad");
            assert!(
                extract_zip_sync(&bad_zip, &out_bad, 100, 1024 * 1024).is_err(),
                "expected error for unsafe zip path {bad_name}"
            );
        }

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn inspects_zip_entries_and_computes_exact_xxh3_128() {
        let tmp_path = std::env::temp_dir().join(format!("aviutl2_inspect_zip_test_{}.zip", std::process::id()));
        {
            let file = File::create(&tmp_path).expect("create temp zip");
            let mut writer = zip::ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            writer.add_directory("MyPlugin_v1.2.3/", opts).expect("add dir");
            writer.start_file("MyPlugin_v1.2.3/Sample.auf2", opts).expect("start auf2");
            writer.write_all(b"dummy-auf2-binary-payload").expect("write auf2");
            writer.start_file("MyPlugin_v1.2.3/Script/Effect.anm2", opts).expect("start anm2");
            writer.write_all(b"-- lua effect script\nreturn 1\n").expect("write anm2");
            writer.start_file("MyPlugin_v1.2.3/README.txt", opts).expect("start readme");
            writer.write_all(b"readme content").expect("write readme");
            writer.finish().expect("finish zip");
        }

        let entries = inspect_zip_package_sync(&tmp_path.to_string_lossy(), DEFAULT_MAX_ARCHIVE_EXTRACTED_BYTES).expect("inspect zip");
        let _ = fs::remove_file(&tmp_path);

        assert_eq!(entries.len(), 3);
        let auf2 = entries.iter().find(|e| e.path == "MyPlugin_v1.2.3/Sample.auf2").expect("auf2 entry");
        assert_eq!(auf2.size, b"dummy-auf2-binary-payload".len() as u64);
        assert_eq!(auf2.xxh128, format!("{:032x}", xxh3_128(b"dummy-auf2-binary-payload")));

        let anm2 = entries.iter().find(|e| e.path == "MyPlugin_v1.2.3/Script/Effect.anm2").expect("anm2 entry");
        assert_eq!(anm2.xxh128, format!("{:032x}", xxh3_128(b"-- lua effect script\nreturn 1\n")));
    }

    #[test]
    fn inspects_single_plugin_dll_file_and_computes_exact_xxh3_128() {
        let tmp_path = std::env::temp_dir().join(format!("SampleAviReader_{}.aui2", std::process::id()));
        let payload = b"MZ\x90\x00dummy-aui2-dll-binary-contents";
        fs::write(&tmp_path, payload).expect("write single aui2");

        let inspected = inspect_package_file_sync(&tmp_path, Some("SampleAviReader.aui2"), DEFAULT_MAX_ARCHIVE_EXTRACTED_BYTES).expect("inspect single file");
        let _ = fs::remove_file(&tmp_path);

        assert!(!inspected.is_archive);
        assert_eq!(inspected.file_name, "SampleAviReader.aui2");
        assert_eq!(inspected.entries.len(), 1);
        assert_eq!(inspected.entries[0].path, "SampleAviReader.aui2");
        assert_eq!(inspected.entries[0].size, payload.len() as u64);
        assert_eq!(inspected.entries[0].xxh128, format!("{:032x}", xxh3_128(payload)));
    }
}
