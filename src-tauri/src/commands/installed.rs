use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledProvenance {
    pub source_id: String,
    pub installed_at_ms: u64,
}

type ProvenanceMap = HashMap<String, InstalledProvenance>;

fn provenance_path(app: &tauri::AppHandle, profile_id: &str) -> std::path::PathBuf {
    crate::app_config_dir(app).join(format!("installed-provenance-{}.json", crate::safe_profile_id_segment(profile_id)))
}

fn read_provenance(app: &tauri::AppHandle, profile_id: &str) -> Result<ProvenanceMap, String> {
    let path = provenance_path(app, profile_id);
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(HashMap::new()),
        Err(error) => return Err(format!("INSTALLED_PROVENANCE_READ_ERROR: {}: {error}", path.display())),
    };
    serde_json::from_str(&raw).map_err(|error| format!("INSTALLED_PROVENANCE_CORRUPT: {}: {error}", path.display()))
}

fn write_provenance(app: &tauri::AppHandle, profile_id: &str, map: &ProvenanceMap) {
    let path = provenance_path(app, profile_id);
    match serde_json::to_string_pretty(map) {
        Ok(json) => {
            if let Err(error) = crate::paths::atomic_write_bytes(&path, json.as_bytes()) {
                tracing::warn!("Failed to write installed provenance '{}': {error}", path.display());
            }
        }
        Err(error) => tracing::warn!("Failed to serialize installed provenance: {error}"),
    }
}

#[tauri::command]
pub fn get_installed_map_cmd(
    app: tauri::AppHandle,
    expected_profile_id: Option<String>,
) -> Result<HashMap<String, String>, String> {
    crate::read_installed_map(&app, expected_profile_id.as_deref())
}

#[tauri::command]
pub fn save_installed_map_cmd(
    app: tauri::AppHandle,
    map: HashMap<String, String>,
    expected_profile_id: Option<String>,
) -> Result<HashMap<String, String>, String> {
    crate::with_installed_lock(|| {
        let profile_id = crate::paths::ensure_profile_matches(expected_profile_id.as_deref())?;
        crate::write_installed_map_unlocked(&app, &map, &profile_id)?;
        if let Ok(mut provenance) = read_provenance(&app, &profile_id) {
            provenance.retain(|id, _| map.contains_key(id));
            write_provenance(&app, &profile_id, &provenance);
        }
        Ok(map)
    })
}

#[tauri::command]
pub fn add_installed_id_cmd(
    app: tauri::AppHandle,
    id: String,
    version: Option<String>,
    source_id: Option<String>,
    expected_profile_id: Option<String>,
) -> Result<HashMap<String, String>, String> {
    crate::with_installed_lock(|| {
        let profile_id = crate::paths::ensure_profile_matches(expected_profile_id.as_deref())?;
        let result = crate::mutate_installed_map_unlocked(&app, &profile_id, |map| {
            map.insert(id.clone(), version.unwrap_or_default());
        })?;
        if let Ok(mut provenance) = read_provenance(&app, &profile_id) {
            let installed_at_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_millis() as u64)
                .unwrap_or(0);
            provenance.insert(
                id,
                InstalledProvenance {
                    source_id: source_id.filter(|value| !value.trim().is_empty()).unwrap_or_else(|| "unknown".to_string()),
                    installed_at_ms,
                },
            );
            write_provenance(&app, &profile_id, &provenance);
        }
        Ok(result)
    })
}

#[tauri::command]
pub fn remove_installed_id_cmd(
    app: tauri::AppHandle,
    id: String,
    expected_profile_id: Option<String>,
) -> Result<HashMap<String, String>, String> {
    crate::with_installed_lock(|| {
        let profile_id = crate::paths::ensure_profile_matches(expected_profile_id.as_deref())?;
        let result = crate::mutate_installed_map_unlocked(&app, &profile_id, |map| {
            map.remove(&id);
        })?;
        if let Ok(mut provenance) = read_provenance(&app, &profile_id) {
            provenance.remove(&id);
            write_provenance(&app, &profile_id, &provenance);
        }
        Ok(result)
    })
}

#[tauri::command]
pub fn get_installed_provenance_cmd(
    app: tauri::AppHandle,
    expected_profile_id: Option<String>,
) -> Result<ProvenanceMap, String> {
    crate::with_installed_lock(|| {
        let profile_id = crate::paths::ensure_profile_matches(expected_profile_id.as_deref())?;
        read_provenance(&app, &profile_id)
    })
}
