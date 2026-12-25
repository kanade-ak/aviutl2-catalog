use tauri::Manager;
use time::{UtcOffset, format_description::parse};
use tracing_subscriber::fmt::time::OffsetTime;
use tracing_subscriber::fmt::writer::MakeWriterExt;

mod commands;
mod paths;
mod zone_launcher;

fn app_config_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.path().app_config_dir().expect("Failed to get app config directory")
}

fn prune_log_file(app: &tauri::AppHandle, max_lines: usize) -> Result<(), String> {
    let file = app_config_dir(app).join("logs/app.log");
    if !file.exists() {
        return Ok(());
    }
    let text = match std::fs::read_to_string(&file) {
        Ok(t) => t,
        Err(_) => return Ok(()),
    };
    let lines: Vec<&str> = text.lines().collect();
    if lines.len() <= max_lines {
        return Ok(());
    }
    let start = lines.len() - max_lines;
    let _ = std::fs::write(&file, lines[start..].join("\n") + "\n");
    Ok(())
}

fn init_app(app: &tauri::AppHandle) -> Result<(), String> {
    prune_log_file(app, 1000)?;
    Ok(())
}

static INSTALLED_FILE_LOCK: once_cell::sync::Lazy<std::sync::Mutex<()>> = once_cell::sync::Lazy::new(|| std::sync::Mutex::new(()));

fn installed_mirror_file_path(app: &tauri::AppHandle) -> std::path::PathBuf {
    app_config_dir(app).join("installed.json")
}

pub(crate) fn safe_profile_id_segment(profile_id: &str) -> String {
    let trimmed = profile_id.trim();
    if trimmed.is_empty() {
        return "default".to_string();
    }
    let out: String = trimmed
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' })
        .collect();
    if out.is_empty() || out == "." || out == ".." {
        "default".to_string()
    } else {
        out
    }
}

fn installed_profile_file_path(app: &tauri::AppHandle, profile_id: &str) -> std::path::PathBuf {
    app_config_dir(app).join(format!("installed-{}.json", safe_profile_id_segment(profile_id)))
}

fn quarantine_corrupt_installed_file(path: &std::path::Path) -> Option<std::path::PathBuf> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("installed.json");
    let backup_path = path.with_file_name(format!("{file_name}.corrupt.{stamp}.bak"));
    match std::fs::rename(path, &backup_path) {
        Ok(()) => {
            tracing::error!("Quarantined corrupt installed map {} to {}", path.display(), backup_path.display());
            Some(backup_path)
        }
        Err(err) => {
            tracing::error!("Failed to quarantine corrupt installed map {}: {err}", path.display());
            None
        }
    }
}

fn read_installed_map_from_path_checked(
    path: &std::path::Path,
    quarantine_on_corrupt: bool,
) -> Result<Option<std::collections::HashMap<String, String>>, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(v) => v,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => {
            return Err(format!(
                "INSTALLED_MAP_READ_ERROR: failed to read '{}': {err}",
                path.display()
            ));
        }
    };
    match serde_json::from_str::<std::collections::HashMap<String, String>>(&text) {
        Ok(map) => Ok(Some(map)),
        Err(err) => {
            let quarantined = if quarantine_on_corrupt {
                quarantine_corrupt_installed_file(path)
            } else {
                None
            };
            let suffix = quarantined
                .map(|p| format!(" (quarantined to '{}')", p.display()))
                .unwrap_or_default();
            Err(format!(
                "INSTALLED_MAP_CORRUPT: failed to parse '{}': {err}{suffix}",
                path.display()
            ))
        }
    }
}

fn read_installed_map_for_profile_checked_unlocked(
    app: &tauri::AppHandle,
    profile_id: &str,
    quarantine_on_corrupt: bool,
) -> Result<std::collections::HashMap<String, String>, String> {
    let profile_path = installed_profile_file_path(app, profile_id);
    if let Some(map) = read_installed_map_from_path_checked(&profile_path, quarantine_on_corrupt)? {
        return Ok(map);
    }
    // 既存の単一環境ユーザー移行: default プロファイル初回のみ旧 installed.json を参照する
    if safe_profile_id_segment(profile_id) == "default"
        && let Some(legacy) = read_installed_map_from_path_checked(&installed_mirror_file_path(app), quarantine_on_corrupt)?
    {
        return Ok(legacy);
    }
    Ok(std::collections::HashMap::new())
}

fn write_installed_json_atomic(path: &std::path::Path, map: &std::collections::HashMap<String, String>) -> Result<(), String> {
    let json = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    paths::atomic_write_bytes(path, json.as_bytes()).map_err(|e| e.to_string())
}

fn write_installed_mirror_best_effort(app: &tauri::AppHandle, map: &std::collections::HashMap<String, String>) {
    let mirror_path = installed_mirror_file_path(app);
    if let Err(err) = write_installed_json_atomic(&mirror_path, map) {
        tracing::warn!(
            "Failed to update installed.json mirror '{}' (authoritative profile map was saved): {err}",
            mirror_path.display()
        );
    }
}

pub(crate) fn sync_active_installed_mirror(app: &tauri::AppHandle, profile_id: &str) {
    let _guard = INSTALLED_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let profile_path = installed_profile_file_path(app, profile_id);
    let mirror_path = installed_mirror_file_path(app);
    let map = match read_installed_map_from_path_checked(&profile_path, false) {
        Ok(Some(existing)) => existing,
        Ok(None) if safe_profile_id_segment(profile_id) == "default" => {
            match read_installed_map_from_path_checked(&mirror_path, false) {
                Ok(Some(legacy)) => {
                    if let Err(err) = write_installed_json_atomic(&profile_path, &legacy) {
                        tracing::warn!("Failed to migrate legacy installed.json to '{}': {err}", profile_path.display());
                    }
                    legacy
                }
                Ok(None) => std::collections::HashMap::new(),
                Err(err) => {
                    tracing::error!("Skipping mirror sync due to unreadable/corrupt legacy installed.json: {err}");
                    return;
                }
            }
        }
        Ok(None) => std::collections::HashMap::new(),
        Err(err) => {
            tracing::error!("Skipping mirror sync due to unreadable/corrupt profile installed map: {err}");
            return;
        }
    };
    write_installed_mirror_best_effort(app, &map);
}

pub(crate) fn with_installed_lock<R>(f: impl FnOnce() -> R) -> R {
    let _guard = INSTALLED_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    f()
}

pub(crate) fn write_installed_map_unlocked(
    app: &tauri::AppHandle,
    map: &std::collections::HashMap<String, String>,
    profile_id: &str,
) -> Result<(), String> {
    let profile_path = installed_profile_file_path(app, profile_id);
    write_installed_json_atomic(&profile_path, map)?;
    // UpdateChecker.aui2 互換ミラーは正本確定後に best-effort で同期する (ミラー失敗で部分コミットにしない)
    write_installed_mirror_best_effort(app, map);
    Ok(())
}

pub(crate) fn mutate_installed_map_unlocked(
    app: &tauri::AppHandle,
    profile_id: &str,
    mutator: impl FnOnce(&mut std::collections::HashMap<String, String>),
) -> Result<std::collections::HashMap<String, String>, String> {
    let mut map = read_installed_map_for_profile_checked_unlocked(app, profile_id, true)?;
    mutator(&mut map);
    write_installed_json_atomic(&installed_profile_file_path(app, profile_id), &map)?;
    write_installed_mirror_best_effort(app, &map);
    Ok(map)
}

fn read_installed_map(
    app: &tauri::AppHandle,
    expected_profile_id: Option<&str>,
) -> Result<std::collections::HashMap<String, String>, String> {
    with_installed_lock(|| {
        let profile_id = paths::ensure_profile_matches(expected_profile_id)?;
        read_installed_map_for_profile_checked_unlocked(app, &profile_id, true)
    })
}

fn init_logger(app: &tauri::AppHandle) {
    let timer = OffsetTime::new(
        UtcOffset::from_hms(9, 0, 0).expect("valid JST offset"),
        parse("[year]-[month]-[day] [hour]:[minute]:[second].[subsecond digits:3]").expect("valid log time format"),
    );

    let log_file = app_config_dir(app).join("logs/app.log");
    let opened_file = log_file
        .parent()
        .map(std::fs::create_dir_all)
        .transpose()
        .and_then(|_| std::fs::OpenOptions::new().create(true).append(true).open(&log_file));

    match opened_file {
        Ok(log_file_handle) => {
            let file_arc = std::sync::Arc::new(std::sync::Mutex::new(log_file_handle));
            struct SharedLogFileWriter(std::sync::Arc<std::sync::Mutex<std::fs::File>>);
            impl std::io::Write for SharedLogFileWriter {
                fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
                    if let Ok(mut guard) = self.0.lock() {
                        let _ = std::io::Write::write_all(&mut strip_ansi_escapes::Writer::new(&mut *guard), buf);
                    }
                    Ok(buf.len())
                }
                fn flush(&mut self) -> std::io::Result<()> {
                    if let Ok(mut guard) = self.0.lock() {
                        let _ = std::io::Write::flush(&mut *guard);
                    }
                    Ok(())
                }
            }
            let stdout = std::io::stdout.with_max_level(tracing::Level::INFO);
            let file = move || SharedLogFileWriter(file_arc.clone());
            let _ = tracing_subscriber::fmt()
                .with_timer(timer)
                .with_file(true)
                .with_line_number(true)
                .with_target(false)
                .with_max_level(tracing::Level::INFO)
                .with_writer(stdout.and(file))
                .try_init();
        }
        Err(err) => {
            eprintln!("Failed to open log file {} ({err}); falling back to stderr logging", log_file.display());
            let _ = tracing_subscriber::fmt()
                .with_timer(timer)
                .with_file(true)
                .with_line_number(true)
                .with_target(false)
                .with_max_level(tracing::Level::INFO)
                .with_writer(std::io::stderr)
                .try_init();
        }
    }
}

#[cfg(all(target_os = "windows", not(debug_assertions)))]
fn bring_existing_window_to_front(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main").or_else(|| app.get_webview_window("init-setup")) else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn maybe_run_internal_cli() -> Option<i32> {
    commands::system::maybe_run_internal_direct_op_cli()
}

pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(all(target_os = "windows", not(debug_assertions)))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        bring_existing_window_to_front(app);
    }));

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    zone_launcher::handle_global_shortcut(app, *shortcut, event.state());
                })
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(tauri_plugin_window_state::StateFlags::all() - tauri_plugin_window_state::StateFlags::VISIBLE)
                .with_filter(|label| {
                    !matches!(label, "init-setup" | "icon-picker" | "booth-auth")
                        && !label.starts_with("zone-overlay-")
                })
                .build(),
        )
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                for label in ["booth-auth", "icon-picker"] {
                    if let Some(child) = window.app_handle().get_webview_window(label) {
                        let _ = child.close();
                    }
                }
                zone_launcher::close_overlays_internal(window.app_handle());
            }
        })
        .setup(|app| {
            let _ = init_app(app.handle());
            init_logger(app.handle());

            paths::init_settings(app.handle())?;
            zone_launcher::init(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::archive::extract_zip,
            commands::archive::list_zip_entries,
            commands::archive::inspect_zip_package,
            commands::archive::inspect_package_file,
            commands::archive::inspect_package_url,
            commands::archive::extract_7z_sfx,
            commands::diagnostics::collect_device_info,
            commands::version::detect_versions_map,
            commands::version::calc_sha256_hex,
            commands::logging::log_cmd,
            commands::niconi_commons::write_niconi_commons_ids,
            commands::reading::resolve_japanese_readings,
            commands::version::calc_xxh3_hex,
            commands::version::hash_macro_paths,
            commands::submit::submit_catalog_pr_via_gh,
            commands::installed::get_installed_map_cmd,
            commands::installed::save_installed_map_cmd,
            commands::installed::add_installed_id_cmd,
            commands::installed::remove_installed_id_cmd,
            commands::installed::get_installed_provenance_cmd,
            commands::download::drive_download_to_file,
            commands::download::download_file_to_path,
            commands::download::download_file_to_path_booth,
            commands::download::ensure_booth_auth_window,
            commands::download::close_booth_auth_window,
            commands::version::expand_macros,
            commands::archive::copy_item_js,
            commands::system::is_aviutl_running,
            commands::system::launch_aviutl2,
            commands::system::run_installer_executable,
            commands::system::run_auo_setup,
            paths::complete_initial_setup,
            paths::update_settings,
            paths::set_package_update_paused,
            paths::dismiss_deprecated_package_notice,
            paths::default_aviutl2_root,
            paths::resolve_aviutl2_root,
            paths::has_aviutl2_portable_data_dir,
            paths::get_app_dirs,
            paths::get_ui_locale,
            paths::update_extension_settings,
            paths::update_sidebar_visibility,
            paths::update_custom_shortcuts,
            paths::update_sidebar_shortcut_overrides,
            paths::update_sidebar_order,
            paths::import_custom_shortcut_icon,
            paths::open_icon_picker_window,
            paths::set_window_background_color,
            commands::system::launch_custom_shortcut,
            commands::system::open_external_url,
            commands::system::open_directory,
            paths::get_aviutl2_profiles,
            paths::add_aviutl2_profile,
            paths::update_aviutl2_profile,
            paths::remove_aviutl2_profile,
            paths::set_active_aviutl2_profile,
            paths::begin_package_operation_lock,
            paths::end_package_operation_lock,
            zone_launcher::get_zone_state,
            zone_launcher::list_zone_running_windows,
            zone_launcher::list_zone_installed_apps,
            zone_launcher::get_zone_hotkey_statuses,
            zone_launcher::save_zone,
            zone_launcher::delete_zone,
            zone_launcher::save_zone_workspace,
            zone_launcher::delete_zone_workspace,
            zone_launcher::refresh_zone_hotkeys,
            zone_launcher::open_zone_overlay,
            zone_launcher::close_zone_overlay,
            zone_launcher::launch_zone_workspace,
            zone_launcher::launch_zone_item,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_missing_and_corrupt_installed_map_files() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("aviutl2_installed_map_test_{stamp}"));
        std::fs::create_dir_all(&dir).unwrap();

        let missing = dir.join("installed-default.json");
        assert!(read_installed_map_from_path_checked(&missing, true).unwrap().is_none());

        let valid = dir.join("installed-valid.json");
        std::fs::write(&valid, r#"{"pkg.a":"1.0.0"}"#).unwrap();
        let map = read_installed_map_from_path_checked(&valid, true).unwrap().unwrap();
        assert_eq!(map.get("pkg.a").map(String::as_str), Some("1.0.0"));

        let corrupt = dir.join("installed-corrupt.json");
        std::fs::write(&corrupt, "{not valid json").unwrap();
        let err = read_installed_map_from_path_checked(&corrupt, true).unwrap_err();
        assert!(err.contains("INSTALLED_MAP_CORRUPT"), "unexpected error: {err}");
        assert!(!corrupt.exists(), "corrupt file should be quarantined");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
