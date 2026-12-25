use std::{
    collections::{HashMap, HashSet},
    ffi::c_void,
    fs,
    path::{Path, PathBuf},
    ptr,
    sync::Mutex,
};

use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use windows::{
    Win32::{
        Foundation::RPC_E_CHANGED_MODE,
        System::Com::{
            CLSCTX_INPROC_SERVER, CLSIDFromProgID, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
        },
        UI::Input::Ime::{
            FELANG_CMODE_HIRAGANAOUT, FELANG_CMODE_NOINVISIBLECHAR, FELANG_REQ_REV, IFELanguage, MORRSLT, WDD,
        },
    },
    core::{PCWSTR, w},
};

const READING_CACHE_VERSION: u32 = 1;
const READING_CACHE_REL_PATH: &str = "catalog/reading-cache-v1.json";
const MAX_READING_CACHE_ENTRIES: usize = 10_000;
const MAX_INPUT_TEXTS_PER_CALL: usize = 5_000;
/// MS-IME の GetJMorphResult は約 100 文字付近でエラー (0x33) になるため安全マージンを取って分割する
const MAX_CHUNK_UTF16: usize = 72;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingSpan {
    /// 元文字列上の UTF-16 開始位置
    pub orig_start: u32,
    /// 元文字列上の UTF-16 排他終了位置
    pub orig_end: u32,
    /// reading 上の UTF-16 開始位置
    pub read_start: u32,
    /// reading 上の UTF-16 排他終了位置
    pub read_end: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JapaneseReadingResult {
    pub reading: String,
    pub spans: Vec<ReadingSpan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingCacheFile {
    version: u32,
    entries: HashMap<String, JapaneseReadingResult>,
}

impl Default for ReadingCacheFile {
    fn default() -> Self {
        Self {
            version: READING_CACHE_VERSION,
            entries: HashMap::new(),
        }
    }
}

static READING_CACHE_STATE: Lazy<Mutex<Option<(PathBuf, ReadingCacheFile)>>> = Lazy::new(|| Mutex::new(None));
static READING_CACHE_SAVE_LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));

fn contains_kanji(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(
            c as u32,
            0x3400..=0x4DBF
                | 0x4E00..=0x9FFF
                | 0xF900..=0xFAFF
                | 0x20000..=0x2FA1F
                | 0x3005
                | 0x3006
                | 0x30F5
                | 0x30F6
        )
    })
}

fn is_high_surrogate(unit: u16) -> bool {
    (0xD800..=0xDBFF).contains(&unit)
}

fn is_chunk_break_unit(unit: u16) -> bool {
    matches!(
        unit,
        0x000A // \n
        | 0x000D // \r
        | 0x0020 // ' '
        | 0x0009 // \t
        | 0x3000 // 全角スペース
        | 0x3001 // 読点
        | 0x3002 // 句点
        | 0xFF0C // 全角カンマ
        | 0xFF0E // 全角ピリオド
        | 0x002C // ,
        | 0x002E // .
        | 0xFF09 // 全角右括弧
        | 0x0029 // )
        | 0x3011 // 全角右隅付き括弧
        | 0x300D // 全角右引用符
        | 0xFF3D // 全角右角括弧
        | 0x005D // ]
        | 0x002F // /
        | 0x30FB // 中黒
    )
}

/// UTF-16 コード単位スライスを `max_len` 以下のチャンク範囲 `[start, end)` に分割する。
/// サロゲートペアを分断せず可能な限り句読点と空白境界で切る。
fn split_utf16_chunks(units: &[u16], max_len: usize) -> Vec<(usize, usize)> {
    if units.is_empty() {
        return Vec::new();
    }
    let limit = max_len.max(2);
    let mut chunks = Vec::new();
    let mut start = 0usize;
    let total = units.len();

    while start < total {
        let remaining = total - start;
        if remaining <= limit {
            chunks.push((start, total));
            break;
        }
        let mut end = start + limit;
        // 末尾が高サロゲート単体にならないよう手前へ寄せる
        if end < total && is_high_surrogate(units[end - 1]) {
            end -= 1;
        }
        // チャンク後半 (半分より後ろ) に区切り文字があればそこで切る
        let min_preferred = start + (limit / 2);
        let mut split_at = end;
        for idx in (min_preferred..end).rev() {
            if is_chunk_break_unit(units[idx]) {
                split_at = idx + 1;
                break;
            }
        }
        if split_at <= start {
            split_at = end.max(start + 1);
        }
        chunks.push((start, split_at));
        start = split_at;
    }

    chunks
}

struct ComStaGuard {
    should_uninit: bool,
}

impl ComStaGuard {
    fn init() -> Result<Self, windows::core::Error> {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        if hr.is_ok() {
            Ok(Self { should_uninit: true })
        } else if hr == RPC_E_CHANGED_MODE {
            Err(windows::core::Error::from(hr))
        } else {
            Err(windows::core::Error::from(hr))
        }
    }
}

impl Drop for ComStaGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            unsafe {
                CoUninitialize();
            }
        }
    }
}

struct OpenedFeLanguage {
    fe: IFELanguage,
}

impl OpenedFeLanguage {
    fn open() -> Result<Self, String> {
        let clsid = unsafe { CLSIDFromProgID(w!("MSIME.Japan")) }
            .map_err(|e| format!("CLSIDFromProgID(MSIME.Japan) failed: {e}"))?;
        let fe: IFELanguage = unsafe { CoCreateInstance(&clsid, None, CLSCTX_INPROC_SERVER) }
            .map_err(|e| format!("CoCreateInstance(IFELanguage) failed: {e}"))?;
        unsafe { fe.Open() }.map_err(|e| format!("IFELanguage::Open failed: {e}"))?;
        Ok(Self { fe })
    }

    fn resolve_chunk(&self, chunk_u16: &[u16]) -> Option<(Vec<u16>, Vec<ReadingSpan>)> {
        if chunk_u16.is_empty() {
            return Some((Vec::new(), Vec::new()));
        }
        let mut null_terminated = Vec::with_capacity(chunk_u16.len() + 1);
        null_terminated.extend_from_slice(chunk_u16);
        null_terminated.push(0);

        let mut raw_result: *mut MORRSLT = ptr::null_mut();
        let cmode = FELANG_CMODE_HIRAGANAOUT | FELANG_CMODE_NOINVISIBLECHAR;
        let hr = unsafe {
            self.fe.GetJMorphResult(
                FELANG_REQ_REV,
                cmode,
                chunk_u16.len() as i32,
                PCWSTR(null_terminated.as_ptr()),
                ptr::null_mut(),
                &mut raw_result,
            )
        };
        if hr.is_err() || raw_result.is_null() {
            return None;
        }

        struct CoTaskMemGuard(*mut c_void);
        impl Drop for CoTaskMemGuard {
            fn drop(&mut self) {
                if !self.0.is_null() {
                    unsafe {
                        CoTaskMemFree(Some(self.0));
                    }
                }
            }
        }
        let _mem_guard = CoTaskMemGuard(raw_result as *mut c_void);

        let morrslt = unsafe { ptr::read_unaligned(raw_result) };
        let out_ptr = morrslt.pwchOutput;
        let out_len = morrslt.cchOutput as usize;
        if out_ptr.0.is_null() {
            return None;
        }
        let out_u16 = unsafe { std::slice::from_raw_parts(out_ptr.0, out_len) }.to_vec();

        let wdd_ptr = morrslt.pWDD;
        let wdd_count = morrslt.cWDD;
        let mut spans = Vec::new();
        if !wdd_ptr.is_null() && wdd_count > 0 {
            let mut expected_in = 0usize;
            let mut expected_out = 0usize;
            let mut valid = true;
            for idx in 0..(wdd_count as usize) {
                let wdd: WDD = unsafe { ptr::read_unaligned(wdd_ptr.add(idx)) };
                let r_start = wdd.wDispPos as usize;
                let r_len = wdd.cchDisp as usize;
                let i_start = unsafe { wdd.Anonymous1.wReadPos } as usize;
                let i_len = unsafe { wdd.Anonymous2.cchRead } as usize;

                if i_start != expected_in
                    || r_start != expected_out
                    || i_start + i_len > chunk_u16.len()
                    || r_start + r_len > out_u16.len()
                {
                    valid = false;
                    break;
                }
                if i_len > 0 || r_len > 0 {
                    spans.push(ReadingSpan {
                        orig_start: i_start as u32,
                        orig_end: (i_start + i_len) as u32,
                        read_start: r_start as u32,
                        read_end: (r_start + r_len) as u32,
                    });
                }
                expected_in = i_start + i_len;
                expected_out = r_start + r_len;
            }
            if !valid || expected_in != chunk_u16.len() || expected_out != out_u16.len() {
                spans.clear();
            }
        }

        if spans.is_empty() && (!chunk_u16.is_empty() || !out_u16.is_empty()) {
            spans.push(ReadingSpan {
                orig_start: 0,
                orig_end: chunk_u16.len() as u32,
                read_start: 0,
                read_end: out_u16.len() as u32,
            });
        }

        Some((out_u16, spans))
    }

    fn resolve_text(&self, text: &str) -> JapaneseReadingResult {
        let input_u16: Vec<u16> = text.encode_utf16().collect();
        let chunks = split_utf16_chunks(&input_u16, MAX_CHUNK_UTF16);
        let mut combined_u16: Vec<u16> = Vec::with_capacity(input_u16.len() * 2);
        let mut combined_spans: Vec<ReadingSpan> = Vec::new();

        for (chunk_start, chunk_end) in chunks {
            let chunk_slice = &input_u16[chunk_start..chunk_end];
            let read_offset = combined_u16.len() as u32;
            let orig_offset = chunk_start as u32;

            if let Some((out_u16, spans)) = self.resolve_chunk(chunk_slice) {
                for span in spans {
                    combined_spans.push(ReadingSpan {
                        orig_start: orig_offset + span.orig_start,
                        orig_end: orig_offset + span.orig_end,
                        read_start: read_offset + span.read_start,
                        read_end: read_offset + span.read_end,
                    });
                }
                combined_u16.extend_from_slice(&out_u16);
            } else {
                // チャンク単体が失敗しても全体は落とさず元テキスト恒等スパンへフォールバックする
                let len = chunk_slice.len() as u32;
                combined_spans.push(ReadingSpan {
                    orig_start: orig_offset,
                    orig_end: orig_offset + len,
                    read_start: read_offset,
                    read_end: read_offset + len,
                });
                combined_u16.extend_from_slice(chunk_slice);
            }
        }

        JapaneseReadingResult {
            reading: String::from_utf16_lossy(&combined_u16),
            spans: combined_spans,
        }
    }
}

impl Drop for OpenedFeLanguage {
    fn drop(&mut self) {
        unsafe {
            let _ = self.fe.Close();
        }
    }
}

fn resolve_batch_on_current_sta_thread(texts: &[String]) -> Result<HashMap<String, JapaneseReadingResult>, String> {
    let _com_guard = ComStaGuard::init().map_err(|e| format!("CoInitializeEx(STA) failed: {e}"))?;
    let engine = OpenedFeLanguage::open()?;
    let mut out = HashMap::with_capacity(texts.len());
    for text in texts {
        out.insert(text.clone(), engine.resolve_text(text));
    }
    Ok(out)
}

/// 専用 STA スレッド上で MS-IME (IFELanguage) を一括変換する。COM アパートメント状態に依存せず RPC_E_CHANGED_MODE を回避する。
pub(crate) fn resolve_japanese_readings_batch(texts: Vec<String>) -> Result<HashMap<String, JapaneseReadingResult>, String> {
    if texts.is_empty() {
        return Ok(HashMap::new());
    }
    let handle = std::thread::Builder::new()
        .name("aviutl2-ime-reading".to_string())
        .spawn(move || resolve_batch_on_current_sta_thread(&texts))
        .map_err(|e| format!("Failed to spawn STA thread for IFELanguage: {e}"))?;
    handle
        .join()
        .map_err(|_| "STA thread for IFELanguage panicked".to_string())?
}

fn reading_cache_file_path(app: &AppHandle) -> PathBuf {
    crate::app_config_dir(app).join(READING_CACHE_REL_PATH)
}

fn load_reading_cache_from_disk(path: &Path) -> ReadingCacheFile {
    let Ok(raw) = fs::read_to_string(path) else {
        return ReadingCacheFile::default();
    };
    match serde_json::from_str::<ReadingCacheFile>(&raw) {
        Ok(cache) if cache.version == READING_CACHE_VERSION => cache,
        _ => ReadingCacheFile::default(),
    }
}

fn save_reading_cache_to_disk(path: &Path, cache: &ReadingCacheFile) {
    let Ok(bytes) = serde_json::to_vec(cache) else {
        return;
    };
    if let Err(err) = crate::paths::atomic_write_bytes(path, &bytes) {
        tracing::warn!("Failed to persist Japanese reading cache '{}': {err}", path.display());
    }
}

fn prune_cache_if_needed(cache: &mut ReadingCacheFile, keep_keys: &HashSet<String>) {
    if cache.entries.len() <= MAX_READING_CACHE_ENTRIES {
        return;
    }
    let overflow = cache.entries.len() - MAX_READING_CACHE_ENTRIES;
    let removable: Vec<String> = cache
        .entries
        .keys()
        .filter(|k| !keep_keys.contains(*k))
        .take(overflow)
        .cloned()
        .collect();
    for key in removable {
        cache.entries.remove(&key);
    }
}

#[tauri::command]
pub async fn resolve_japanese_readings(
    app: AppHandle,
    texts: Vec<String>,
) -> Result<HashMap<String, JapaneseReadingResult>, String> {
    if texts.is_empty() {
        return Ok(HashMap::new());
    }

    let cache_path = reading_cache_file_path(&app);

    tauri::async_runtime::spawn_blocking(move || {
        let mut unique_targets: Vec<String> = Vec::new();
        let mut seen = HashSet::new();
        for raw in texts.into_iter().take(MAX_INPUT_TEXTS_PER_CALL) {
            if raw.is_empty() || !contains_kanji(&raw) {
                continue;
            }
            if seen.insert(raw.clone()) {
                unique_targets.push(raw);
            }
        }
        if unique_targets.is_empty() {
            return Ok(HashMap::new());
        }

        let mut resolved: HashMap<String, JapaneseReadingResult> = HashMap::with_capacity(unique_targets.len());
        let mut missing: Vec<String> = Vec::new();
        {
            let mut guard = READING_CACHE_STATE.lock().unwrap_or_else(|e| e.into_inner());
            let should_load = match guard.as_ref() {
                Some((loaded_path, _)) => loaded_path != &cache_path,
                None => true,
            };
            if should_load {
                *guard = Some((cache_path.clone(), load_reading_cache_from_disk(&cache_path)));
            }
            if let Some((_, cache)) = guard.as_ref() {
                for text in &unique_targets {
                    if let Some(hit) = cache.entries.get(text) {
                        resolved.insert(text.clone(), hit.clone());
                    } else {
                        missing.push(text.clone());
                    }
                }
            }
        }

        if missing.is_empty() {
            return Ok(resolved);
        }

        // 日本語 IME 未導入環境等では失敗しても空フォールバックで通常検索を妨げない
        let newly_resolved = match resolve_japanese_readings_batch(missing) {
            Ok(map) => map,
            Err(err) => {
                tracing::warn!("IFELanguage reading resolution unavailable (falling back to non-IME search): {err}");
                return Ok(resolved);
            }
        };

        if newly_resolved.is_empty() {
            return Ok(resolved);
        }

        // 保存ロック配下で最新スナップショットをメモリとディスクのキャッシュへ直列保存する
        {
            let _save_guard = READING_CACHE_SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let snapshot_to_save = {
                let mut guard = READING_CACHE_STATE.lock().unwrap_or_else(|e| e.into_inner());
                if let Some((_, cache)) = guard.as_mut() {
                    for (k, v) in &newly_resolved {
                        cache.entries.insert(k.clone(), v.clone());
                    }
                    prune_cache_if_needed(cache, &seen);
                    Some(cache.clone())
                } else {
                    None
                }
            };
            if let Some(snapshot) = snapshot_to_save {
                save_reading_cache_to_disk(&cache_path, &snapshot);
            }
        }

        resolved.extend(newly_resolved);
        Ok(resolved)
    })
    .await
    .map_err(|e| format!("resolve_japanese_readings task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_utf16_chunks_without_breaking_surrogates_or_exceeding_limit() {
        let text = "これは非常に長い概要テキストのテストです。😀絵文字の前後でもサロゲートペアを壊さずに区切り、100文字を超える文章でも安全にチャンク分割できることを検証します。さらに句読点の後ろで優先的に切れることも確認します。";
        let units: Vec<u16> = text.encode_utf16().collect();
        assert!(units.len() > MAX_CHUNK_UTF16);

        let chunks = split_utf16_chunks(&units, MAX_CHUNK_UTF16);
        assert!(chunks.len() >= 2);

        let mut cursor = 0usize;
        for (start, end) in &chunks {
            assert_eq!(*start, cursor);
            assert!(*end > *start);
            assert!(*end - *start <= MAX_CHUNK_UTF16);
            // 各チャンクが孤立サロゲートを含まない有効な UTF-16 として復元できること
            assert!(String::from_utf16(&units[*start..*end]).is_ok());
            cursor = *end;
        }
        assert_eq!(cursor, units.len());
    }

    #[test]
    fn resolves_japanese_readings_and_spans_with_ms_ime() {
        let inputs = vec![
            "倍速プレビュー".to_string(),
            "フォント視覚化MOD".to_string(),
            "今日と大人と一人".to_string(),
            "絵文字😀と倍速".to_string(),
            "複数のテキストや図形オブジェクトに対して、倍速プレビューや色収差、背景透過、縁取りグラデーションなどのエフェクトを一括で適用できる便利な補助プラグインです。長い文章でも途切れずに読み仮名と位置対応が最後まで連続して生成されることを確認します。".to_string(),
        ];

        let map = resolve_japanese_readings_batch(inputs.clone()).expect("MS-IME should resolve Japanese readings");

        let baisoku = map.get("倍速プレビュー").expect("missing 倍速プレビュー");
        assert_eq!(baisoku.reading, "ばいそくぷれびゅー");
        assert!(baisoku.spans.iter().any(|s| s.orig_start == 0 && s.orig_end == 2 && s.read_start == 0 && s.read_end == 4));

        let visual = map.get("フォント視覚化MOD").expect("missing フォント視覚化MOD");
        assert!(visual.reading.contains("しかくか"));

        // 全テストケースで spans が元テキストと読みの両方を連続カバーしていること
        for input in &inputs {
            let entry = map.get(input).expect("missing input");
            let orig_len = input.encode_utf16().count() as u32;
            let read_len = entry.reading.encode_utf16().count() as u32;
            let mut cur_orig = 0u32;
            let mut cur_read = 0u32;
            for span in &entry.spans {
                assert_eq!(span.orig_start, cur_orig, "orig gap for {input}");
                assert_eq!(span.read_start, cur_read, "read gap for {input}");
                assert!(span.orig_end <= orig_len);
                assert!(span.read_end <= read_len);
                cur_orig = span.orig_end;
                cur_read = span.read_end;
            }
            assert_eq!(cur_orig, orig_len, "orig total mismatch for {input}");
            assert_eq!(cur_read, read_len, "read total mismatch for {input}");
        }
    }
}
