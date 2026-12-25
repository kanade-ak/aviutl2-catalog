use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;

use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use xxhash_rust::xxh3::Xxh3;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DetectResult {
    Missing,
    Unknown,
    Detected { version: String },
}

fn xxh3_128_hex<P: AsRef<Path>>(path: P) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| format!("open/read error: {}", e))?;
    let mut hasher = Xxh3::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buf).map_err(|e| format!("open/read error: {}", e))?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(format!("{:032x}", hasher.digest128()))
}

fn hash_file_with_consistent_stat(path: &Path) -> Result<(String, Option<(u128, u64)>), String> {
    const MAX_ATTEMPTS: usize = 3;
    for _ in 0..MAX_ATTEMPTS {
        let before = stat_file(path);
        let hex = xxh3_128_hex(path)?;
        let after = stat_file(path);
        if before.is_some() && before == after {
            return Ok((hex, after));
        }
    }
    Err(format!(
        "file metadata changed during hashing after {} attempts: {}",
        MAX_ATTEMPTS,
        path.display()
    ))
}

fn is_abs(p: &str) -> bool {
    let s = p.replace('\\', "/");
    s.starts_with('/') || (s.len() >= 3 && s.as_bytes()[1] == b':' && (s.as_bytes()[2] == b'/' || s.as_bytes()[2] == b'\\'))
}

#[derive(Debug, Clone, Deserialize)]
pub struct VersionFileInput {
    #[serde(default)]
    path: String,
    #[serde(default, alias = "XXH3_128")]
    xxh128: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct VersionEntryInput {
    #[serde(default)]
    version: String,
    #[serde(default, alias = "file")]
    files: Vec<VersionFileInput>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct VersionItemInput {
    #[serde(default)]
    id: String,
    #[serde(default, alias = "version")]
    versions: Vec<VersionEntryInput>,
}

fn stat_file(path: &std::path::Path) -> Option<(u128, u64)> {
    use std::time::UNIX_EPOCH;
    let md = std::fs::metadata(path).ok()?;
    let size = md.len();
    let mtime = md.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis();
    Some((mtime, size))
}

fn sha256_file_hex<P: AsRef<Path>>(path: P) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| format!("open/read error: {}", e))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buf).map_err(|e| format!("open/read error: {}", e))?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

#[tauri::command]
pub async fn calc_xxh3_hex(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || xxh3_128_hex(path))
        .await
        .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
pub async fn calc_sha256_hex(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || sha256_file_hex(path))
        .await
        .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
pub fn expand_macros(raw_path: &str) -> String {
    let dirs = crate::paths::dirs();
    let replacements = [
        ("{appDir}", dirs.aviutl2_root.to_string_lossy()),
        ("{pluginsDir}", dirs.plugin_dir.to_string_lossy()),
        ("{scriptsDir}", dirs.script_dir.to_string_lossy()),
        ("{dataDir}", dirs.aviutl2_data.to_string_lossy()),
    ];

    let mut out = raw_path.to_owned();
    for (key, val) in replacements {
        out = out.replace(key, &val);
    }
    out
}

fn collect_unique_paths_with_expander<F>(list: &[VersionItemInput], expander: F) -> HashSet<std::path::PathBuf>
where
    F: Fn(&str) -> String,
{
    tracing::info!("Collecting unique paths for version check...");
    let mut unique_paths = HashSet::new();
    for it in list {
        for ver in &it.versions {
            for f in &ver.files {
                let raw = f.path.as_str();
                let expanded = expander(raw).replace('/', "\\");
                if !is_abs(&expanded) {
                    tracing::warn!(
                        "Skipping non-absolute version.file.path after macro expansion (package={}, version={}): {}",
                        it.id,
                        ver.version,
                        raw
                    );
                    continue;
                }
                unique_paths.insert(std::path::PathBuf::from(expanded));
            }
        }
    }
    tracing::info!("Collected {} unique paths for version check.", unique_paths.len());
    unique_paths
}

fn collect_unique_paths(_app: &tauri::AppHandle, list: &[VersionItemInput]) -> HashSet<std::path::PathBuf> {
    collect_unique_paths_with_expander(list, expand_macros)
}

struct FileHashBatch {
    hashes: HashMap<std::path::PathBuf, String>,
    failed_paths: HashSet<std::path::PathBuf>,
}

fn build_file_hash_batch(unique_paths: &HashSet<std::path::PathBuf>) -> FileHashBatch {
    tracing::info!("Hashing {} unique file paths for detection...", unique_paths.len());
    // mtime とサイズが同じでも内容は変わりうるため検出対象は常に実内容をハッシュ化する
    let mut file_hash_cache = HashMap::new();
    let mut failed_paths = HashSet::new();
    let mut to_hash = Vec::new();
    for path in unique_paths {
        match path.try_exists() {
            Ok(true) => to_hash.push(path.clone()),
            Ok(false) => continue,
            Err(error) => {
                tracing::warn!("Cannot check file during detection ({}): {}", path.display(), error);
                failed_paths.insert(path.clone());
            }
        }
    }

    // 1 ファイルの読込/ハッシュ失敗で全パッケージ検出を中断しない
    let outcomes: Vec<(std::path::PathBuf, Result<(String, Option<(u128, u64)>), String>)> = to_hash
        .into_par_iter()
        .map(|path| {
            let res = hash_file_with_consistent_stat(&path);
            (path, res)
        })
        .collect();

    for (path, outcome) in outcomes {
        match outcome {
            Ok((hex, _)) => {
                file_hash_cache.insert(path, hex);
            }
            Err(error) => {
                tracing::warn!("Skipping failed file hash during detection ({}): {}", path.display(), error);
                failed_paths.insert(path);
            }
        }
    }

    tracing::info!(
        "Hashed {} files for detection ({} failed).",
        file_hash_cache.len(),
        failed_paths.len()
    );
    FileHashBatch { hashes: file_hash_cache, failed_paths }
}

fn determine_versions_with_expander<F>(
    list: &[VersionItemInput],
    file_hash_cache: &HashMap<std::path::PathBuf, String>,
    failed_paths: &HashSet<std::path::PathBuf>,
    expander: F,
) -> HashMap<String, DetectResult>
where
    F: Fn(&str) -> String,
{
    let mut out = HashMap::new();
    tracing::info!("Detecting installed versions...");
    for it in list {
        let id = it.id.clone();
        if id.is_empty() {
            continue;
        }
        let mut detected = DetectResult::Missing;
        let mut any_present = false;
        for ver in it.versions.iter().rev() {
            if ver.files.is_empty() {
                continue;
            }
            let mut ok = true;
            for f in &ver.files {
                let raw = f.path.as_str();
                let expanded = expander(raw).replace('/', "\\");
                let key = std::path::PathBuf::from(expanded);
                // 先頭ファイルがなくても後続の残存や読み取り失敗を見落とさない。
                let found = file_hash_cache.get(&key);
                any_present |= found.is_some() || failed_paths.contains(&key);
                ok &= found.is_some_and(|hex| !hex.is_empty() && hex.eq_ignore_ascii_case(f.xxh128.trim()));
            }
            if ok {
                detected = DetectResult::Detected { version: ver.version.clone() };
                break;
            }
        }
        if matches!(detected, DetectResult::Missing) && any_present {
            detected = DetectResult::Unknown;
        }
        out.insert(id, detected);
    }
    tracing::info!("detect all done count={}", list.len());
    out
}

fn determine_versions(
    _app: &tauri::AppHandle,
    list: &[VersionItemInput],
    batch: &FileHashBatch,
) -> HashMap<String, DetectResult> {
    determine_versions_with_expander(list, &batch.hashes, &batch.failed_paths, expand_macros)
}

#[tauri::command]
pub async fn detect_versions_map(
    app: tauri::AppHandle,
    items: Vec<VersionItemInput>,
    bypass_cache: Option<bool>,
    expected_profile_id: Option<String>,
) -> Result<HashMap<String, DetectResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::paths::ensure_profile_matches(expected_profile_id.as_deref())?;
        let bypass = bypass_cache.unwrap_or(false);
        tracing::info!("detect map start count={} bypass_cache={}", items.len(), bypass);
        let unique_paths = collect_unique_paths(&app, &items);
        let batch = build_file_hash_batch(&unique_paths);
        crate::paths::ensure_profile_matches(expected_profile_id.as_deref())?;
        Ok(determine_versions(&app, &items, &batch))
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
pub async fn hash_macro_paths(paths: Vec<String>) -> Result<HashMap<String, Option<String>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let entries: Vec<(String, Option<String>)> = paths
            .into_par_iter()
            .map(|raw| {
                let trimmed = raw.trim().to_string();
                if trimmed.is_empty() {
                    return (raw, None);
                }
                let expanded = expand_macros(&trimmed).replace('/', "\\");
                if !is_abs(&expanded) {
                    return (raw, None);
                }
                let p = Path::new(&expanded);
                if !p.is_file() {
                    return (raw, None);
                }
                match xxh3_128_hex(p) {
                    Ok(hex) => (raw, Some(hex)),
                    Err(_) => (raw, None),
                }
            })
            .collect();
        Ok(entries.into_iter().collect())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use xxhash_rust::xxh3::xxh3_128;

    #[test]
    fn determines_versions_case_insensitively_for_xxh128() {
        let hash_lower = format!("{:032x}", xxh3_128(b"plugin-v1"));
        let hash_upper = hash_lower.to_ascii_uppercase();
        let file_path = std::path::PathBuf::from(r"C:\AviUtl2\data\Plugin\Test.auf2");

        let mut cache = HashMap::new();
        cache.insert(file_path.clone(), hash_lower);

        let items = vec![
            VersionItemInput {
                id: "author.case_test".to_string(),
                versions: vec![VersionEntryInput {
                    version: "v1.0.0".to_string(),
                    files: vec![VersionFileInput {
                        path: "{pluginsDir}/Test.auf2".to_string(),
                        xxh128: hash_upper,
                    }],
                }],
            },
            VersionItemInput {
                id: "author.mismatch_test".to_string(),
                versions: vec![VersionEntryInput {
                    version: "v1.0.0".to_string(),
                    files: vec![VersionFileInput {
                        path: "{pluginsDir}/Test.auf2".to_string(),
                        xxh128: "00000000000000000000000000000000".to_string(),
                    }],
                }],
            },
            VersionItemInput {
                id: "author.missing_test".to_string(),
                versions: vec![VersionEntryInput {
                    version: "v1.0.0".to_string(),
                    files: vec![VersionFileInput {
                        path: "{pluginsDir}/NotInstalled.auf2".to_string(),
                        xxh128: "11111111111111111111111111111111".to_string(),
                    }],
                }],
            },
        ];

        let empty_failed = HashSet::new();
        let detected = determine_versions_with_expander(&items, &cache, &empty_failed, |raw| {
            raw.replace("{pluginsDir}", r"C:\AviUtl2\data\Plugin")
        });

        assert!(matches!(
            detected.get("author.case_test"),
            Some(DetectResult::Detected { version }) if version == "v1.0.0"
        ));
        assert!(matches!(detected.get("author.mismatch_test"), Some(DetectResult::Unknown)));
        assert!(matches!(detected.get("author.missing_test"), Some(DetectResult::Missing)));
    }

    #[test]
    fn skips_non_absolute_paths_without_failing_entire_batch() {
        let items = vec![
            VersionItemInput {
                id: "author.bad_path".to_string(),
                versions: vec![VersionEntryInput {
                    version: "v1.0.0".to_string(),
                    files: vec![VersionFileInput {
                        path: "relative/file.auf2".to_string(),
                        xxh128: "00000000000000000000000000000000".to_string(),
                    }],
                }],
            },
            VersionItemInput {
                id: "author.good_path".to_string(),
                versions: vec![VersionEntryInput {
                    version: "v1.0.0".to_string(),
                    files: vec![VersionFileInput {
                        path: "{pluginsDir}/Good.auf2".to_string(),
                        xxh128: "11111111111111111111111111111111".to_string(),
                    }],
                }],
            },
        ];

        let unique = collect_unique_paths_with_expander(&items, |raw| {
            raw.replace("{pluginsDir}", r"C:\AviUtl2\data\Plugin")
        });
        assert_eq!(unique.len(), 1);
        assert!(unique.contains(&std::path::PathBuf::from(r"C:\AviUtl2\data\Plugin\Good.auf2")));
    }

    #[test]
    fn computes_sha256_for_download_verification() {
        let tmp = std::env::temp_dir().join(format!("aviutl2_sha256_{}.bin", std::process::id()));
        std::fs::write(&tmp, b"abc").unwrap();
        let hash = sha256_file_hex(&tmp).unwrap();
        let _ = std::fs::remove_file(&tmp);
        assert_eq!(hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn streams_file_hash_and_returns_consistent_stat() {
        let tmp = std::env::temp_dir().join(format!("aviutl2_stream_hash_{}.bin", std::process::id()));
        let payload = vec![0xABu8; 200_000];
        std::fs::write(&tmp, &payload).unwrap();
        let (hex, stat) = hash_file_with_consistent_stat(&tmp).unwrap();
        let _ = std::fs::remove_file(&tmp);
        assert_eq!(hex, format!("{:032x}", xxh3_128(&payload)));
        assert!(stat.is_some());
        assert_eq!(stat.unwrap().1, payload.len() as u64);
    }

    #[test]
    fn detects_matching_hash_when_duplicate_version_names_exist() {
        let hash_old = format!("{:032x}", xxh3_128(b"old-build"));
        let hash_new = format!("{:032x}", xxh3_128(b"new-build"));
        let file_path = std::path::PathBuf::from(r"C:\AviUtl2\data\Plugin\Dup.auf2");

        let items = vec![
            VersionItemInput {
                id: "author.republished".to_string(),
                versions: vec![
                    VersionEntryInput {
                        version: "v1.0.0".to_string(),
                        files: vec![VersionFileInput { path: "{pluginsDir}/Dup.auf2".to_string(), xxh128: hash_old.clone() }],
                    },
                    VersionEntryInput {
                        version: "v1.0.0".to_string(),
                        files: vec![VersionFileInput { path: "{pluginsDir}/Dup.auf2".to_string(), xxh128: hash_new.clone() }],
                    },
                ],
            },
            VersionItemInput {
                id: "author.identical_dup".to_string(),
                versions: vec![
                    VersionEntryInput {
                        version: "r3".to_string(),
                        files: vec![VersionFileInput { path: "{pluginsDir}/Dup.auf2".to_string(), xxh128: hash_new.clone() }],
                    },
                    VersionEntryInput {
                        version: "r3".to_string(),
                        files: vec![VersionFileInput { path: "{pluginsDir}/Dup.auf2".to_string(), xxh128: hash_new.clone() }],
                    },
                ],
            },
        ];

        let empty_failed = HashSet::new();
        let mut cache_new = HashMap::new();
        cache_new.insert(file_path.clone(), hash_new);
        let detected_new = determine_versions_with_expander(&items, &cache_new, &empty_failed, |raw| {
            raw.replace("{pluginsDir}", r"C:\AviUtl2\data\Plugin")
        });
        assert!(matches!(
            detected_new.get("author.republished"),
            Some(DetectResult::Detected { version }) if version == "v1.0.0"
        ));
        assert!(matches!(
            detected_new.get("author.identical_dup"),
            Some(DetectResult::Detected { version }) if version == "r3"
        ));

        let mut cache_old = HashMap::new();
        cache_old.insert(file_path, hash_old);
        let detected_old = determine_versions_with_expander(&items, &cache_old, &empty_failed, |raw| {
            raw.replace("{pluginsDir}", r"C:\AviUtl2\data\Plugin")
        });
        assert!(matches!(
            detected_old.get("author.republished"),
            Some(DetectResult::Detected { version }) if version == "v1.0.0"
        ));
    }

    #[test]
    fn partial_install_is_not_missing_when_the_first_file_is_absent() {
        let items = [VersionItemInput {
            id: "test.partial".into(),
            versions: vec![VersionEntryInput {
                version: "v1".into(),
                files: [r"C:\a.obj2", r"C:\b.tra2"].into_iter()
                    .map(|path| VersionFileInput { path: path.into(), xxh128: "a".repeat(32) })
                    .collect(),
            }],
        }];
        let detect = |cache: &HashMap<_, _>, failed: &HashSet<_>| {
            determine_versions_with_expander(&items, cache, failed, str::to_owned).remove("test.partial").unwrap()
        };
        let mut cache = HashMap::new();
        let empty = HashSet::new();
        assert!(matches!(detect(&cache, &empty), DetectResult::Missing));
        assert!(matches!(detect(&cache, &HashSet::from([r"C:\b.tra2".into()])), DetectResult::Unknown));
        cache.insert(r"C:\b.tra2".into(), "a".repeat(32));
        assert!(matches!(detect(&cache, &empty), DetectResult::Unknown));
        cache.insert(r"C:\a.obj2".into(), "a".repeat(32));
        assert!(matches!(detect(&cache, &empty), DetectResult::Detected { .. }));
    }

    #[test]
    fn marks_only_packages_with_failed_file_hash_as_unknown() {
        let hash_ok = format!("{:032x}", xxh3_128(b"good-plugin"));
        let ok_path = std::path::PathBuf::from(r"C:\AviUtl2\data\Plugin\Good.auf2");
        let failed_path = std::path::PathBuf::from(r"C:\AviUtl2\data\Plugin\Locked.auf2");

        let mut cache = HashMap::new();
        cache.insert(ok_path, hash_ok.clone());
        let mut failed = HashSet::new();
        failed.insert(failed_path);

        let items = vec![
            VersionItemInput {
                id: "author.good".to_string(),
                versions: vec![VersionEntryInput {
                    version: "1.0.0".to_string(),
                    files: vec![VersionFileInput { path: "{pluginsDir}/Good.auf2".to_string(), xxh128: hash_ok }],
                }],
            },
            VersionItemInput {
                id: "author.locked".to_string(),
                versions: vec![VersionEntryInput {
                    version: "1.0.0".to_string(),
                    files: vec![VersionFileInput {
                        path: "{pluginsDir}/Locked.auf2".to_string(),
                        xxh128: "0".repeat(32),
                    }],
                }],
            },
        ];

        let detected = determine_versions_with_expander(&items, &cache, &failed, |raw| {
            raw.replace("{pluginsDir}", r"C:\AviUtl2\data\Plugin")
        });
        assert!(matches!(
            detected.get("author.good"),
            Some(DetectResult::Detected { version }) if version == "1.0.0"
        ));
        assert!(matches!(detected.get("author.locked"), Some(DetectResult::Unknown)));
    }
}
