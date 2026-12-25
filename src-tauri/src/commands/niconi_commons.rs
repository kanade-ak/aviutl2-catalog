use serde::{Deserialize, Serialize};
use std::fs;

#[derive(Debug, Deserialize, Serialize)]
pub struct NiconiCommonsExportInput {
    #[serde(rename = "schemaVersion")]
    schema_version: u8,
    #[serde(rename = "generatedAt")]
    generated_at: String,
    ids: Vec<String>,
    packages: Vec<NiconiCommonsExportPackageInput>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct NiconiCommonsExportPackageInput {
    #[serde(rename = "packageId")]
    package_id: String,
    name: String,
    #[serde(rename = "niconiCommonsId")]
    niconi_commons_id: String,
}

#[tauri::command]
pub fn write_niconi_commons_ids(
    payload: NiconiCommonsExportInput,
    expected_profile_id: Option<String>,
) -> Result<(), String> {
    crate::paths::ensure_profile_matches(expected_profile_id.as_deref())?;
    let dirs = crate::paths::dirs();
    // dirs 取得後に環境切替が割り込んでいないか再確認する
    crate::paths::ensure_profile_matches(expected_profile_id.as_deref())?;
    fs::create_dir_all(&dirs.aviutl2_data).map_err(|e| e.to_string())?;
    let path = dirs.aviutl2_data.join("catalog-niconi-commons-id.json");
    let json = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    crate::paths::atomic_write_bytes(&path, format!("{json}\n").as_bytes()).map_err(|e| e.to_string())
}
