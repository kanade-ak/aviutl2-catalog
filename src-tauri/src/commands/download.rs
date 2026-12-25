use percent_encoding::percent_decode_str;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use once_cell::sync::Lazy;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent, webview::PageLoadEvent};
use url::Url;

static BOOTH_PRE_LOGIN_COOKIE_SNAPSHOT: Lazy<Mutex<Option<Vec<(String, String)>>>> = Lazy::new(|| Mutex::new(None));

const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_HEADER_TIMEOUT: Duration = Duration::from_secs(60);
const DOWNLOAD_CHUNK_IDLE_TIMEOUT: Duration = Duration::from_secs(60);
const DOWNLOAD_TOTAL_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const MAX_HTML_INSPECT_BYTES: usize = 256 * 1024;
const MAX_ERROR_BODY_BYTES: usize = 64 * 1024;
const MAX_DOWNLOAD_REDIRECTS: usize = 10;
static DOWNLOAD_PART_COUNTER: AtomicU64 = AtomicU64::new(1);

fn make_download_part_path(final_path: &Path) -> PathBuf {
    let parent = final_path.parent().unwrap_or_else(|| Path::new("."));
    let file_name = final_path.file_name().and_then(|s| s.to_str()).unwrap_or("download.bin");
    let seq = DOWNLOAD_PART_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    parent.join(format!(".{file_name}.{}.{}.{}.part", std::process::id(), nanos, seq))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DownloadSourceCategory {
    GitHub,
    AviutlRoom,
    GoogleDrive,
    Booth,
    DirectUrl,
}

#[derive(Debug, Clone, Copy)]
struct DownloadPolicy {
    enforce_policy: bool,
    allow_aviutl_room: bool,
    allow_direct_url: bool,
    allow_google_drive: bool,
    allow_booth: bool,
    max_download_bytes: u64,
}

impl DownloadPolicy {
    fn from_app(app: &tauri::AppHandle, skip_policy: bool) -> Self {
        let settings = crate::paths::read_settings_snapshot(app);
        Self {
            enforce_policy: !skip_policy,
            allow_aviutl_room: settings.allow_aviutl_room_downloads.unwrap_or(true),
            allow_direct_url: settings.allow_direct_url_downloads.unwrap_or(true),
            allow_google_drive: settings.allow_google_drive_downloads.unwrap_or(true),
            allow_booth: settings.allow_booth_downloads.unwrap_or(true),
            max_download_bytes: crate::paths::configured_max_download_bytes(app),
        }
    }
}

fn is_github_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "github.com"
        || lower.ends_with(".github.com")
        || lower == "githubusercontent.com"
        || lower.ends_with(".githubusercontent.com")
}

fn is_aviutl_room_host(host: &str) -> bool {
    host.eq_ignore_ascii_case("spring-fragrance.mints.ne.jp")
}

fn is_google_drive_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "drive.google.com"
        || lower == "docs.google.com"
        || lower == "drive.usercontent.google.com"
        || lower.ends_with(".googleusercontent.com")
}

fn is_booth_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "booth.pm" || lower.ends_with(".booth.pm") || lower == "booth.pximg.net"
}

fn is_booth_cookie_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "booth.pm" || lower.ends_with(".booth.pm")
}

fn classify_download_url(url: &Url) -> DownloadSourceCategory {
    let host = url.host_str().unwrap_or("");
    if is_github_host(host) {
        DownloadSourceCategory::GitHub
    } else if is_aviutl_room_host(host) {
        DownloadSourceCategory::AviutlRoom
    } else if is_google_drive_host(host) {
        DownloadSourceCategory::GoogleDrive
    } else if is_booth_host(host) {
        DownloadSourceCategory::Booth
    } else {
        DownloadSourceCategory::DirectUrl
    }
}

fn validate_download_hop_url(url: &Url, policy: &DownloadPolicy) -> Result<(), String> {
    if url.scheme() != "https" {
        return Err(format!("Only https:// is permitted (blocked hop: {})", url));
    }
    if !policy.enforce_policy {
        return Ok(());
    }
    let category = classify_download_url(url);
    let allowed = match category {
        DownloadSourceCategory::GitHub => true,
        DownloadSourceCategory::AviutlRoom => policy.allow_aviutl_room,
        DownloadSourceCategory::GoogleDrive => policy.allow_google_drive,
        DownloadSourceCategory::Booth => policy.allow_booth,
        DownloadSourceCategory::DirectUrl => policy.allow_direct_url,
    };
    if !allowed {
        let host = url.host_str().unwrap_or("unknown");
        return Err(format!(
            "Download source policy blocked {:?} host '{}' ({})",
            category, host, url
        ));
    }
    Ok(())
}

fn build_download_client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .user_agent("AviUtl2Catalog")
        .connect_timeout(DOWNLOAD_CONNECT_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
}

async fn send_get_with_checked_redirects<F>(
    client: &reqwest::Client,
    initial_url: Url,
    policy: &DownloadPolicy,
    booth_mode: bool,
    mut attach_headers: F,
) -> Result<(reqwest::Response, Url), String>
where
    F: FnMut(&Url, reqwest::RequestBuilder) -> reqwest::RequestBuilder,
{
    let mut current_url = initial_url;
    for hop in 0..=MAX_DOWNLOAD_REDIRECTS {
        if booth_mode && is_booth_auth_redirect_target(&current_url) {
            return Err("AUTH_REQUIRED".to_string());
        }
        validate_download_hop_url(&current_url, policy)?;

        let req = attach_headers(&current_url, client.get(current_url.clone()));
        let response = tokio::time::timeout(DOWNLOAD_HEADER_TIMEOUT, req.send())
            .await
            .map_err(|_| "network error: request timed out".to_string())?
            .map_err(|e| format!("network error: {e}"))?;

        if response.status().is_redirection() {
            if hop == MAX_DOWNLOAD_REDIRECTS {
                return Err(format!("too many redirects (exceeded {MAX_DOWNLOAD_REDIRECTS})"));
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .ok_or_else(|| "redirect response missing Location header".to_string())?;
            let next_url = current_url
                .join(location)
                .map_err(|e| format!("invalid redirect Location '{}': {e}", location))?;
            current_url = next_url;
            continue;
        }

        return Ok((response, current_url));
    }
    Err(format!("too many redirects (exceeded {MAX_DOWNLOAD_REDIRECTS})"))
}

fn is_booth_auth_redirect_target(url: &Url) -> bool {
    if is_booth_login_url(url) {
        return true;
    }
    url.host_str()
        .is_some_and(|host| host.eq_ignore_ascii_case("accounts.pixiv.net") || host.ends_with(".pixiv.net"))
}

fn remaining_total_budget(started_at: Instant) -> Option<Duration> {
    DOWNLOAD_TOTAL_TIMEOUT.checked_sub(started_at.elapsed())
}

fn next_chunk_timeout(started_at: Instant) -> Option<Duration> {
    remaining_total_budget(started_at).map(|rem| rem.min(DOWNLOAD_CHUNK_IDLE_TIMEOUT))
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len().min(1024));
    let mut in_tag = false;
    let mut last_space = true;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                if !last_space {
                    out.push(' ');
                    last_space = true;
                }
            }
            c if !in_tag => {
                if c.is_whitespace() {
                    if !last_space {
                        out.push(' ');
                        last_space = true;
                    }
                } else {
                    out.push(c);
                    last_space = false;
                }
            }
            _ => {}
        }
        if out.len() >= 1024 {
            break;
        }
    }
    decode_html_entities(out.trim())
}

fn extract_html_tag_inner_text(html: &str, tag_name: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open_needle = format!("<{}", tag_name.to_ascii_lowercase());
    let close_needle = format!("</{}>", tag_name.to_ascii_lowercase());
    let start = lower.find(&open_needle)?;
    let open_end = html[start..].find('>')? + start + 1;
    let close_start = lower[open_end..].find(&close_needle)? + open_end;
    let text = strip_html_tags(&html[open_end..close_start]);
    (!text.is_empty()).then_some(text)
}

fn extract_html_error_summary(html: &str) -> String {
    if let Some(title) = extract_html_tag_inner_text(html, "title") {
        let trimmed: String = title.chars().take(200).collect();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    let body_src = extract_html_tag_inner_text(html, "body").unwrap_or_else(|| strip_html_tags(html));
    let summary: String = body_src.chars().take(300).collect();
    if summary.is_empty() {
        "HTML error page".to_string()
    } else {
        summary
    }
}

fn is_booth_auth_html(final_url: &Url, html: &str) -> bool {
    if is_booth_login_url(final_url) {
        return true;
    }
    if final_url
        .host_str()
        .is_some_and(|host| host.eq_ignore_ascii_case("accounts.pixiv.net") || host.ends_with(".pixiv.net"))
    {
        return true;
    }
    let lower = html.to_ascii_lowercase();
    if lower.contains("/users/sign_in")
        || lower.contains("accounts.pixiv.net/login")
        || lower.contains("sign_in_by_password")
    {
        return true;
    }
    let has_form = lower.contains("<form");
    let has_password_input = lower.contains("type=\"password\"") || lower.contains("type='password'");
    has_form && has_password_input
}

async fn read_limited_bytes(response: &mut reqwest::Response, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    let deadline = Instant::now() + DOWNLOAD_HEADER_TIMEOUT;
    while buf.len() < max_bytes {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            return Err("timed out while reading response body".to_string());
        };
        let chunk_opt = tokio::time::timeout(remaining, response.chunk())
            .await
            .map_err(|_| "timed out while reading response body".to_string())?
            .map_err(|e| e.to_string())?;
        let Some(chunk) = chunk_opt else {
            break;
        };
        let take = (max_bytes - buf.len()).min(chunk.len());
        buf.extend_from_slice(&chunk[..take]);
        if take < chunk.len() {
            break;
        }
    }
    Ok(buf)
}

async fn read_limited_html_body(response: &mut reqwest::Response, max_bytes: usize) -> Result<String, String> {
    let buf = read_limited_bytes(response, max_bytes).await?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

#[derive(thiserror::Error, Debug, serde::Serialize)]
pub enum DriveError {
    #[error("io error: {0}")]
    Io(String),
    #[error("http error: {0}")]
    Http(String),
    #[error("network error: {0}")]
    Net(String),
}

fn is_abs(p: &str) -> bool {
    let s = p.replace('\\', "/");
    s.starts_with('/') || (s.len() >= 3 && s.as_bytes()[1] == b':' && (s.as_bytes()[2] == b'/' || s.as_bytes()[2] == b'\\'))
}

fn resolve_rel_to_app_config(app: &tauri::AppHandle, p: &str) -> PathBuf {
    if is_abs(p) { PathBuf::from(p) } else { app.path().app_config_dir().unwrap_or_else(|_| std::env::temp_dir()).join(p) }
}

fn sanitize_filename_opt(name: &str) -> Option<String> {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim().trim_end_matches(|c: char| c == '.' || c.is_whitespace());
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return None;
    }
    let stem = trimmed.split('.').next().unwrap_or(trimmed).to_ascii_uppercase();
    let is_reserved = matches!(
        stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if is_reserved {
        Some(format!("_{trimmed}"))
    } else {
        Some(trimmed.to_string())
    }
}

pub(crate) fn sanitize_filename(name: &str) -> String {
    sanitize_filename_opt(name).unwrap_or_else(|| String::from("download.bin"))
}

fn split_content_disposition_params(value: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut in_quotes = false;
    let mut escaped = false;
    for (idx, ch) in value.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if in_quotes && ch == '\\' {
            escaped = true;
            continue;
        }
        if ch == '"' {
            in_quotes = !in_quotes;
            continue;
        }
        if ch == ';' && !in_quotes {
            parts.push(value[start..idx].trim());
            start = idx + ch.len_utf8();
        }
    }
    parts.push(value[start..].trim());
    parts
}

fn unquote_header_value(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        let inner = &trimmed[1..trimmed.len() - 1];
        let mut out = String::with_capacity(inner.len());
        let mut escaped = false;
        for ch in inner.chars() {
            if escaped {
                out.push(ch);
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else {
                out.push(ch);
            }
        }
        out
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn filename_from_content_disposition(headers: &reqwest::header::HeaderMap) -> Option<String> {
    let raw = headers.get(reqwest::header::CONTENT_DISPOSITION)?;
    let value = String::from_utf8_lossy(raw.as_bytes());
    let parts = split_content_disposition_params(&value);

    for part in &parts {
        let Some((key, val)) = part.split_once('=') else {
            continue;
        };
        if key.trim().eq_ignore_ascii_case("filename*") {
            let unquoted = unquote_header_value(val);
            let payload = unquoted.split_once("''").map(|(_, v)| v).unwrap_or(&unquoted);
            let decoded = percent_decode_str(payload).decode_utf8_lossy();
            if let Some(cleaned) = sanitize_filename_opt(&decoded) {
                return Some(cleaned);
            }
        }
    }

    for part in &parts {
        let Some((key, val)) = part.split_once('=') else {
            continue;
        };
        if key.trim().eq_ignore_ascii_case("filename") {
            let unquoted = unquote_header_value(val);
            if let Some(cleaned) = sanitize_filename_opt(&unquoted) {
                return Some(cleaned);
            }
        }
    }

    None
}

enum DriveBody {
    Response(reqwest::Response),
    PrefixedResponse { prefix: Vec<u8>, response: reqwest::Response },
}

struct DriveDownload {
    headers: reqwest::header::HeaderMap,
    content_length: Option<u64>,
    body: DriveBody,
}

fn decode_html_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        let Some(semi) = after.find(';') else {
            out.push('&');
            rest = after;
            continue;
        };
        let entity = &after[..semi];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ if entity.starts_with("#x") || entity.starts_with("#X") => u32::from_str_radix(&entity[2..], 16).ok().and_then(char::from_u32),
            _ if entity.starts_with('#') => entity[1..].parse::<u32>().ok().and_then(char::from_u32),
            _ => None,
        };
        if let Some(ch) = decoded {
            out.push(ch);
            rest = &after[semi + 1..];
        } else {
            out.push('&');
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

fn extract_html_attr(tag: &str, attr: &str) -> Option<String> {
    let bytes = tag.as_bytes();
    let mut i = 0usize;
    if bytes.get(i) == Some(&b'<') {
        i += 1;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/' {
            i += 1;
        }
    }
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] == b'>' {
            break;
        }
        let name_start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && !matches!(bytes[i], b'=' | b'>' | b'/') {
            i += 1;
        }
        let name = &tag[name_start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let value = if bytes.get(i) == Some(&b'=') {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if let Some(&quote @ (b'"' | b'\'')) = bytes.get(i) {
                i += 1;
                let val_start = i;
                while i < bytes.len() && bytes[i] != quote {
                    i += 1;
                }
                let raw = &tag[val_start..i];
                if i < bytes.len() {
                    i += 1;
                }
                decode_html_entities(raw)
            } else {
                let val_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                decode_html_entities(&tag[val_start..i])
            }
        } else {
            String::new()
        };
        if name.eq_ignore_ascii_case(attr) {
            return Some(value);
        }
    }
    None
}

fn collect_html_tags<'a>(html: &'a str, tag_name: &str) -> Vec<&'a str> {
    let lower = html.to_ascii_lowercase();
    let needle = format!("<{}", tag_name.to_ascii_lowercase());
    let mut tags = Vec::new();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find(&needle) {
        let start = pos + rel;
        let next_byte = lower.as_bytes().get(start + needle.len()).copied();
        if !matches!(next_byte, Some(b) if b.is_ascii_whitespace() || b == b'>' || b == b'/') {
            pos = start + needle.len();
            continue;
        }
        let Some(end_rel) = html[start..].find('>') else {
            break;
        };
        let end = start + end_rel + 1;
        tags.push(&html[start..end]);
        pos = end;
    }
    tags
}

fn extract_html_input_value(html: &str, name: &str) -> Option<String> {
    for tag in collect_html_tags(html, "input") {
        if extract_html_attr(tag, "name").is_some_and(|n| n.eq_ignore_ascii_case(name)) {
            if let Some(value) = extract_html_attr(tag, "value") {
                return Some(value);
            }
        }
    }
    None
}

fn is_allowed_drive_host(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    matches!(url.host_str(), Some("drive.google.com" | "drive.usercontent.google.com" | "docs.google.com"))
}

// 大容量ファイルで返るウイルススキャン確認HTMLから再取得用URLを組み立てる
fn build_drive_confirm_url(file_id: &str, html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("<form") {
        let form_start = pos + rel;
        let next_byte = lower.as_bytes().get(form_start + 5).copied();
        if !matches!(next_byte, Some(b) if b.is_ascii_whitespace() || b == b'>') {
            pos = form_start + 5;
            continue;
        }
        let Some(open_end_rel) = html[form_start..].find('>') else {
            break;
        };
        let open_end = form_start + open_end_rel + 1;
        let form_open_tag = &html[form_start..open_end];
        let close_pos = lower[open_end..].find("</form>").map(|i| open_end + i).unwrap_or(html.len());
        let form_body = &html[open_end..close_pos];
        pos = close_pos;

        let Some(confirm) = extract_html_input_value(form_body, "confirm") else {
            continue;
        };
        let fallback_base = Url::parse("https://drive.google.com/uc").ok()?;
        let action_raw = extract_html_attr(form_open_tag, "action").unwrap_or_default();
        let mut target_url = if action_raw.trim().is_empty() {
            fallback_base
        } else {
            fallback_base.join(action_raw.trim()).ok()?
        };
        if !is_allowed_drive_host(&target_url) {
            return None;
        }
        let mut params: Vec<(String, String)> = target_url
            .query_pairs()
            .filter(|(k, _)| !matches!(k.as_ref(), "export" | "id" | "confirm" | "uuid" | "at"))
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        params.push(("export".to_string(), "download".to_string()));
        params.push(("id".to_string(), file_id.to_string()));
        params.push(("confirm".to_string(), confirm));
        if let Some(uuid) = extract_html_input_value(form_body, "uuid") {
            params.push(("uuid".to_string(), uuid));
        }
        if let Some(at) = extract_html_input_value(form_body, "at") {
            params.push(("at".to_string(), at));
        }
        target_url.set_query(None);
        {
            let mut pairs = target_url.query_pairs_mut();
            for (k, v) in params {
                pairs.append_pair(&k, &v);
            }
        }
        return Some(target_url.to_string());
    }
    None
}

async fn drive_fetch_response(file_id: &str, policy: &DownloadPolicy) -> Result<DriveDownload, DriveError> {
    let mut url = Url::parse("https://drive.google.com/uc").map_err(|e| DriveError::Net(e.to_string()))?;
    url.query_pairs_mut().append_pair("export", "download").append_pair("id", file_id);
    let client = build_download_client().map_err(|e| DriveError::Net(format!("client build failed: {}", e)))?;

    let (mut res, _final_url) = send_get_with_checked_redirects(&client, url, policy, false, |_, req| req)
        .await
        .map_err(|e| {
            if e.contains("policy") || e.contains("Only https://") {
                DriveError::Http(e)
            } else {
                DriveError::Net(e)
            }
        })?;
    if !res.status().is_success() {
        let status = res.status();
        let text = read_limited_html_body(&mut res, MAX_ERROR_BODY_BYTES).await.unwrap_or_default();
        let summary = extract_html_error_summary(&text);
        return if summary.trim().is_empty() {
            Err(DriveError::Http(format!("{} {}", status, "failed to download file from Google Drive")))
        } else {
            Err(DriveError::Http(format!("{} {}", status, summary)))
        };
    }

    let content_type = res.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    if content_type.contains("text/html") {
        let headers = res.headers().clone();
        let content_length = res.content_length();
        let has_content_disposition = headers.get(reqwest::header::CONTENT_DISPOSITION).is_some();
        // 無制限のメモリ確保を防ぐため HTML 先頭のみ上限付きで読み込む
        let prefix = read_limited_bytes(&mut res, MAX_HTML_INSPECT_BYTES)
            .await
            .map_err(DriveError::Net)?;
        let text = String::from_utf8_lossy(&prefix);
        if let Some(confirm_url_str) = build_drive_confirm_url(file_id, &text) {
            let confirm_url = Url::parse(&confirm_url_str).map_err(|e| DriveError::Net(e.to_string()))?;
            let (mut confirmed, _confirmed_final) = send_get_with_checked_redirects(&client, confirm_url, policy, false, |_, req| req)
                .await
                .map_err(|e| {
                    if e.contains("policy") || e.contains("Only https://") {
                        DriveError::Http(e)
                    } else {
                        DriveError::Net(e)
                    }
                })?;
            if !confirmed.status().is_success() {
                let status = confirmed.status();
                let body = read_limited_html_body(&mut confirmed, MAX_ERROR_BODY_BYTES).await.unwrap_or_default();
                let summary = extract_html_error_summary(&body);
                return Err(DriveError::Http(format!("{} {}", status, summary)));
            }
            let confirmed_ct = confirmed.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
            let confirmed_cd = confirmed.headers().get(reqwest::header::CONTENT_DISPOSITION);
            if confirmed_ct.contains("text/html") && confirmed_cd.is_none() {
                let body = read_limited_html_body(&mut confirmed, MAX_HTML_INSPECT_BYTES).await.unwrap_or_default();
                let summary = extract_html_error_summary(&body);
                return Err(DriveError::Http(format!("Google Drive returned an HTML error page instead of a file: {}", summary)));
            }
            let content_length = confirmed.content_length();
            let headers = confirmed.headers().clone();
            return Ok(DriveDownload { headers, content_length, body: DriveBody::Response(confirmed) });
        }
        if !has_content_disposition {
            let summary = extract_html_error_summary(&text);
            return Err(DriveError::Http(format!("Google Drive returned an HTML error page instead of a file: {}", summary)));
        }
        // Content-Disposition 付きの通常 HTML ファイルは先読み分と残りストリームで返す
        return Ok(DriveDownload {
            headers,
            content_length,
            body: DriveBody::PrefixedResponse { prefix, response: res },
        });
    }

    let content_length = res.content_length();
    let headers = res.headers().clone();
    Ok(DriveDownload { headers, content_length, body: DriveBody::Response(res) })
}

fn is_booth_login_path(path: &str) -> bool {
    let p = path.trim_end_matches('/');
    p.starts_with("/users/sign_in") || p.starts_with("/users/sign_in_by_password") || p.starts_with("/users/password/new") || p.starts_with("/users/unlock/new")
}

fn is_booth_public_info_path(path: &str) -> bool {
    let p = path.trim_end_matches('/').to_ascii_lowercase();
    matches!(p.as_str(), "/terms" | "/privacy" | "/legal" | "/help" | "/faq" | "/support" | "/announcements")
        || p.starts_with("/terms/")
        || p.starts_with("/privacy/")
        || p.starts_with("/legal/")
        || p.starts_with("/help/")
        || p.starts_with("/announcements/")
}

fn is_pixiv_auth_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "accounts.pixiv.net" || lower.ends_with(".pixiv.net")
}

fn is_booth_login_url(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    is_booth_cookie_host(host) && is_booth_login_path(url.path())
}

fn is_booth_logged_in_url(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    is_booth_cookie_host(host) && !is_booth_login_path(url.path()) && !is_booth_public_info_path(url.path())
}

fn booth_session_cookie_fingerprint(window: &tauri::WebviewWindow) -> Option<Vec<(String, String)>> {
    let root_url = Url::parse("https://booth.pm/").ok()?;
    let cookies = window.cookies_for_url(root_url).ok()?;
    let mut session_pairs: Vec<(String, String)> = cookies
        .iter()
        .filter(|c| {
            let name = c.name().to_ascii_lowercase();
            name.contains("session")
                || name.contains("auth")
                || name.contains("token")
                || name.contains("user")
                || name.contains("login")
                || name.contains("remember")
        })
        .map(|c| (c.name().to_string(), c.value().to_string()))
        .collect();
    if session_pairs.is_empty() {
        session_pairs = cookies.iter().map(|c| (c.name().to_string(), c.value().to_string())).collect();
    }
    session_pairs.sort();
    Some(session_pairs)
}

fn has_valid_post_login_cookies(window: &tauri::WebviewWindow) -> bool {
    let Some(current) = booth_session_cookie_fingerprint(window) else {
        return false;
    };
    if current.is_empty() {
        return false;
    }
    let pre_login = BOOTH_PRE_LOGIN_COOKIE_SNAPSHOT
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    match pre_login {
        Some(stale) => current != stale,
        None => true,
    }
}

fn clear_booth_pre_login_snapshot() {
    *BOOTH_PRE_LOGIN_COOKIE_SNAPSHOT.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

fn record_booth_pre_login_snapshot(window: &tauri::WebviewWindow) {
    let snapshot = booth_session_cookie_fingerprint(window).unwrap_or_default();
    *BOOTH_PRE_LOGIN_COOKIE_SNAPSHOT.lock().unwrap_or_else(|e| e.into_inner()) = Some(snapshot);
}

#[tauri::command]
pub async fn drive_download_to_file(
    window: tauri::Window,
    file_id: String,
    dest_path: String,
    skip_policy: Option<bool>,
) -> Result<String, DriveError> {
    use std::fs::{OpenOptions, create_dir_all};
    use std::io::Write;

    let app = window.app_handle();
    let policy = DownloadPolicy::from_app(app, skip_policy.unwrap_or(false));
    let download = match drive_fetch_response(&file_id, &policy).await {
        Ok(v) => v,
        Err(e) => {
            tracing::error!("failed to fetch drive file (id={}): {}", file_id, e);
            return Err(e);
        }
    };

    let dest_abs = resolve_rel_to_app_config(app, &dest_path);
    let looks_dir = dest_path.ends_with('/') || dest_path.ends_with('\\') || dest_abs.is_dir();
    let is_placeholder = dest_abs.file_name().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("download.bin") || s == file_id).unwrap_or(true);
    let drive_name = filename_from_content_disposition(&download.headers);

    let final_dest = if looks_dir || is_placeholder {
        let drive_name = drive_name.ok_or_else(|| DriveError::Http("missing filename in Google Drive response".to_string()))?;
        if looks_dir { dest_abs.join(drive_name) } else { dest_abs.parent().map(|p| p.join(drive_name)).unwrap_or(dest_abs.clone()) }
    } else {
        dest_abs.clone()
    };
    let total_opt = download.content_length;
    if total_opt.is_some_and(|total| total > policy.max_download_bytes) {
        return Err(DriveError::Http(format!("Download exceeds configured size limit of {} bytes", policy.max_download_bytes)));
    }
    if let Some(parent) = final_dest.parent() {
        create_dir_all(parent).map_err(|e| DriveError::Io(e.to_string()))?;
    }

    // 既存ファイルを壊さないよう一時ファイルへ書き込み検証成功後のみ置換する
    let part_dest = make_download_part_path(&final_dest);
    let mut f = OpenOptions::new().create_new(true).write(true).open(&part_dest).map_err(|e| DriveError::Io(e.to_string()))?;
    let started_at = Instant::now();

    let mut read: u64 = 0;
    let write_result: Result<(), DriveError> = async {
        match download.body {
            DriveBody::Response(mut res) => {
                loop {
                    let Some(wait) = next_chunk_timeout(started_at) else {
                        return Err(DriveError::Net("Google Drive download timed out".to_string()));
                    };
                    let chunk_opt = tokio::time::timeout(wait, res.chunk())
                        .await
                        .map_err(|_| DriveError::Net("Google Drive download stalled (timed out)".to_string()))?
                        .map_err(|e| DriveError::Net(e.to_string()))?;
                    let Some(chunk) = chunk_opt else {
                        break;
                    };
                    read += chunk.len() as u64;
                    if read > policy.max_download_bytes {
                        return Err(DriveError::Net(format!("Download exceeds configured size limit of {} bytes", policy.max_download_bytes)));
                    }
                    f.write_all(&chunk).map_err(|e| DriveError::Io(e.to_string()))?;
                    let _ = window.emit("drive:progress", serde_json::json!({ "fileId": file_id, "read": read, "total": total_opt }));
                }
            }
            DriveBody::PrefixedResponse { prefix, mut response } => {
                if !prefix.is_empty() {
                    read += prefix.len() as u64;
                    if read > policy.max_download_bytes {
                        return Err(DriveError::Net(format!("Download exceeds configured size limit of {} bytes", policy.max_download_bytes)));
                    }
                    f.write_all(&prefix).map_err(|e| DriveError::Io(e.to_string()))?;
                    let _ = window.emit("drive:progress", serde_json::json!({ "fileId": file_id, "read": read, "total": total_opt }));
                }
                loop {
                    let Some(wait) = next_chunk_timeout(started_at) else {
                        return Err(DriveError::Net("Google Drive download timed out".to_string()));
                    };
                    let chunk_opt = tokio::time::timeout(wait, response.chunk())
                        .await
                        .map_err(|_| DriveError::Net("Google Drive download stalled (timed out)".to_string()))?
                        .map_err(|e| DriveError::Net(e.to_string()))?;
                    let Some(chunk) = chunk_opt else {
                        break;
                    };
                    read += chunk.len() as u64;
                    if read > policy.max_download_bytes {
                        return Err(DriveError::Net(format!("Download exceeds configured size limit of {} bytes", policy.max_download_bytes)));
                    }
                    f.write_all(&chunk).map_err(|e| DriveError::Io(e.to_string()))?;
                    let _ = window.emit("drive:progress", serde_json::json!({ "fileId": file_id, "read": read, "total": total_opt }));
                }
            }
        }
        if let Some(total) = total_opt
            && read != total
        {
            return Err(DriveError::Net(format!("Google Drive download incomplete: received {read} bytes, expected {total}")));
        }
        f.flush().map_err(|e| DriveError::Io(e.to_string()))?;
        Ok(())
    }
    .await;
    drop(f);
    if let Err(err) = write_result {
        let _ = std::fs::remove_file(&part_dest);
        return Err(err);
    }
    if let Err(err) = std::fs::rename(&part_dest, &final_dest) {
        let _ = std::fs::remove_file(&part_dest);
        return Err(DriveError::Io(err.to_string()));
    }
    let final_dest_str = final_dest.to_string_lossy().to_string();
    let _ = window.emit("drive:done", serde_json::json!({ "fileId": file_id, "path": final_dest_str }));
    Ok(final_dest_str)
}

#[tauri::command]
pub async fn download_file_to_path(
    window: tauri::Window,
    url: String,
    dest_path: String,
    task_id: Option<String>,
    skip_policy: Option<bool>,
) -> Result<String, String> {
    use std::fs::{OpenOptions, create_dir_all};
    use std::io::Write;

    if !url.trim_start().to_ascii_lowercase().starts_with("https://") {
        return Err("Only https:// is permitted".to_string());
    }
    if dest_path.trim().is_empty() {
        return Err("dest_path must not be empty".to_string());
    }

    let app = window.app_handle();
    let policy = DownloadPolicy::from_app(app, skip_policy.unwrap_or(false));
    let task_id = task_id.unwrap_or_else(|| format!("download-{}", chrono::Utc::now().timestamp_micros()));
    let dest_dir = resolve_rel_to_app_config(app, &dest_path);
    if let Err(e) = create_dir_all(&dest_dir) {
        let msg = format!("failed to prepare destination directory: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        return Err(msg);
    }

    let parsed_url = Url::parse(&url).map_err(|e| {
        let msg = format!("invalid url: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        msg
    })?;
    let client = build_download_client().map_err(|e| {
        let msg = format!("failed to build http client: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        msg
    })?;

    let (mut response, final_url) = send_get_with_checked_redirects(&client, parsed_url.clone(), &policy, false, |_, req| req)
        .await
        .map_err(|msg| {
            let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
            tracing::error!("download failed (url={}): {}", url, msg);
            msg
        })?;

    let file_name_raw = final_url
        .path_segments()
        .and_then(|mut segments| segments.rfind(|s| !s.is_empty()))
        .or_else(|| parsed_url.path_segments().and_then(|mut segments| segments.rfind(|s| !s.is_empty())))
        .map(|s| s.to_string())
        .unwrap_or_else(|| "download.bin".to_string());
    let url_file_name = sanitize_filename(&percent_decode_str(&file_name_raw).decode_utf8_lossy());

    let status = response.status();
    if !status.is_success() {
        let text = read_limited_html_body(&mut response, MAX_ERROR_BODY_BYTES).await.unwrap_or_default();
        let body_snippet: String = text.chars().take(500).collect();
        let msg = if body_snippet.is_empty() { format!("HTTP error: {}", status) } else { format!("HTTP error: {}: {}", status, body_snippet) };
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("download failed (url={}): {}", url, msg);
        return Err(msg);
    }

    let final_name = filename_from_content_disposition(response.headers()).unwrap_or(url_file_name);
    let final_path = dest_dir.join(final_name);

    let total_opt = response.content_length();
    if total_opt.is_some_and(|total| total > policy.max_download_bytes) {
        let msg = format!("Download exceeds configured size limit of {} bytes", policy.max_download_bytes);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        return Err(msg);
    }
    let part_path = make_download_part_path(&final_path);
    let mut file = OpenOptions::new().create_new(true).write(true).open(&part_path).map_err(|e| {
        let msg = format!("failed to open destination file: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("download failed (url={}): {}", url, msg);
        msg
    })?;

    let started_at = Instant::now();
    let mut written: u64 = 0;
    let stream_result: Result<(), String> = async {
        loop {
            let Some(wait) = next_chunk_timeout(started_at) else {
                return Err("download timed out".to_string());
            };
            let chunk_opt = tokio::time::timeout(wait, response.chunk())
                .await
                .map_err(|_| "read error: download stalled (timed out)".to_string())?
                .map_err(|e| format!("read error: {}", e))?;
            let Some(chunk) = chunk_opt else {
                break;
            };
            written += chunk.len() as u64;
            if written > policy.max_download_bytes {
                return Err(format!("Download exceeds configured size limit of {} bytes", policy.max_download_bytes));
            }
            file.write_all(&chunk).map_err(|e| format!("write error: {}", e))?;
            let _ = window.emit(
                "download:progress",
                serde_json::json!({
                    "taskId": task_id,
                    "read": written,
                    "total": total_opt,
                }),
            );
        }
        if let Some(total) = total_opt
            && written != total
        {
            return Err(format!("download incomplete: received {written} bytes, expected {total}"));
        }
        file.flush().map_err(|e| format!("write error: {}", e))?;
        Ok(())
    }
    .await;
    drop(file);
    if let Err(msg) = stream_result {
        let _ = std::fs::remove_file(&part_path);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("download failed (url={}): {}", url, msg);
        return Err(msg);
    }
    if let Err(e) = std::fs::rename(&part_path, &final_path) {
        let _ = std::fs::remove_file(&part_path);
        let msg = format!("failed to finalize destination file: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("download failed (url={}): {}", url, msg);
        return Err(msg);
    }

    let final_path_str = final_path.to_string_lossy().to_string();
    let _ = window.emit(
        "download:done",
        serde_json::json!({
            "taskId": task_id,
            "path": final_path_str,
        }),
    );

    Ok(final_path_str)
}

#[tauri::command]
pub async fn ensure_booth_auth_window(app: tauri::AppHandle, force_reauth: Option<bool>) -> Result<(), String> {
    let force_reauth = force_reauth.unwrap_or(false);
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let login_url = Url::parse("https://booth.pm/users/sign_in").map_err(|e| e.to_string())?;
        let data_dir = app_handle.path().app_data_dir().map_err(|e| e.to_string())?.join("booth-auth");
        let _ = std::fs::create_dir_all(&data_dir);
        if let Some(window) = app_handle.get_webview_window("booth-auth") {
            let current_url = window.url().ok();
            let on_pixiv_login = current_url
                .as_ref()
                .and_then(|u| u.host_str())
                .is_some_and(is_pixiv_auth_host);

            if force_reauth {
                record_booth_pre_login_snapshot(&window);
                if on_pixiv_login {
                    let _ = window.show();
                    let _ = window.set_focus();
                    return Ok(());
                }
                let _ = window.navigate(login_url.clone());
                let _ = window.show();
                let _ = window.set_focus();
                return Ok(());
            }

            if on_pixiv_login {
                let _ = window.show();
                let _ = window.set_focus();
                return Ok(());
            }

            if let Some(ref url) = current_url
                && is_booth_logged_in_url(url)
                && has_valid_post_login_cookies(&window)
            {
                clear_booth_pre_login_snapshot();
                let _ = app_handle.emit("booth-auth:login-complete", serde_json::json!({ "url": url.as_str() }));
                let _ = window.hide();
                return Ok(());
            }

            let should_navigate = match current_url.as_ref() {
                Some(url) => {
                    let is_blank = url.as_str().eq_ignore_ascii_case("about:blank");
                    let is_booth = url.host_str().is_some_and(is_booth_cookie_host);
                    is_blank || !is_booth
                }
                None => true,
            };
            let _ = window.hide();
            if should_navigate {
                let _ = window.navigate(login_url.clone());
            }
            if let Some(ref url) = current_url
                && is_booth_login_url(url)
            {
                record_booth_pre_login_snapshot(&window);
                let _ = window.show();
                let _ = window.set_focus();
            }
            return Ok(());
        }

        if !force_reauth {
            clear_booth_pre_login_snapshot();
        }
        let app_for_event = app_handle.clone();
        let mut builder = WebviewWindowBuilder::new(&app_handle, "booth-auth", WebviewUrl::External(login_url))
            .title(crate::paths::common_message_current("backend.windowTitles.boothLogin"))
            .inner_size(900.0, 720.0)
            .resizable(true)
            .visible(false)
            .data_directory(data_dir)
            .on_page_load(move |window, payload| {
                if payload.event() != PageLoadEvent::Finished {
                    return;
                }
                let url = payload.url();
                if is_booth_logged_in_url(url) && has_valid_post_login_cookies(&window) {
                    clear_booth_pre_login_snapshot();
                    let _ = app_for_event.emit("booth-auth:login-complete", serde_json::json!({ "url": url.as_str() }));
                    let _ = window.hide();
                    return;
                }
                if is_booth_login_url(url) {
                    record_booth_pre_login_snapshot(&window);
                    let _ = window.show();
                    let _ = window.set_focus();
                } else if url.host_str().is_some_and(is_pixiv_auth_host) {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            });

        #[cfg(target_os = "windows")]
        {
            builder = builder.initialization_script(
                r#"
                window.addEventListener('keydown', (e) => {
                    if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
                        if (e.code === 'KeyP' || e.code === 'KeyJ') {
                            e.preventDefault();
                        }
                    }
                }, true);
                "#,
            );
        }

        let window = builder.build().map_err(|e| e.to_string())?;
        if force_reauth {
            record_booth_pre_login_snapshot(&window);
        }
        let app_for_close = app_handle.clone();
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
                clear_booth_pre_login_snapshot();
                let _ = app_for_close.emit("booth-auth:closed", serde_json::json!({}));
            }
        });

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn close_booth_auth_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("booth-auth") {
        let _ = window.close();
    }
    Ok(())
}

#[tauri::command]
pub async fn download_file_to_path_booth(
    window: tauri::Window,
    url: String,
    dest_path: String,
    task_id: Option<String>,
    session_window_label: Option<String>,
    skip_policy: Option<bool>,
) -> Result<String, String> {
    use reqwest::header::{CONTENT_DISPOSITION, CONTENT_TYPE, COOKIE};
    use std::fs::{OpenOptions, create_dir_all};
    use std::io::Write;

    if !url.trim_start().to_ascii_lowercase().starts_with("https://") {
        return Err("Only https:// is permitted".to_string());
    }
    if dest_path.trim().is_empty() {
        return Err("dest_path must not be empty".to_string());
    }

    let app = window.app_handle();
    let policy = DownloadPolicy::from_app(app, skip_policy.unwrap_or(false));
    let task_id = task_id.unwrap_or_else(|| format!("download-{}", chrono::Utc::now().timestamp_micros()));
    let dest_dir = resolve_rel_to_app_config(app, &dest_path);
    if let Err(e) = create_dir_all(&dest_dir) {
        let msg = format!("failed to prepare destination directory: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        return Err(msg);
    }

    let parsed_url = Url::parse(&url).map_err(|e| {
        let msg = format!("invalid url: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        msg
    })?;
    if let Err(msg) = validate_download_hop_url(&parsed_url, &policy) {
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        return Err(msg);
    }

    let session_label = session_window_label.unwrap_or_else(|| "booth-auth".to_string()).trim().to_string();
    let session_label = if session_label.is_empty() { "booth-auth".to_string() } else { session_label };
    let session_window = match app.get_webview_window(&session_label) {
        Some(w) => w,
        None => {
            let msg = "AUTH_WINDOW_MISSING".to_string();
            let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
            return Err(msg);
        }
    };

    let cookies = session_window.cookies_for_url(parsed_url.clone()).map_err(|e| {
        let msg = format!("AUTH_COOKIE_FETCH_FAILED: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        msg
    })?;
    let cookie_header = cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; ");

    let client = build_download_client().map_err(|e| {
        let msg = format!("failed to build http client: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        msg
    })?;

    let (mut response, final_url) = send_get_with_checked_redirects(&client, parsed_url.clone(), &policy, true, |hop_url, req| {
        if !cookie_header.is_empty() && hop_url.host_str().is_some_and(is_booth_cookie_host) {
            req.header(COOKIE, &cookie_header)
        } else {
            req
        }
    })
    .await
    .map_err(|msg| {
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("booth download failed (url={}): {}", url, msg);
        msg
    })?;

    let file_name_raw = final_url
        .path_segments()
        .and_then(|mut segments| segments.rfind(|s| !s.is_empty()))
        .or_else(|| parsed_url.path_segments().and_then(|mut segments| segments.rfind(|s| !s.is_empty())))
        .map(|s| s.to_string())
        .unwrap_or_else(|| "download.bin".to_string());
    let url_file_name = sanitize_filename(&percent_decode_str(&file_name_raw).decode_utf8_lossy());

    let status = response.status();
    if !status.is_success() {
        let msg = format!("HTTP_ERROR:{} {}", status.as_u16(), status);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("booth download failed (url={}): {}", url, msg);
        return Err(msg);
    }

    if is_booth_login_url(&final_url) {
        let msg = "AUTH_REQUIRED".to_string();
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        return Err(msg);
    }

    let content_type = response.headers().get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    let content_disposition = response.headers().get(CONTENT_DISPOSITION);
    if content_type.contains("text/html") && content_disposition.is_none() {
        let html = read_limited_html_body(&mut response, MAX_HTML_INSPECT_BYTES).await.unwrap_or_default();
        if is_booth_auth_html(&final_url, &html) {
            let msg = "AUTH_REQUIRED".to_string();
            let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
            return Err(msg);
        }
        let summary = extract_html_error_summary(&html);
        let msg = format!("BOOTH returned an HTML page instead of a file: {}", summary);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("booth download failed with html (url={}): {}", url, msg);
        return Err(msg);
    }

    // BOOTH のダウンロード URL は末尾が ID のみのことがあるため Content-Disposition を優先する
    let final_name = filename_from_content_disposition(response.headers()).unwrap_or(url_file_name);
    let final_path = dest_dir.join(final_name);

    let total_opt = response.content_length();
    if total_opt.is_some_and(|total| total > policy.max_download_bytes) {
        let msg = format!("Download exceeds configured size limit of {} bytes", policy.max_download_bytes);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        return Err(msg);
    }
    let part_path = make_download_part_path(&final_path);
    let mut file = OpenOptions::new().create_new(true).write(true).open(&part_path).map_err(|e| {
        let msg = format!("failed to open destination file: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("booth download failed (url={}): {}", url, msg);
        msg
    })?;

    let started_at = Instant::now();
    let mut written: u64 = 0;
    let stream_result: Result<(), String> = async {
        loop {
            let Some(wait) = next_chunk_timeout(started_at) else {
                return Err("BOOTH download timed out".to_string());
            };
            let chunk_opt = tokio::time::timeout(wait, response.chunk())
                .await
                .map_err(|_| "read error: BOOTH download stalled (timed out)".to_string())?
                .map_err(|e| format!("read error: {}", e))?;
            let Some(chunk) = chunk_opt else {
                break;
            };
            written += chunk.len() as u64;
            if written > policy.max_download_bytes {
                return Err(format!("Download exceeds configured size limit of {} bytes", policy.max_download_bytes));
            }
            file.write_all(&chunk).map_err(|e| format!("write error: {}", e))?;
            let _ = window.emit(
                "download:progress",
                serde_json::json!({
                    "taskId": task_id,
                    "read": written,
                    "total": total_opt,
                }),
            );
        }
        if let Some(total) = total_opt
            && written != total
        {
            return Err(format!("download incomplete: received {written} bytes, expected {total}"));
        }
        file.flush().map_err(|e| format!("write error: {}", e))?;
        Ok(())
    }
    .await;
    drop(file);
    if let Err(msg) = stream_result {
        let _ = std::fs::remove_file(&part_path);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("booth download failed (url={}): {}", url, msg);
        return Err(msg);
    }
    if let Err(e) = std::fs::rename(&part_path, &final_path) {
        let _ = std::fs::remove_file(&part_path);
        let msg = format!("failed to finalize destination file: {}", e);
        let _ = window.emit("download:error", serde_json::json!({ "taskId": task_id, "message": msg }));
        tracing::error!("booth download failed (url={}): {}", url, msg);
        return Err(msg);
    }

    let final_path_str = final_path.to_string_lossy().to_string();
    let _ = window.emit(
        "download:done",
        serde_json::json!({
            "taskId": task_id,
            "path": final_path_str,
        }),
    );

    Ok(final_path_str)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_html_error_summary_from_title_or_body() {
        let html = "<html><head><title>Google Drive - Quota exceeded</title></head><body>Sorry, you can't view or download this file at this time.</body></html>";
        assert_eq!(extract_html_error_summary(html), "Google Drive - Quota exceeded");

        let no_title = "<html><body><h1>Access Denied</h1><p>Permission required</p></body></html>";
        assert!(extract_html_error_summary(no_title).contains("Access Denied"));
    }

    #[test]
    fn distinguishes_booth_auth_html_from_error_pages() {
        let download_url = Url::parse("https://booth.pm/downloadables/12345").unwrap();
        let login_url = Url::parse("https://booth.pm/users/sign_in").unwrap();
        let pixiv_url = Url::parse("https://accounts.pixiv.net/login").unwrap();

        assert!(is_booth_auth_html(&login_url, "<html><body>Sign in</body></html>"));
        assert!(is_booth_auth_html(&pixiv_url, "<html><body>pixiv</body></html>"));
        assert!(is_booth_auth_html(
            &download_url,
            r#"<html><body><a href="/users/sign_in">Login</a></body></html>"#
        ));
        assert!(!is_booth_auth_html(
            &download_url,
            "<html><head><title>404 Not Found - BOOTH</title></head><body>Item not found.</body></html>"
        ));
    }

    #[test]
    fn enforces_https_and_source_policy_on_redirect_hops() {
        let github_only = DownloadPolicy {
            enforce_policy: true,
            allow_aviutl_room: false,
            allow_direct_url: false,
            allow_google_drive: false,
            allow_booth: false,
            max_download_bytes: 1024 * 1024,
        };
        assert!(validate_download_hop_url(&Url::parse("https://github.com/a/b/releases/download/v1/x.zip").unwrap(), &github_only).is_ok());
        assert!(validate_download_hop_url(&Url::parse("https://objects.githubusercontent.com/bucket/x.zip").unwrap(), &github_only).is_ok());
        assert!(validate_download_hop_url(&Url::parse("http://github.com/a/b").unwrap(), &github_only).is_err());
        assert!(validate_download_hop_url(&Url::parse("https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_setup.exe").unwrap(), &github_only).is_err());
        assert!(validate_download_hop_url(&Url::parse("https://example.com/evil.zip").unwrap(), &github_only).is_err());
        assert!(validate_download_hop_url(&Url::parse("https://drive.usercontent.google.com/download").unwrap(), &github_only).is_err());
        assert!(validate_download_hop_url(&Url::parse("https://booth.pximg.net/file.zip").unwrap(), &github_only).is_err());

        let aviutl_room_only = DownloadPolicy {
            enforce_policy: true,
            allow_aviutl_room: true,
            allow_direct_url: false,
            allow_google_drive: false,
            allow_booth: false,
            max_download_bytes: 1024 * 1024,
        };
        assert!(validate_download_hop_url(&Url::parse("https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_setup.exe").unwrap(), &aviutl_room_only).is_ok());
        assert!(validate_download_hop_url(&Url::parse("https://example.com/x.zip").unwrap(), &aviutl_room_only).is_err());

        let direct_only = DownloadPolicy {
            enforce_policy: true,
            allow_aviutl_room: false,
            allow_direct_url: true,
            allow_google_drive: false,
            allow_booth: false,
            max_download_bytes: 1024 * 1024,
        };
        assert!(validate_download_hop_url(&Url::parse("https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_setup.exe").unwrap(), &direct_only).is_err());
        assert!(validate_download_hop_url(&Url::parse("https://example.com/x.zip").unwrap(), &direct_only).is_ok());

        let drive_enabled = DownloadPolicy {
            enforce_policy: true,
            allow_aviutl_room: false,
            allow_direct_url: false,
            allow_google_drive: true,
            allow_booth: false,
            max_download_bytes: 1024 * 1024,
        };
        assert!(validate_download_hop_url(&Url::parse("https://drive.usercontent.google.com/download").unwrap(), &drive_enabled).is_ok());
        assert!(validate_download_hop_url(&Url::parse("https://example.com/x.zip").unwrap(), &drive_enabled).is_err());

        let skip_policy = DownloadPolicy {
            enforce_policy: false,
            allow_aviutl_room: false,
            allow_direct_url: false,
            allow_google_drive: false,
            allow_booth: false,
            max_download_bytes: 1024 * 1024,
        };
        assert!(validate_download_hop_url(&Url::parse("https://example.com/x.zip").unwrap(), &skip_policy).is_ok());
        assert!(validate_download_hop_url(&Url::parse("http://example.com/x.zip").unwrap(), &skip_policy).is_err());
    }
}
