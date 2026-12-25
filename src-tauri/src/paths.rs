use arc_swap::ArcSwap;
use once_cell::sync::Lazy;
use once_cell::sync::OnceCell;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::{Arc, Mutex};
use std::{
    fs,
    io::{Error, ErrorKind},
    path::{Path, PathBuf},
};
use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_fs::FsExt;

static APP_DIR: OnceCell<ArcSwap<AppDirs>> = OnceCell::new();
static ACTIVE_PROFILE_ID: OnceCell<ArcSwap<String>> = OnceCell::new();
static ACTIVE_UI_LOCALE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
static SETTINGS_FILE_LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));
static PACKAGE_OPERATION_LOCKS: Lazy<Mutex<std::collections::HashSet<String>>> = Lazy::new(|| Mutex::new(std::collections::HashSet::new()));
static ICON_IMPORT_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static PACKAGE_OP_LOCK_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
pub const AUO_SETUP_READY_KEYWORD: &str = "を使用する準備が完了しました。";
pub const DEFAULT_MAX_EXTRACT_SIZE_MB: u64 = 2048;
pub const MIN_MAX_EXTRACT_SIZE_MB: u64 = 64;
pub const MAX_MAX_EXTRACT_SIZE_MB: u64 = 102_400;
pub const DEFAULT_MAX_DOWNLOAD_SIZE_MB: u64 = 4096;
pub const MIN_MAX_DOWNLOAD_SIZE_MB: u64 = 1;
pub const MAX_MAX_DOWNLOAD_SIZE_MB: u64 = 102_400;

pub fn normalize_max_download_size_mb(raw: Option<u64>) -> u64 {
    raw.unwrap_or(DEFAULT_MAX_DOWNLOAD_SIZE_MB).clamp(MIN_MAX_DOWNLOAD_SIZE_MB, MAX_MAX_DOWNLOAD_SIZE_MB)
}

pub fn configured_max_download_bytes(app: &AppHandle) -> u64 {
    normalize_max_download_size_mb(read_settings_snapshot(app).max_download_size_mb).saturating_mul(1024 * 1024)
}

pub fn normalize_max_extract_size_mb(raw: Option<u64>) -> u64 {
    match raw {
        Some(value) => value.clamp(MIN_MAX_EXTRACT_SIZE_MB, MAX_MAX_EXTRACT_SIZE_MB),
        None => DEFAULT_MAX_EXTRACT_SIZE_MB,
    }
}

pub fn configured_max_extract_bytes(app: &AppHandle) -> u64 {
    let mb = normalize_max_extract_size_mb(read_settings_snapshot(app).max_extract_size_mb);
    mb.saturating_mul(1024 * 1024)
}

pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(parent)?;
    let seq = ICON_IMPORT_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("tmp");
    let tmp_path = parent.join(format!(".{file_name}.{}.{}.tmp", now_millis(), seq));
    if let Err(err) = fs::write(&tmp_path, bytes) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }
    Ok(())
}

pub fn active_profile_id() -> String {
    ACTIVE_PROFILE_ID.get().map(|cell| cell.load_full().as_ref().clone()).unwrap_or_else(|| "default".to_string())
}

pub fn has_active_package_operations() -> bool {
    let guard = PACKAGE_OPERATION_LOCKS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    !guard.is_empty()
}

pub fn ensure_profile_matches(expected_profile_id: Option<&str>) -> Result<String, String> {
    let active = active_profile_id();
    if let Some(expected) = expected_profile_id.map(str::trim).filter(|s| !s.is_empty()) {
        let active_seg = crate::safe_profile_id_segment(&active);
        let expected_seg = crate::safe_profile_id_segment(expected);
        if active_seg != expected_seg {
            let msg = common_message_current("backend.errors.profileMismatch");
            return Err(format!("PROFILE_MISMATCH (expected={expected_seg}, active={active_seg}): {msg}"));
        }
    }
    Ok(active)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageOperationLockPayload {
    pub token: String,
    pub profile_id: String,
}

#[tauri::command]
pub fn begin_package_operation_lock() -> Result<PackageOperationLockPayload, String> {
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let seq = PACKAGE_OP_LOCK_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let token = format!("op-{}-{}", now_millis(), seq);
    let profile_id = active_profile_id();
    let mut locks = PACKAGE_OPERATION_LOCKS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    locks.insert(token.clone());
    Ok(PackageOperationLockPayload { token, profile_id })
}

#[tauri::command]
pub fn end_package_operation_lock(token: String) -> Result<(), String> {
    let mut locks = PACKAGE_OPERATION_LOCKS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if locks.remove(token.trim()) {
        Ok(())
    } else {
        Err("Package operation lock token is not active".to_string())
    }
}

fn set_active_profile_id(profile_id: &str) {
    let value = if profile_id.trim().is_empty() { "default".to_string() } else { profile_id.trim().to_string() };
    let arc = Arc::new(value);
    if let Some(cell) = ACTIVE_PROFILE_ID.get() {
        cell.store(arc);
    } else {
        let _ = ACTIVE_PROFILE_ID.set(ArcSwap::from(arc));
    }
}

fn pathbuf_to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UiLocale {
    Ja,
    En,
    Ko,
    ZhCn,
    ZhTw,
}

impl UiLocale {
    pub fn parse(locale: &str) -> Self {
        let normalized = locale.trim().to_ascii_lowercase();
        if normalized == "zh" || normalized.starts_with("zh-cn") || normalized.starts_with("zh-hans") || normalized.starts_with("zh-sg") {
            Self::ZhCn
        } else if normalized.starts_with("zh-tw") || normalized.starts_with("zh-hk") || normalized.starts_with("zh-mo") || normalized.starts_with("zh-hant") {
            Self::ZhTw
        } else if normalized.starts_with("ko") {
            Self::Ko
        } else if normalized.starts_with("en") {
            Self::En
        } else {
            Self::Ja
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ja => "ja",
            Self::En => "en",
            Self::Ko => "ko",
            Self::ZhCn => "zh-CN",
            Self::ZhTw => "zh-TW",
        }
    }

    fn to_u8(self) -> u8 {
        match self {
            Self::Ja => 0,
            Self::En => 1,
            Self::Ko => 2,
            Self::ZhCn => 3,
            Self::ZhTw => 4,
        }
    }

    fn from_u8(raw: u8) -> Self {
        match raw {
            1 => Self::En,
            2 => Self::Ko,
            3 => Self::ZhCn,
            4 => Self::ZhTw,
            _ => Self::Ja,
        }
    }
}

fn set_active_ui_locale(locale: UiLocale) {
    ACTIVE_UI_LOCALE.store(locale.to_u8(), std::sync::atomic::Ordering::Release);
}

static COMMON_RESOURCES_JA: Lazy<Value> = Lazy::new(|| serde_json::from_str(include_str!("../../src/i18n/resources/ja/common.json")).expect("failed to parse ja common.json"));
static COMMON_RESOURCES_EN: Lazy<Value> = Lazy::new(|| serde_json::from_str(include_str!("../../src/i18n/resources/en/common.json")).expect("failed to parse en common.json"));
static COMMON_RESOURCES_KO: Lazy<Value> = Lazy::new(|| serde_json::from_str(include_str!("../../src/i18n/resources/ko/common.json")).expect("failed to parse ko common.json"));
static COMMON_RESOURCES_ZH_CN: Lazy<Value> =
    Lazy::new(|| serde_json::from_str(include_str!("../../src/i18n/resources/zh-CN/common.json")).expect("failed to parse zh-CN common.json"));
static COMMON_RESOURCES_ZH_TW: Lazy<Value> =
    Lazy::new(|| serde_json::from_str(include_str!("../../src/i18n/resources/zh-TW/common.json")).expect("failed to parse zh-TW common.json"));

fn common_resources(locale: UiLocale) -> &'static Value {
    match locale {
        UiLocale::Ja => &COMMON_RESOURCES_JA,
        UiLocale::En => &COMMON_RESOURCES_EN,
        UiLocale::Ko => &COMMON_RESOURCES_KO,
        UiLocale::ZhCn => &COMMON_RESOURCES_ZH_CN,
        UiLocale::ZhTw => &COMMON_RESOURCES_ZH_TW,
    }
}

fn lookup_common_message(locale: UiLocale, key: &str) -> Option<&'static str> {
    let mut current = common_resources(locale);
    for segment in key.split('.') {
        current = current.get(segment)?;
    }
    current.as_str()
}

fn interpolate_message(template: &str, args: &[(&str, &str)]) -> String {
    let mut output = template.to_string();
    for (key, value) in args {
        output = output.replace(&format!("{{{{{key}}}}}"), value);
    }
    output
}

pub fn current_ui_locale() -> UiLocale {
    UiLocale::from_u8(ACTIVE_UI_LOCALE.load(std::sync::atomic::Ordering::Acquire))
}

#[tauri::command]
pub fn get_ui_locale() -> String {
    current_ui_locale().as_str().to_string()
}

pub fn common_message(locale: UiLocale, key: &str) -> String {
    common_message_with_args(locale, key, &[])
}

pub fn common_message_with_args(locale: UiLocale, key: &str, args: &[(&str, &str)]) -> String {
    let template = lookup_common_message(locale, key).or_else(|| lookup_common_message(UiLocale::En, key)).unwrap_or(key);
    interpolate_message(template, args)
}

pub fn common_message_current(key: &str) -> String {
    common_message(current_ui_locale(), key)
}

fn has_active_package_operations_except(except_token: Option<&str>) -> bool {
    let except = except_token.map(str::trim).filter(|token| !token.is_empty());
    let guard = PACKAGE_OPERATION_LOCKS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.iter().any(|token| Some(token.as_str()) != except)
}

// 複数の AviUtl2 環境 (インストール先) を管理するプロファイル
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Aviutl2Profile {
    pub id: String,
    pub name: String,
    pub aviutl2_root: PathBuf,
    pub is_portable_mode: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Aviutl2ProfilesPayload {
    pub profiles: Vec<Aviutl2Profile>,
    pub active_profile_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct CustomShortcut {
    pub id: String,
    pub name: String,
    pub action_type: String,  // "url" | "launch" | "openPath"
    pub action_value: String, // URL / 実行ファイル / ファイルかフォルダのパス
    pub action_args: String,
    pub working_dir: String,
    pub icon_type: String,    // "lucide" | "png"
    pub icon_value: String,   // プリセットアイコンキー / lucideスラッグ / PNGパス
    pub icon_node: Vec<serde_json::Value>, // lucide アイコンのSVGノード

    pub key_code: String,     // KeyboardEvent.code
    pub key_ctrl: bool,
    pub key_alt: bool,
    pub key_shift: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ShortcutKeyBinding {
    pub code: String,
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSettingsPayload {
    pub allow_aviutl_room_downloads: bool,
    pub allow_direct_url_downloads: bool,
    pub allow_google_drive_downloads: bool,
    pub allow_booth_downloads: bool,
    pub hide_download_restricted_packages: bool,
    pub max_extract_size_mb: u64,
    pub max_download_size_mb: u64,
    pub blocked_package_ids: Vec<String>,
    pub blocked_authors: Vec<String>,
    pub backup_mode: bool,
    pub backup_dir: String,
    pub register_tag_suggestions_position: String,
    pub register_show_pending_preview_in_home: bool,
    pub register_target_authors: Vec<String>,
    pub register_show_other_packages: bool,
    pub use_classic_package_card: bool,
    pub show_search_operator_suggestions: bool,
    pub confirm_deep_link_install: bool,
}

// settings.jsonから読み込む項目
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Settings {
    pub aviutl2_root: PathBuf,                        // AviUtl2 のルートディレクトリ
    pub is_portable_mode: bool,                       // ポータブルモードかどうか
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub init_setup_completed: Option<bool>,           // 初回セットアップ完了フラグ (未設定時は aviutl2_root 非空を完了とみなす)
    pub theme: String,                                // テーマ
    pub locale: String,                               // UI ロケール
    pub package_state_opt_out: bool,                  // 匿名統計の送信を無効化
    pub package_updates_paused_ids: Vec<String>,      // 一時停止中のパッケージID一覧(UpdateCheckerの更新で使用予定)
    pub deprecated_notice_dismissed_ids: Vec<String>, // 非推奨パッケージ通知を非表示にしたパッケージID一覧
    #[serde(default, skip_serializing)]
    pub local_mode_enabled: bool, // 旧設定からの移行入力。保存時は catalog_source_kind へ統一
    #[serde(default, skip_serializing)]
    pub local_manifest_path: PathBuf, // 旧ローカルカタログパス
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub catalog_source_kind: String,
    pub catalog_repository: String,
    pub catalog_ref: String,
    pub catalog_local_index_path: PathBuf,
    pub catalog_index_url: String,
    pub catalog_commit_sha: String,
    pub app_version: String,                          // 本アプリのバージョン(UpdateCheckerの更新で使用)
    pub catalog_exe_path: PathBuf,                    // 本ソフトの実行ファイルのパス(UpdateCheckerで使用))
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_aviutl_room_downloads: Option<bool>, // AviUtl2のお部屋 (spring-fragrance.mints.ne.jp) を許可
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_direct_url_downloads: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_google_drive_downloads: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_booth_downloads: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hide_download_restricted_packages: Option<bool>, // ダウンロード制限対象のパッケージを一覧と更新から非表示にする
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_extract_size_mb: Option<u64>, // ZIP/7z SFX 展開時の合計展開サイズ上限 (MB)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_download_size_mb: Option<u64>, // ダウンロードファイルのサイズ上限 (MB)
    pub blocked_package_ids: Vec<String>,
    pub blocked_authors: Vec<String>,
    pub backup_mode: bool,
    pub backup_dir: PathBuf, // バックアップ先フォルダ (空なら data/.backup)
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub register_tag_suggestions_position: String, // タグ候補の表示位置 ("top" | "bottom")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub register_show_pending_preview_in_home: Option<bool>, // パッケージ一覧上部に送信予定プレビューを表示するか
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub register_target_authors: Vec<String>, // パッケージ登録画面で優先/絞り込み表示する制作者と登録者名一覧
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub register_show_other_packages: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub use_classic_package_card: Option<bool>, // パッケージ一覧を本家と同じカード表示 (お気に入り/カードメニューなし) に戻すか
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_search_operator_suggestions: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirm_deep_link_install: Option<bool>, // ディープリンク (?install=true) 実行前に確認ダイアログを表示するか
    pub aviutl2_profiles: Vec<Aviutl2Profile>,
    pub active_aviutl2_profile_id: String,
    pub hidden_sidebar_items: Vec<String>,
    pub custom_shortcuts: Vec<CustomShortcut>,
    pub sidebar_shortcut_overrides: std::collections::HashMap<String, ShortcutKeyBinding>,
    pub sidebar_item_order: Vec<String>,
    // カスタム起動 (ゾーン起動)
    pub zones: Vec<crate::zone_launcher::Zone>,
    pub workspaces: Vec<crate::zone_launcher::Workspace>,
}

pub(crate) fn read_settings_snapshot(app: &AppHandle) -> Settings {
    let Ok(path) = settings_file_path(app) else {
        return Settings::default();
    };
    let _guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    Settings::load_from_file(&path)
}

pub(crate) fn with_settings_mut<R>(
    app: &AppHandle,
    mutator: impl FnOnce(&mut Settings) -> Result<R, String>,
) -> Result<R, String> {
    let path = settings_file_path(app)?;
    let _guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&path)?;
    let result = mutator(&mut settings)?;
    settings.save_to_file(&path).map_err(|e| e.to_string())?;
    set_active_ui_locale(UiLocale::parse(&settings.locale));
    Ok(result)
}

// アプリケーションで使用するディレクトリ一覧
#[derive(Debug, Serialize, Clone)]
pub struct AppDirs {
    // aviutl2関係
    pub aviutl2_root: PathBuf, // AviUtl2 のルートディレクトリ(c://Program Files/aviutl2 or その他)
    pub aviutl2_data: PathBuf, // AviUtl2 の data ディレクトリ(c://ProgramData/aviutl2 or aviutl2_root/data)
    pub plugin_dir: PathBuf,
    pub script_dir: PathBuf,
    // 本ソフト関係
    pub catalog_exe_dir: PathBuf,    // 本ソフトの実行ファイルのあるディレクトリ
    pub catalog_config_dir: PathBuf, // 本ソフトの設定ファイルのあるディレクトリ
    pub log_path: PathBuf,           // ログファイルのパス(しばらく未使用)
}

const CUSTOM_SETTINGS_FILE_NAME: &str = "custom-settings.json";

fn custom_settings_path_for(settings_path: &Path) -> PathBuf {
    settings_path.parent().unwrap_or(Path::new(".")).join(CUSTOM_SETTINGS_FILE_NAME)
}

enum ReadSettingsError {
    Parse(String),
    Io(String),
}

impl ReadSettingsError {
    fn as_str(&self) -> &str {
        match self {
            Self::Parse(msg) | Self::Io(msg) => msg,
        }
    }

    fn into_message(self) -> String {
        match self {
            Self::Parse(msg) | Self::Io(msg) => msg,
        }
    }

    fn is_parse(&self) -> bool {
        matches!(self, Self::Parse(_))
    }
}

// setting.json関係の関数
// 本家版が settings.json を上書きしても改造版独自の設定が消えないよう
// 改造版は custom-settings.json を正本として読み書きし settings.json にも互換ミラーを保存する
impl Settings {
    pub fn is_init_setup_completed(&self) -> bool {
        if self.aviutl2_root.as_os_str().is_empty() {
            return false;
        }
        self.init_setup_completed.unwrap_or(true)
    }

    fn read_single_file_classified(path: &Path) -> Result<Option<Self>, ReadSettingsError> {
        match fs::read_to_string(path) {
            Ok(content) => {
                let parsed = serde_json::from_str::<Self>(&content).map_err(|e| {
                    ReadSettingsError::Parse(format!(
                        "Failed to parse {} ({}): {e}",
                        path.file_name().and_then(|n| n.to_str()).unwrap_or("settings.json"),
                        path.display()
                    ))
                })?;
                Ok(Some(parsed))
            }
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
            Err(err) => Err(ReadSettingsError::Io(format!("Failed to read settings file ({}): {err}", path.display()))),
        }
    }

    fn backup_corrupt_settings_file(path: &Path) {
        let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("settings.json");
        let backup_path = path.with_file_name(format!("{file_name}.corrupt.{}.bak", now_millis()));
        match fs::rename(path, &backup_path) {
            Ok(()) => tracing::warn!("Moved corrupt settings file {} to {}", path.display(), backup_path.display()),
            Err(err) => tracing::warn!("Failed to quarantine corrupt settings file {}: {err}", path.display()),
        }
    }

    /// JSON を読み込む。存在しないときのみ Ok(None)。破損や読込失敗は他方へフォールバックし両方失敗時のみ Err
    pub fn load_from_file_checked(path: impl AsRef<Path>) -> Result<Option<Self>, String> {
        let path = path.as_ref();
        let custom_path = custom_settings_path_for(path);
        if custom_path != path {
            match Self::read_single_file_classified(&custom_path) {
                Ok(Some(custom)) => return Ok(Some(custom)),
                Ok(None) => {}
                Err(custom_err) => {
                    tracing::error!("{}; attempting fallback to {}", custom_err.as_str(), path.display());
                    match Self::read_single_file_classified(path) {
                        Ok(Some(fallback)) => {
                            if custom_err.is_parse() {
                                Self::backup_corrupt_settings_file(&custom_path);
                            }
                            return Ok(Some(fallback));
                        }
                        Ok(None) => return Err(custom_err.into_message()),
                        Err(fallback_err) => {
                            return Err(format!("{}; fallback failed: {}", custom_err.into_message(), fallback_err.into_message()));
                        }
                    }
                }
            }
        }
        Self::read_single_file_classified(path).map_err(ReadSettingsError::into_message)
    }

    /// 更新/起動用に読み込む。JSON 構文破損時は破損ファイルを `.corrupt.*.bak` へ退避してデフォルト設定で回復する。
    /// I/O エラー (アクセス拒否等) 時は既存設定の上書きを防ぐため Err を返す。
    pub fn load_for_mutation(path: impl AsRef<Path>) -> Result<Self, String> {
        let path = path.as_ref();
        let custom_path = custom_settings_path_for(path);
        if custom_path != path {
            match Self::read_single_file_classified(&custom_path) {
                Ok(Some(custom)) => return Ok(custom),
                Ok(None) => {}
                Err(custom_err) => {
                    let custom_is_parse = custom_err.is_parse();
                    match Self::read_single_file_classified(path) {
                        Ok(Some(fallback)) => {
                            if custom_is_parse {
                                Self::backup_corrupt_settings_file(&custom_path);
                            }
                            return Ok(fallback);
                        }
                        Ok(None) => {
                            if custom_is_parse {
                                tracing::error!("{}; quarantining corrupt custom-settings.json and resetting to default", custom_err.as_str());
                                Self::backup_corrupt_settings_file(&custom_path);
                                return Ok(Self::default());
                            }
                            return Err(custom_err.into_message());
                        }
                        Err(fallback_err) => {
                            let fallback_is_parse = fallback_err.is_parse();
                            if custom_is_parse && fallback_is_parse {
                                tracing::error!(
                                    "{}; fallback failed: {}; quarantining corrupt settings files and resetting to default",
                                    custom_err.as_str(),
                                    fallback_err.as_str()
                                );
                                Self::backup_corrupt_settings_file(&custom_path);
                                Self::backup_corrupt_settings_file(path);
                                return Ok(Self::default());
                            }
                            return Err(format!("{}; fallback failed: {}", custom_err.into_message(), fallback_err.into_message()));
                        }
                    }
                }
            }
        }
        match Self::read_single_file_classified(path) {
            Ok(Some(settings)) => Ok(settings),
            Ok(None) => Ok(Self::default()),
            Err(err) if err.is_parse() => {
                tracing::error!("{}; quarantining corrupt settings.json and resetting to default", err.as_str());
                Self::backup_corrupt_settings_file(path);
                Ok(Self::default())
            }
            Err(err) => Err(err.into_message()),
        }
    }

    /// JSON を読み込む (無いか破損時はデフォルト。更新保存系では load_from_file_checked を使う)
    pub fn load_from_file(path: impl AsRef<Path>) -> Self {
        match Self::load_from_file_checked(path) {
            Ok(Some(settings)) => settings,
            Ok(None) => Self::default(),
            Err(err) => {
                tracing::error!("Failed to load settings; using default: {err}");
                Self::default()
            }
        }
    }

    /// JSON に原子保存する (custom-settings.json を正本として settings.json にも同期する)
    pub fn save_to_file(&self, path: impl AsRef<Path>) -> std::io::Result<()> {
        let path = path.as_ref();
        let json = serde_json::to_string_pretty(self)?;
        let custom_path = custom_settings_path_for(path);
        if custom_path != path {
            let prev_custom = fs::read(&custom_path).ok();
            atomic_write_bytes(&custom_path, json.as_bytes())?;
            if let Err(err) = atomic_write_bytes(path, json.as_bytes()) {
                match prev_custom {
                    Some(prev_bytes) => {
                        let _ = atomic_write_bytes(&custom_path, &prev_bytes);
                    }
                    None => {
                        let _ = fs::remove_file(&custom_path);
                    }
                }
                return Err(err);
            }
            return Ok(());
        }
        atomic_write_bytes(path, json.as_bytes())
    }
}

fn allow_scope_dir(app: &AppHandle, dir: &Path, allow_asset: bool) {
    if dir.as_os_str().is_empty() || !dir.is_absolute() {
        return;
    }
    if dir.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return;
    }
    // ドライブ直下 (例: C:\) 全体へのスコープ付与は防ぐ
    if !dir.components().any(|c| matches!(c, std::path::Component::Normal(_))) {
        return;
    }
    let _ = app.fs_scope().allow_directory(dir, true);
    if allow_asset {
        let _ = app.asset_protocol_scope().allow_directory(dir, true);
    }
}

pub(crate) fn sync_runtime_fs_scopes(app: &AppHandle, settings: &Settings) {
    if let Ok(config_dir) = app.path().app_config_dir() {
        allow_scope_dir(app, &config_dir, true);
    }
    if let Ok(data_dir) = app.path().app_data_dir() {
        allow_scope_dir(app, &data_dir, true);
    }
    allow_scope_dir(app, &std::env::temp_dir(), false);

    if !settings.aviutl2_root.as_os_str().is_empty() {
        allow_scope_dir(app, &settings.aviutl2_root, true);
        let data_dir = default_aviutl2_data_dir(settings.is_portable_mode, &settings.aviutl2_root);
        allow_scope_dir(app, &data_dir, true);
    }
    for profile in &settings.aviutl2_profiles {
        if !profile.aviutl2_root.as_os_str().is_empty() {
            allow_scope_dir(app, &profile.aviutl2_root, true);
            let data_dir = default_aviutl2_data_dir(profile.is_portable_mode, &profile.aviutl2_root);
            allow_scope_dir(app, &data_dir, true);
        }
    }
    if !settings.backup_dir.as_os_str().is_empty() {
        allow_scope_dir(app, &settings.backup_dir, false);
    }
    if let Some(local_dir) = settings.catalog_local_index_path.parent()
        && !local_dir.as_os_str().is_empty()
    {
        allow_scope_dir(app, local_dir, true);
    }
}

// 起動時初期化
// 流れ：setting.jsonからファイルを読み込み→app_dirがない場合は初期設定→パスを登録→現在のバージョンを取得し比較→updateCheckerの移動の可否を決定
pub fn init_settings(app: &AppHandle) -> std::io::Result<()> {
    use std::fs::create_dir_all;
    use std::path::PathBuf;

    let catalog_config_dir: PathBuf = app.path().app_config_dir().unwrap_or_else(|err| {
        tracing::error!("Failed to get catalog_config_dir: {err}");
        std::process::exit(1);
    });
    let _ = create_dir_all(&catalog_config_dir);
    let settings_path = catalog_config_dir.join("settings.json");

    let mut settings: Settings = {
        let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        match Settings::load_for_mutation(&settings_path) {
            Ok(loaded) => loaded,
            Err(err) => {
                tracing::error!("Failed to load settings at startup ({err}); opening setup window.");
                Settings::default()
            }
        }
    };
    set_active_ui_locale(UiLocale::parse(&settings.locale));
    sync_runtime_fs_scopes(app, &settings);
    tracing::info!("Loaded settings: {:?}", settings);

    if !settings.is_init_setup_completed() {
        tracing::info!("Initial setup is not completed - opening setup window.");
        // セットアップウィンドウでもカタログのブートストラップが動作するため APP_DIR を先に初期化しておく
        // 未初期化のまま dirs() を呼ぶと panic する
        let aviutl2_data = default_aviutl2_data_dir(settings.is_portable_mode, &settings.aviutl2_root);
        let catalog_exe_path = std::env::current_exe()?;
        let catalog_exe_dir = catalog_exe_path.parent().map(PathBuf::from).unwrap_or_default();
        set_appdirs(AppDirs {
            aviutl2_root: settings.aviutl2_root.clone(),
            aviutl2_data: aviutl2_data.clone(),
            plugin_dir: aviutl2_data.join("Plugin"),
            script_dir: aviutl2_data.join("Script"),
            catalog_exe_dir,
            catalog_config_dir: catalog_config_dir.clone(),
            log_path: catalog_config_dir.join("logs").join("app.log"),
        })?;
        open_init_setup_window(app)?;
        return Ok(());
    }
    let active_profile_id = {
        let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        finalize_settings(app, &mut settings, &settings_path, &catalog_config_dir)?
    };
    crate::sync_active_installed_mirror(app, &active_profile_id);
    open_main_window(app).map_err(Error::other)?;
    Ok(())
}

// パスを取得する関数（使い方：paths::dirs().catalog_config_dirなど）
pub fn dirs() -> Arc<AppDirs> {
    APP_DIR.get().expect("init_settings() must be called first").load_full()
}

// JS用の呼び出し関数
use std::collections::HashMap;
#[tauri::command]
pub fn get_app_dirs() -> HashMap<String, String> {
    let dirs = Arc::try_unwrap(dirs()).unwrap_or_else(|arc| (*arc).clone());
    HashMap::from([
        ("aviutl2_root", dirs.aviutl2_root.display().to_string()),
        ("aviutl2_data", dirs.aviutl2_data.display().to_string()),
        ("plugin_dir", dirs.plugin_dir.display().to_string()),
        ("script_dir", dirs.script_dir.display().to_string()),
        ("catalog_exe_dir", dirs.catalog_exe_dir.display().to_string()),
        ("catalog_config_dir", dirs.catalog_config_dir.display().to_string()),
        ("log_path", dirs.log_path.display().to_string()),
    ])
    .into_iter()
    .map(|(k, v)| (k.to_string(), v))
    .collect()
}

// APP_DIR を初期化または更新
fn set_appdirs(appdirs: AppDirs) -> std::io::Result<()> {
    let arc = Arc::new(appdirs);
    if let Some(cell) = APP_DIR.get() {
        cell.store(arc);
        Ok(())
    } else {
        APP_DIR.set(ArcSwap::from(arc)).map_err(|_| Error::new(ErrorKind::AlreadyExists, "APP_DIR already initialized"))
    }
}

pub(crate) fn default_aviutl2_data_dir(is_portable_mode: bool, aviutl2_root: &Path) -> PathBuf {
    if is_portable_mode {
        aviutl2_root.join("data")
    } else {
        std::env::var_os("PROGRAMDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\ProgramData")).join("aviutl2")
    }
}

fn normalize_root_key(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase()
}

fn profile_name_from_root(root: &Path) -> String {
    root.file_name()
        .and_then(|name| name.to_str())
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "AviUtl2".to_string())
}

fn now_millis() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

fn settings_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

fn profiles_payload(settings: &Settings) -> Aviutl2ProfilesPayload {
    Aviutl2ProfilesPayload { profiles: settings.aviutl2_profiles.clone(), active_profile_id: settings.active_aviutl2_profile_id.clone() }
}

// アクティブ環境 (settings.aviutl2_root / is_portable_mode) とプロファイル一覧を同期する
// プロファイルが空なら現在の設定から1件作成する旧バージョン移行も行う
fn sync_profiles(settings: &mut Settings) -> bool {
    if settings.aviutl2_root.as_os_str().is_empty() {
        return false;
    }
    let mut changed = false;
    if settings.aviutl2_profiles.is_empty() {
        let id = "default".to_string();
        settings.aviutl2_profiles.push(Aviutl2Profile {
            id: id.clone(),
            name: profile_name_from_root(&settings.aviutl2_root),
            aviutl2_root: settings.aviutl2_root.clone(),
            is_portable_mode: settings.is_portable_mode,
        });
        settings.active_aviutl2_profile_id = id;
        changed = true;
    }
    let active_exists = settings.aviutl2_profiles.iter().any(|p| p.id == settings.active_aviutl2_profile_id);
    if !active_exists {
        let current_key = normalize_root_key(&settings.aviutl2_root);
        let matched = settings.aviutl2_profiles.iter().find(|p| normalize_root_key(&p.aviutl2_root) == current_key).map(|p| p.id.clone());
        settings.active_aviutl2_profile_id = matched.unwrap_or_else(|| settings.aviutl2_profiles[0].id.clone());
        changed = true;
        if let Some(profile) = settings.aviutl2_profiles.iter().find(|p| p.id == settings.active_aviutl2_profile_id)
            && normalize_root_key(&profile.aviutl2_root) != current_key
        {
            settings.aviutl2_root = profile.aviutl2_root.clone();
            settings.is_portable_mode = profile.is_portable_mode;
        }
    }
    // 設定画面で変更されたアクティブ環境の値 (ルート/ポータブル) をプロファイルへ反映
    let root = settings.aviutl2_root.clone();
    let portable = settings.is_portable_mode;
    let active_id = settings.active_aviutl2_profile_id.clone();
    if let Some(profile) = settings.aviutl2_profiles.iter_mut().find(|p| p.id == active_id)
        && (profile.aviutl2_root != root || profile.is_portable_mode != portable)
    {
        profile.aviutl2_root = root;
        profile.is_portable_mode = portable;
        changed = true;
    }
    changed
}

fn normalize_blocked_list(values: Vec<String>, case_insensitive: bool) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for raw in values {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let key = if case_insensitive { trimmed.to_lowercase() } else { trimmed.to_string() };
        if seen.insert(key) {
            out.push(trimmed.to_string());
        }
    }
    out.sort_by_key(|value| value.to_lowercase());
    out
}

// APP_DIRの作成、UpdateCheckerの移動、settings.jsonの更新
// SETTINGS_FILE_LOCK 保持中に呼び出し返却した active_profile_id でロック解放後に sync_active_installed_mirror を実行する
fn finalize_settings(app: &AppHandle, settings: &mut Settings, settings_path: &Path, catalog_config_dir: &Path) -> std::io::Result<String> {
    if settings.aviutl2_root.as_os_str().is_empty() {
        tracing::error!("aviutl2_root is empty in finalize_settings");
        return Err(Error::new(ErrorKind::InvalidInput, "aviutl2_root is empty in finalize_settings"));
    }
    // プロファイル一覧とアクティブ環境を同期 (旧設定からの移行含む)
    sync_profiles(settings);
    // AviUtl2 の data ディレクトリを取得
    let aviutl2_data = default_aviutl2_data_dir(settings.is_portable_mode, Path::new(&settings.aviutl2_root));
    // 本ソフトの実行ファイルのあるディレクトリを取得
    let catalog_exe_path: PathBuf = std::env::current_exe()?;
    let catalog_exe_dir = catalog_exe_path.parent().map(PathBuf::from).unwrap_or_default();
    // AppDirs を作成して保存
    let appdirs = AppDirs {
        aviutl2_root: settings.aviutl2_root.clone(),
        aviutl2_data: aviutl2_data.clone(),
        plugin_dir: aviutl2_data.join("Plugin"),
        script_dir: aviutl2_data.join("Script"),
        catalog_exe_dir: catalog_exe_dir.clone(),
        catalog_config_dir: catalog_config_dir.to_path_buf(),
        log_path: catalog_config_dir.join("logs").join("app.log"),
    };
    tracing::info!("AppDirs: {:?}", appdirs); // 確認用ログ
    let current_ver = app.package_info().version.to_string();
    let force_copy_plugin = settings.app_version != current_ver;
    // 失敗時にメモリ上の APP_DIR だけ更新されないよう設定を先にディスクへ保存する
    settings.app_version = current_ver;
    settings.catalog_exe_path = catalog_exe_path;
    settings.save_to_file(settings_path)?;
    set_appdirs(appdirs)?;
    set_active_profile_id(&settings.active_aviutl2_profile_id);
    set_active_ui_locale(UiLocale::parse(&settings.locale));
    sync_runtime_fs_scopes(app, settings);
    // UpdateCheckerプラグインを配置 (バージョンか内容が異なる場合に更新)
    install_update_checker_plugin(app, &aviutl2_data.join("Plugin"), force_copy_plugin, &catalog_exe_dir);

    Ok(settings.active_aviutl2_profile_id.clone())
}

#[tauri::command]
pub async fn open_icon_picker_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("icon-picker") {
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_focus();
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(&app, "icon-picker", WebviewUrl::App("icon-picker.html".into()))
        .title(common_message_current("backend.windowTitles.iconPicker"))
        .inner_size(800.0, 640.0)
        .min_inner_size(480.0, 400.0)
        .resizable(true)
        .center()
        .background_color(window_background_color(&app))
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = window.hide();
    Ok(())
}

// "init-setup" ウィンドウを開く
fn open_init_setup_window(app: &AppHandle) -> std::io::Result<()> {
    if app.get_webview_window("init-setup").is_none() {
        let mut builder = WebviewWindowBuilder::new(app, "init-setup", WebviewUrl::App("/?window=init-setup".into()))
            .title(common_message_current("backend.windowTitles.setup"))
            .inner_size(850.0, 640.0)
            .center()
            .resizable(true)
            .decorations(false)
            .transparent(true)
            .visible(false);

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

        let window = builder.build().map_err(|e| Error::other(e.to_string()))?;
        let _ = window.hide();
    } else if let Some(window) = app.get_webview_window("init-setup") {
        let _ = window.show();
        let _ = window.set_focus();
    }

    Ok(())
}

// ウィンドウ/WebView2 の下地色 (テーマに合わせ未描画領域に壁紙が透けないようにする)
fn theme_background_color(theme: &str) -> Color {
    if theme.trim() == "lightmode" { Color(248, 250, 252, 255) } else { Color(2, 6, 23, 255) }
}

fn window_background_color(app: &AppHandle) -> Color {
    let is_light = app
        .path()
        .app_config_dir()
        .ok()
        .map(|dir| {
            let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            Settings::load_from_file(dir.join("settings.json")).theme == "lightmode"
        })
        .unwrap_or(false);
    if is_light { Color(248, 250, 252, 255) } else { Color(2, 6, 23, 255) }
}

#[tauri::command]
pub fn set_window_background_color(app: AppHandle, theme: String) -> Result<(), String> {
    let color = theme_background_color(&theme);
    for label in ["main", "icon-picker"] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.set_background_color(Some(color));
        }
    }
    Ok(())
}

// "main" ウィンドウを開く
fn open_main_window(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_focus();
        return Ok(());
    }

    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("/".into()))
        .title(common_message_current("backend.windowTitles.main"))
        .inner_size(950.0, 760.0)
        .resizable(true)
        .decorations(false)
        .background_color(window_background_color(app))
        .visible(false);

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
    let _ = window.hide();
    Ok(())
}

fn files_differ(src: &Path, dst: &Path) -> bool {
    let (Ok(src_meta), Ok(dst_meta)) = (fs::metadata(src), fs::metadata(dst)) else {
        return true;
    };
    if src_meta.len() != dst_meta.len() {
        return true;
    }
    match (fs::read(src), fs::read(dst)) {
        (Ok(a), Ok(b)) => a != b,
        _ => true,
    }
}

fn install_update_checker_plugin(_app: &AppHandle, plugin_dir: &Path, force_copy: bool, catalog_exe_dir: &Path) {
    let dst = plugin_dir.join("UpdateChecker.aui2");
    let src = catalog_exe_dir.join("resources").join("UpdateChecker.aui2");
    if !src.exists() {
        tracing::error!("Source file not found: {}", src.display());
        return;
    }
    if !force_copy && dst.exists() && !files_differ(&src, &dst) {
        return;
    }
    if let Some(parent) = dst.parent() {
        let _ = fs::create_dir_all(parent);
    }
    match fs::copy(&src, &dst) {
        Ok(_) => tracing::info!("Placed UpdateChecker.aui2 to {}", dst.display()),
        Err(e) => tracing::error!("Failed to copy {} to {}: {}", src.display(), dst.display(), e),
    }
}

// 完了フラグを確定しメインウィンドウを開いて初期設定ウィンドウを閉じる
#[tauri::command]
pub async fn complete_initial_setup(app: AppHandle) -> Result<(), String> {
    let catalog_config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&catalog_config_dir).map_err(|e| e.to_string())?;
    let settings_path = catalog_config_dir.join("settings.json");
    let active_profile_id = {
        let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut settings = Settings::load_for_mutation(&settings_path)?;
        if settings.aviutl2_root.as_os_str().is_empty() {
            return Err(common_message_current("backend.errors.aviutlFolderRequired"));
        }
        settings.init_setup_completed = Some(true);
        finalize_settings(&app, &mut settings, &settings_path, &catalog_config_dir).map_err(|e| e.to_string())?
    };
    crate::sync_active_installed_mirror(&app, &active_profile_id);
    open_main_window(&app)?;
    if let Some(setup) = app.get_webview_window("init-setup") {
        let _ = setup.close();
    }
    Ok(())
}

// aviutl2_rootを保存し、APP_DIRを更新
#[tauri::command]
pub async fn update_settings(
    app: AppHandle,
    aviutl2_root: String,
    is_portable_mode: bool,
    theme: String,
    locale: String,
    package_state_opt_out: bool,
    local_mode_enabled: bool,
    local_manifest_path: String,
    catalog_source_kind: Option<String>,
    catalog_repository: Option<String>,
    catalog_ref: Option<String>,
    catalog_local_index_path: Option<String>,
    catalog_index_url: Option<String>,
    catalog_commit_sha: Option<String>,
    operation_lock_token: Option<String>,
    init_setup_completed: Option<bool>,
) -> Result<(), String> {
    const OFFICIAL_INDEX_URL: &str = "https://raw.githubusercontent.com/Neosku/aviutl2-catalog-data/main/index.json";
    let locale = UiLocale::parse(&locale);
    let missing_root_message = common_message(locale, "backend.errors.aviutlFolderRequired");
    let trimmed = aviutl2_root.trim();
    let catalog_config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&catalog_config_dir).map_err(|e| e.to_string())?;
    let settings_path = catalog_config_dir.join("settings.json");
    let sync_profile_id: Option<String> = {
        let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut settings = Settings::load_for_mutation(&settings_path)?;

    let old_kind = if !settings.catalog_source_kind.trim().is_empty() {
        settings.catalog_source_kind.trim().to_string()
    } else if settings.local_mode_enabled {
        "local".to_string()
    } else {
        "official".to_string()
    };
    let old_local_path = if settings.catalog_local_index_path.as_os_str().is_empty() {
        settings.local_manifest_path.clone()
    } else {
        settings.catalog_local_index_path.clone()
    };
    let old_index_url = if settings.catalog_index_url.trim().is_empty() && old_kind == "official" {
        OFFICIAL_INDEX_URL.to_string()
    } else {
        settings.catalog_index_url.trim().to_string()
    };
    let fallback_kind = if !settings.catalog_source_kind.trim().is_empty() {
        old_kind.clone()
    } else if local_mode_enabled {
        "local".to_string()
    } else {
        "official".to_string()
    };
    let next_kind = catalog_source_kind.as_deref().map(str::trim).unwrap_or(&fallback_kind).to_string();
    let next_repository = catalog_repository.unwrap_or_else(|| settings.catalog_repository.clone()).trim().to_string();
    let next_ref = catalog_ref.unwrap_or_else(|| settings.catalog_ref.clone()).trim().to_string();
    let next_local_path = PathBuf::from(
        catalog_local_index_path
            .unwrap_or_else(|| {
                let legacy_input = local_manifest_path.trim();
                if local_mode_enabled && !legacy_input.is_empty() {
                    legacy_input.to_string()
                } else {
                    old_local_path.to_string_lossy().into_owned()
                }
            })
            .trim()
            .to_string(),
    );
    let next_commit_sha = catalog_commit_sha.unwrap_or_else(|| settings.catalog_commit_sha.clone()).trim().to_lowercase();
    if !next_commit_sha.is_empty() && (next_commit_sha.len() != 40 || !next_commit_sha.chars().all(|c| c.is_ascii_hexdigit())) {
        return Err("Catalog commit SHA is invalid".to_string());
    }
    let mut next_index_url = catalog_index_url.unwrap_or(old_index_url.clone()).trim().to_string();
    if next_kind == "official" && next_index_url.is_empty() {
        next_index_url = OFFICIAL_INDEX_URL.to_string();
    }
    if next_kind == "local" {
        next_index_url.clear();
    }
    if !matches!(next_kind.as_str(), "official" | "github" | "local") {
        return Err(format!("Unsupported catalog source kind: {next_kind}"));
    }
    if next_kind == "github" {
        let valid_repository = {
            let parts: Vec<_> = next_repository.split('/').collect();
            parts.len() == 2
                && parts.iter().all(|part| {
                    !part.is_empty()
                        && *part != "."
                        && *part != ".."
                        && part.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
                })
        };
        let valid_ref = !next_ref.is_empty()
            && !next_ref.contains("..")
            && !next_ref.contains(['\\', '?', '#'])
            && !next_ref.starts_with('/')
            && !next_ref.ends_with('/')
            && !next_ref.chars().any(|c| c.is_control());
        if !valid_repository || !valid_ref {
            return Err("Custom catalog repository or ref is invalid".to_string());
        }
    }
    if next_kind != "local" && !next_index_url.starts_with("https://") {
        return Err("Catalog index URL must use HTTPS".to_string());
    }
    if next_kind == "local" && !next_local_path.is_absolute() {
        return Err("Catalog local index path must be absolute".to_string());
    }
    let catalog_source_changed = old_kind != next_kind
        || settings.catalog_repository.trim() != next_repository
        || settings.catalog_ref.trim() != next_ref
        || old_local_path != next_local_path
        || old_index_url != next_index_url
        || settings.catalog_commit_sha != next_commit_sha;
    if catalog_source_changed && has_active_package_operations_except(operation_lock_token.as_deref()) {
        return Err(common_message(locale, "backend.errors.profileBusy"));
    }

    if trimmed.is_empty() {
        if !settings.aviutl2_root.as_os_str().is_empty() {
            return Err(missing_root_message);
        }
        // aviutl2_root 未指定 (初回セットアップ中の言語変更など) は finalize_settings を呼ばず設定だけ保存する
        settings.is_portable_mode = is_portable_mode;
        if let Some(completed) = init_setup_completed {
            settings.init_setup_completed = Some(completed);
        }
        settings.theme = theme.to_string();
        settings.locale = locale.as_str().to_string();
        settings.package_state_opt_out = package_state_opt_out;
        settings.local_mode_enabled = false;
        settings.local_manifest_path = PathBuf::new();
        settings.catalog_source_kind = next_kind;
        settings.catalog_repository = next_repository;
        settings.catalog_ref = next_ref;
        settings.catalog_local_index_path = next_local_path;
        settings.catalog_index_url = next_index_url;
        settings.catalog_commit_sha = next_commit_sha;
        settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
        set_active_ui_locale(locale);
        sync_runtime_fs_scopes(&app, &settings);
        None
    } else {
        let root_path = resolve_aviutl_root(trimmed);
        if root_path.as_os_str().is_empty() || !root_path.is_absolute() {
            return Err(missing_root_message);
        }
        sync_profiles(&mut settings);
        let root_key = normalize_root_key(&root_path);
        let active_id = settings.active_aviutl2_profile_id.clone();
        if settings.aviutl2_profiles.iter().any(|p| p.id != active_id && normalize_root_key(&p.aviutl2_root) == root_key) {
            return Err(common_message(locale, "backend.errors.profileDuplicate"));
        }
        let install_location_changed = normalize_root_key(&settings.aviutl2_root) != root_key || settings.is_portable_mode != is_portable_mode;
        if install_location_changed && has_active_package_operations() {
            return Err(common_message(locale, "backend.errors.profileBusy"));
        }
        settings.aviutl2_root = root_path;
        settings.is_portable_mode = is_portable_mode;
        if let Some(completed) = init_setup_completed {
            settings.init_setup_completed = Some(completed);
        }
        settings.theme = theme.to_string();
        settings.locale = locale.as_str().to_string();
        settings.package_state_opt_out = package_state_opt_out;
        settings.local_mode_enabled = false;
        settings.local_manifest_path = PathBuf::new();
        settings.catalog_source_kind = next_kind;
        settings.catalog_repository = next_repository;
        settings.catalog_ref = next_ref;
        settings.catalog_local_index_path = next_local_path;
        settings.catalog_index_url = next_index_url;
        settings.catalog_commit_sha = next_commit_sha;
        Some(finalize_settings(&app, &mut settings, &settings_path, &catalog_config_dir).map_err(|e| e.to_string())?)
    }
    };
    if let Some(profile_id) = sync_profile_id {
        crate::sync_active_installed_mirror(&app, &profile_id);
    }
    Ok(())
}

#[tauri::command]
pub async fn set_package_update_paused(app: AppHandle, package_id: String, paused: bool) -> Result<Vec<String>, String> {
    let package_id = package_id.trim();
    if package_id.is_empty() {
        return Err(common_message_current("backend.errors.packageIdEmpty"));
    }

    let catalog_config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&catalog_config_dir).map_err(|e| e.to_string())?;
    let settings_path = catalog_config_dir.join("settings.json");
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    settings.package_updates_paused_ids.retain(|id| !id.trim().is_empty());

    if paused {
        if !settings.package_updates_paused_ids.iter().any(|id| id == package_id) {
            settings.package_updates_paused_ids.push(package_id.to_string());
        }
    } else {
        settings.package_updates_paused_ids.retain(|id| id != package_id);
    }

    settings.package_updates_paused_ids.sort_unstable();
    settings.package_updates_paused_ids.dedup();
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    Ok(settings.package_updates_paused_ids)
}

#[tauri::command]
pub async fn dismiss_deprecated_package_notice(app: AppHandle, package_ids: Vec<String>) -> Result<Vec<String>, String> {
    let normalized_ids: Vec<String> = package_ids.into_iter().map(|id| id.trim().to_string()).filter(|id| !id.is_empty()).collect();
    if normalized_ids.is_empty() {
        return Err(common_message_current("backend.errors.packageIdEmpty"));
    }

    let catalog_config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&catalog_config_dir).map_err(|e| e.to_string())?;
    let settings_path = catalog_config_dir.join("settings.json");
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    settings.deprecated_notice_dismissed_ids.retain(|id| !id.trim().is_empty());
    settings.deprecated_notice_dismissed_ids.extend(normalized_ids);
    settings.deprecated_notice_dismissed_ids.sort_unstable();
    settings.deprecated_notice_dismissed_ids.dedup();
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    Ok(settings.deprecated_notice_dismissed_ids)
}

// aviutl2_rootの初期値を返す
#[tauri::command]
pub fn default_aviutl2_root() -> Result<String, String> {
    let mut root = std::env::var_os("PROGRAMFILES").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
    root.push("AviUtl2");
    Ok(pathbuf_to_string(&root))
}

// aviutl2_rootのパスを正規化して返す
fn resolve_aviutl_root(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return PathBuf::new();
    }
    let normalized = trimmed.replace('/', "\\");
    PathBuf::from(normalized)
}

// aviutl2_rootのパスを正規化して返す(JS用)
#[tauri::command]
pub fn resolve_aviutl2_root(raw: String) -> Result<String, String> {
    let resolved = resolve_aviutl_root(&raw);
    if resolved.as_os_str().is_empty() || !resolved.is_absolute() {
        Err(common_message_current("backend.errors.aviutlFolderRequired"))
    } else {
        Ok(pathbuf_to_string(&resolved))
    }
}

// AviUtl2 本体は <root>/data が存在すると自動でポータブルモード動作になる
#[tauri::command]
pub fn has_aviutl2_portable_data_dir(root: String) -> bool {
    let resolved = resolve_aviutl_root(&root);
    !resolved.as_os_str().is_empty() && resolved.is_absolute() && resolved.join("data").is_dir()
}

fn normalize_register_tag_suggestions_position(raw: &str) -> String {
    if raw.trim().eq_ignore_ascii_case("top") { "top".to_string() } else { "bottom".to_string() }
}

#[tauri::command]
pub async fn update_extension_settings(
    app: AppHandle,
    allow_aviutl_room_downloads: bool,
    allow_direct_url_downloads: bool,
    allow_google_drive_downloads: bool,
    allow_booth_downloads: bool,
    hide_download_restricted_packages: bool,
    max_extract_size_mb: Option<u64>,
    max_download_size_mb: Option<u64>,
    blocked_package_ids: Vec<String>,
    blocked_authors: Vec<String>,
    backup_mode: bool,
    backup_dir: String,
    register_tag_suggestions_position: Option<String>,
    register_show_pending_preview_in_home: Option<bool>,
    register_target_authors: Option<Vec<String>>,
    register_show_other_packages: Option<bool>,
    use_classic_package_card: Option<bool>,
    show_search_operator_suggestions: Option<bool>,
    confirm_deep_link_install: Option<bool>,
) -> Result<ExtensionSettingsPayload, String> {
    let settings_path = settings_file_path(&app)?;
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    settings.allow_aviutl_room_downloads = Some(allow_aviutl_room_downloads);
    settings.allow_direct_url_downloads = Some(allow_direct_url_downloads);
    settings.allow_google_drive_downloads = Some(allow_google_drive_downloads);
    settings.allow_booth_downloads = Some(allow_booth_downloads);
    settings.hide_download_restricted_packages = Some(hide_download_restricted_packages);
    if let Some(limit_mb) = max_extract_size_mb {
        settings.max_extract_size_mb = Some(normalize_max_extract_size_mb(Some(limit_mb)));
    }
    if let Some(limit_mb) = max_download_size_mb {
        settings.max_download_size_mb = Some(normalize_max_download_size_mb(Some(limit_mb)));
    }
    settings.blocked_package_ids = normalize_blocked_list(blocked_package_ids, false);
    settings.blocked_authors = normalize_blocked_list(blocked_authors, true);
    settings.backup_mode = backup_mode;
    let trimmed_backup_dir = backup_dir.trim();
    if trimmed_backup_dir.is_empty() {
        settings.backup_dir = PathBuf::new();
    } else {
        let candidate = PathBuf::from(trimmed_backup_dir.replace('/', "\\"));
        if !candidate.is_absolute()
            || candidate.components().any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("Backup directory must be an absolute path without parent traversal".to_string());
        }
        settings.backup_dir = candidate;
    }
    if let Some(pos) = register_tag_suggestions_position {
        settings.register_tag_suggestions_position = normalize_register_tag_suggestions_position(&pos);
    }
    if let Some(show_preview) = register_show_pending_preview_in_home {
        settings.register_show_pending_preview_in_home = Some(show_preview);
    }
    if let Some(target_authors) = register_target_authors {
        settings.register_target_authors = normalize_blocked_list(target_authors, true);
    }
    if let Some(show_other_packages) = register_show_other_packages {
        settings.register_show_other_packages = Some(show_other_packages);
    }
    if let Some(use_classic) = use_classic_package_card {
        settings.use_classic_package_card = Some(use_classic);
    }
    if let Some(show_operator_suggestions) = show_search_operator_suggestions {
        settings.show_search_operator_suggestions = Some(show_operator_suggestions);
    }
    if let Some(confirm_deep_link) = confirm_deep_link_install {
        settings.confirm_deep_link_install = Some(confirm_deep_link);
    }
    let resolved_tag_position = normalize_register_tag_suggestions_position(&settings.register_tag_suggestions_position);
    let resolved_show_pending_preview = settings.register_show_pending_preview_in_home.unwrap_or(true);
    let resolved_register_target_authors = normalize_blocked_list(settings.register_target_authors.clone(), true);
    settings.register_target_authors = resolved_register_target_authors.clone();
    let resolved_register_show_other_packages = settings.register_show_other_packages.unwrap_or(true);
    let resolved_use_classic_package_card = settings.use_classic_package_card.unwrap_or(false);
    let resolved_show_search_operator_suggestions = settings.show_search_operator_suggestions.unwrap_or(true);
    let resolved_confirm_deep_link_install = settings.confirm_deep_link_install.unwrap_or(true);
    let resolved_max_extract_size_mb = normalize_max_extract_size_mb(settings.max_extract_size_mb);
    let resolved_max_download_size_mb = normalize_max_download_size_mb(settings.max_download_size_mb);
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    sync_runtime_fs_scopes(&app, &settings);
    Ok(ExtensionSettingsPayload {
        allow_aviutl_room_downloads: settings.allow_aviutl_room_downloads.unwrap_or(true),
        allow_direct_url_downloads: settings.allow_direct_url_downloads.unwrap_or(true),
        allow_google_drive_downloads: settings.allow_google_drive_downloads.unwrap_or(true),
        allow_booth_downloads: settings.allow_booth_downloads.unwrap_or(true),
        hide_download_restricted_packages: settings.hide_download_restricted_packages.unwrap_or(false),
        max_extract_size_mb: resolved_max_extract_size_mb,
        max_download_size_mb: resolved_max_download_size_mb,
        blocked_package_ids: settings.blocked_package_ids,
        blocked_authors: settings.blocked_authors,
        backup_mode: settings.backup_mode,
        backup_dir: settings.backup_dir.to_string_lossy().to_string(),
        register_tag_suggestions_position: resolved_tag_position,
        register_show_pending_preview_in_home: resolved_show_pending_preview,
        register_target_authors: resolved_register_target_authors,
        register_show_other_packages: resolved_register_show_other_packages,
        use_classic_package_card: resolved_use_classic_package_card,
        show_search_operator_suggestions: resolved_show_search_operator_suggestions,
        confirm_deep_link_install: resolved_confirm_deep_link_install,
    })
}

#[tauri::command]
pub async fn update_sidebar_shortcut_overrides(app: AppHandle, overrides: std::collections::HashMap<String, ShortcutKeyBinding>) -> Result<std::collections::HashMap<String, ShortcutKeyBinding>, String> {
    let settings_path = settings_file_path(&app)?;
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    let mut normalized = std::collections::HashMap::new();
    for (id, binding) in overrides {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            continue;
        }
        let code = binding.code.trim().to_string();
        if code.is_empty() {
            // 空の code はショートカット削除 (未設定) として保存する
            normalized.insert(trimmed_id.to_string(), ShortcutKeyBinding::default());
            continue;
        }
        normalized.insert(trimmed_id.to_string(), ShortcutKeyBinding { code, ctrl: binding.ctrl, alt: binding.alt, shift: binding.shift });
    }
    settings.sidebar_shortcut_overrides = normalized;
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    Ok(settings.sidebar_shortcut_overrides)
}

#[tauri::command]
pub async fn update_sidebar_order(app: AppHandle, order: Vec<String>) -> Result<Vec<String>, String> {
    let settings_path = settings_file_path(&app)?;
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    let mut normalized = Vec::new();
    for id in order {
        let trimmed = id.trim().to_string();
        if trimmed.is_empty() || normalized.contains(&trimmed) {
            continue;
        }
        normalized.push(trimmed);
    }
    settings.sidebar_item_order = normalized;
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    Ok(settings.sidebar_item_order)
}

#[tauri::command]
pub async fn update_custom_shortcuts(app: AppHandle, shortcuts: Vec<CustomShortcut>) -> Result<Vec<CustomShortcut>, String> {
    let settings_path = settings_file_path(&app)?;
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    let mut normalized = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    for (index, item) in shortcuts.into_iter().enumerate() {
        let name = item.name.trim().to_string();
        let action_value = item.action_value.trim().to_string();
        if name.is_empty() || action_value.is_empty() {
            continue;
        }
        let action_type = match item.action_type.trim() {
            "url" => "url",
            "launch" => "launch",
            "openPath" => "openPath",
            "customLaunch" => "customLaunch",
            _ => continue,
        }
        .to_string();
        let icon_type = match item.icon_type.trim() {
            "png" => "png",
            _ => "lucide",
        }
        .to_string();
        let mut id = if item.id.trim().is_empty() { format!("custom-{}-{}", now_millis(), index) } else { item.id.trim().to_string() };
        while !seen_ids.insert(id.clone()) {
            id.push('x');
        }
        normalized.push(CustomShortcut {
            id,
            name,
            action_type,
            action_value,
            action_args: item.action_args.trim().to_string(),
            working_dir: item.working_dir.trim().to_string(),
            icon_type,
            icon_value: item.icon_value.trim().to_string(),
            icon_node: item.icon_node,
            key_code: item.key_code.trim().to_string(),
            key_ctrl: item.key_ctrl,
            key_alt: item.key_alt,
            key_shift: item.key_shift,
        });
    }
    settings.custom_shortcuts = normalized;
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    Ok(settings.custom_shortcuts)
}

#[tauri::command]
pub async fn import_custom_shortcut_icon(app: AppHandle, source_path: String) -> Result<String, String> {
    let source = PathBuf::from(source_path.trim());
    if !source.is_file() {
        return Err(format!("PNG file not found: {}", source.display()));
    }
    let is_png = source.extension().and_then(|ext| ext.to_str()).map(|ext| ext.eq_ignore_ascii_case("png")).unwrap_or(false);
    if !is_png {
        return Err("Only PNG files can be used as shortcut icons".to_string());
    }
    const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut header = [0u8; 8];
    {
        use std::io::Read;
        let mut f = fs::File::open(&source).map_err(|e| e.to_string())?;
        f.read_exact(&mut header).map_err(|_| "Only valid PNG files can be used as shortcut icons".to_string())?;
    }
    if header != PNG_SIGNATURE {
        return Err("Only valid PNG files can be used as shortcut icons".to_string());
    }
    let config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let icons_dir = config_dir.join("custom-shortcut-icons");
    fs::create_dir_all(&icons_dir).map_err(|e| e.to_string())?;
    let raw_name = source.file_name().and_then(|name| name.to_str()).unwrap_or("icon.png");
    let safe_name: String = raw_name
        .chars()
        .map(|c| if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c })
        .collect();
    let seq = ICON_IMPORT_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dest = icons_dir.join(format!("{}-{}-{}", now_millis(), seq, safe_name));
    fs::copy(&source, &dest).map_err(|e| e.to_string())?;
    Ok(pathbuf_to_string(&dest))
}

#[tauri::command]
pub async fn update_sidebar_visibility(app: AppHandle, hidden_items: Vec<String>) -> Result<Vec<String>, String> {
    let settings_path = settings_file_path(&app)?;
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    let mut normalized: Vec<String> = hidden_items.into_iter().map(|id| id.trim().to_string()).filter(|id| !id.is_empty()).collect();
    normalized.sort_unstable();
    normalized.dedup();
    settings.hidden_sidebar_items = normalized;
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    Ok(settings.hidden_sidebar_items)
}

#[tauri::command]
pub async fn get_aviutl2_profiles(app: AppHandle) -> Result<Aviutl2ProfilesPayload, String> {
    let settings_path = settings_file_path(&app)?;
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    if sync_profiles(&mut settings) {
        settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    }
    Ok(profiles_payload(&settings))
}

#[tauri::command]
pub async fn add_aviutl2_profile(app: AppHandle, name: String, aviutl2_root: String, is_portable_mode: bool) -> Result<Aviutl2ProfilesPayload, String> {
    let settings_path = settings_file_path(&app)?;
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    let locale = UiLocale::parse(&settings.locale);
    let trimmed_root = aviutl2_root.trim();
    if trimmed_root.is_empty() {
        return Err(common_message(locale, "backend.errors.aviutlFolderRequired"));
    }
    let root_path = resolve_aviutl_root(trimmed_root);
    if !root_path.is_absolute() {
        return Err(common_message(locale, "backend.errors.aviutlFolderRequired"));
    }
    sync_profiles(&mut settings);
    let key = normalize_root_key(&root_path);
    if settings.aviutl2_profiles.iter().any(|p| normalize_root_key(&p.aviutl2_root) == key) {
        return Err(common_message(locale, "backend.errors.profileDuplicate"));
    }
    let mut id = format!("profile-{}", now_millis());
    while settings.aviutl2_profiles.iter().any(|p| p.id == id) {
        id.push('x');
    }
    let trimmed_name = name.trim();
    let profile_name = if trimmed_name.is_empty() { profile_name_from_root(&root_path) } else { trimmed_name.to_string() };
    settings.aviutl2_profiles.push(Aviutl2Profile {
        id,
        name: profile_name,
        aviutl2_root: root_path,
        is_portable_mode,
    });
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    sync_runtime_fs_scopes(&app, &settings);
    Ok(profiles_payload(&settings))
}

#[tauri::command]
pub async fn update_aviutl2_profile(app: AppHandle, id: String, name: String, aviutl2_root: String, is_portable_mode: bool) -> Result<Aviutl2ProfilesPayload, String> {
    let catalog_config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let settings_path = settings_file_path(&app)?;
    let (payload, sync_profile_id) = {
        let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut settings = Settings::load_for_mutation(&settings_path)?;
        let locale = UiLocale::parse(&settings.locale);
        let trimmed_root = aviutl2_root.trim();
        if trimmed_root.is_empty() {
            return Err(common_message(locale, "backend.errors.aviutlFolderRequired"));
        }
        let root_path = resolve_aviutl_root(trimmed_root);
        if !root_path.is_absolute() {
            return Err(common_message(locale, "backend.errors.aviutlFolderRequired"));
        }
        sync_profiles(&mut settings);
        if !settings.aviutl2_profiles.iter().any(|p| p.id == id) {
            return Err(common_message(locale, "backend.errors.profileNotFound"));
        }
        let key = normalize_root_key(&root_path);
        if settings.aviutl2_profiles.iter().any(|p| p.id != id && normalize_root_key(&p.aviutl2_root) == key) {
            return Err(common_message(locale, "backend.errors.profileDuplicate"));
        }
        let is_active = settings.active_aviutl2_profile_id == id;
        if is_active
            && (normalize_root_key(&settings.aviutl2_root) != key || settings.is_portable_mode != is_portable_mode)
            && has_active_package_operations()
        {
            return Err(common_message(locale, "backend.errors.profileBusy"));
        }
        let trimmed_name = name.trim();
        let resolved_name = if trimmed_name.is_empty() { profile_name_from_root(&root_path) } else { trimmed_name.to_string() };
        if let Some(profile) = settings.aviutl2_profiles.iter_mut().find(|p| p.id == id) {
            profile.name = resolved_name;
            profile.aviutl2_root = root_path.clone();
            profile.is_portable_mode = is_portable_mode;
        }
        let sync_id = if is_active {
            settings.aviutl2_root = root_path;
            settings.is_portable_mode = is_portable_mode;
            Some(finalize_settings(&app, &mut settings, &settings_path, &catalog_config_dir).map_err(|e| e.to_string())?)
        } else {
            settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
            sync_runtime_fs_scopes(&app, &settings);
            None
        };
        (profiles_payload(&settings), sync_id)
    };
    if let Some(profile_id) = sync_profile_id {
        crate::sync_active_installed_mirror(&app, &profile_id);
    }
    Ok(payload)
}

// 登録済み AviUtl2 環境を削除 (使用中の環境は削除不可)
#[tauri::command]
pub async fn remove_aviutl2_profile(app: AppHandle, id: String) -> Result<Aviutl2ProfilesPayload, String> {
    let settings_path = settings_file_path(&app)?;
    let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = Settings::load_for_mutation(&settings_path)?;
    let locale = UiLocale::parse(&settings.locale);
    sync_profiles(&mut settings);
    if settings.active_aviutl2_profile_id == id {
        return Err(common_message(locale, "backend.errors.profileActiveCannotRemove"));
    }
    if !settings.aviutl2_profiles.iter().any(|p| p.id == id) {
        return Err(common_message(locale, "backend.errors.profileNotFound"));
    }
    settings.aviutl2_profiles.retain(|p| p.id != id);
    settings.save_to_file(&settings_path).map_err(|e| e.to_string())?;
    Ok(profiles_payload(&settings))
}

// 使用する AviUtl2 環境を切り替え APP_DIR と設定を更新
#[tauri::command]
pub async fn set_active_aviutl2_profile(app: AppHandle, id: String) -> Result<Aviutl2ProfilesPayload, String> {
    let catalog_config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let settings_path = settings_file_path(&app)?;
    let (payload, active_profile_id) = {
        let _settings_guard = SETTINGS_FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut settings = Settings::load_for_mutation(&settings_path)?;
        let locale = UiLocale::parse(&settings.locale);
        sync_profiles(&mut settings);
        if has_active_package_operations() {
            return Err(common_message(locale, "backend.errors.profileBusy"));
        }
        let profile = settings.aviutl2_profiles.iter().find(|p| p.id == id).cloned().ok_or_else(|| common_message(locale, "backend.errors.profileNotFound"))?;
        settings.active_aviutl2_profile_id = profile.id.clone();
        settings.aviutl2_root = profile.aviutl2_root.clone();
        settings.is_portable_mode = profile.is_portable_mode;
        let sync_id = finalize_settings(&app, &mut settings, &settings_path, &catalog_config_dir).map_err(|e| e.to_string())?;
        (profiles_payload(&settings), sync_id)
    };
    crate::sync_active_installed_mirror(&app, &active_profile_id);
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_preserve_custom_fields_even_after_upstream_overwrites_settings_json() {
        let dir = std::env::temp_dir().join(format!("aviutl2-catalog-settings-test-{}", now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let settings_path = dir.join("settings.json");

        fs::write(
            &settings_path,
            r#"{"aviutl2_root":"C:\\AviUtl2\\test_env","is_portable_mode":true,"theme":"darkmode"}"#,
        )
        .unwrap();
        let mut loaded = Settings::load_from_file_checked(&settings_path).unwrap().unwrap();
        assert_eq!(loaded.aviutl2_root, PathBuf::from(r"C:\AviUtl2\test_env"));
        assert!(loaded.is_portable_mode);

        // 改造版独自設定を保存する (None の Option<bool> は JSON に null 出力されない)
        loaded.hidden_sidebar_items = vec!["links".to_string()];
        loaded.backup_mode = true;
        loaded.allow_aviutl_room_downloads = None;
        loaded.allow_direct_url_downloads = None;
        loaded.hide_download_restricted_packages = None;
        loaded.use_classic_package_card = None;
        loaded.show_search_operator_suggestions = None;
        loaded.register_target_authors = Vec::new();
        loaded.register_show_other_packages = None;
        loaded.local_mode_enabled = true;
        loaded.local_manifest_path = PathBuf::from(r"C:\legacy\index.json");
        loaded.save_to_file(&settings_path).unwrap();

        let custom_raw = fs::read_to_string(dir.join("custom-settings.json")).unwrap();
        assert!(!custom_raw.contains("allow_aviutl_room_downloads"));
        assert!(!custom_raw.contains("allow_direct_url_downloads"));
        assert!(!custom_raw.contains("hide_download_restricted_packages"));
        assert!(!custom_raw.contains("use_classic_package_card"));
        assert!(!custom_raw.contains("show_search_operator_suggestions"));
        assert!(!custom_raw.contains("register_target_authors"));
        assert!(!custom_raw.contains("register_show_other_packages"));
        assert!(!custom_raw.contains("catalog_source_kind"));
        assert!(!custom_raw.contains("local_mode_enabled"));
        assert!(!custom_raw.contains("local_manifest_path"));

        // 本家版が settings.json を最小構成で上書きしても custom-settings.json から全設定を復元できる
        fs::write(
            &settings_path,
            r#"{"aviutl2_root":"C:\\AviUtl2\\test_env","is_portable_mode":true,"theme":"darkmode"}"#,
        )
        .unwrap();
        let reloaded = Settings::load_from_file_checked(&settings_path).unwrap().unwrap();
        assert_eq!(reloaded.hidden_sidebar_items, vec!["links".to_string()]);
        assert!(reloaded.backup_mode);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn falls_back_to_settings_json_when_custom_settings_is_corrupt() {
        let dir = std::env::temp_dir().join(format!("aviutl2-catalog-corrupt-test-{}", now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let settings_path = dir.join("settings.json");
        let custom_path = dir.join("custom-settings.json");

        fs::write(
            &settings_path,
            r#"{"aviutl2_root":"C:\\AviUtl2\\test_env","is_portable_mode":true,"theme":"lightmode"}"#,
        )
        .unwrap();
        fs::write(&custom_path, "{broken json").unwrap();

        let loaded = Settings::load_from_file_checked(&settings_path).unwrap().unwrap();
        assert_eq!(loaded.aviutl2_root, PathBuf::from(r"C:\AviUtl2\test_env"));
        assert_eq!(loaded.theme, "lightmode");
        assert!(!custom_path.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_relative_aviutl_root_paths() {
        assert!(!resolve_aviutl_root("AviUtl2").is_absolute());
        assert!(!resolve_aviutl_root("./AviUtl2").is_absolute());
        assert!(!resolve_aviutl_root("C:AviUtl2").is_absolute());
        assert!(resolve_aviutl_root(r"C:\AviUtl2\env1").is_absolute());
        assert!(resolve_aviutl_root("C:/AviUtl2/env1").is_absolute());
    }

    #[test]
    fn normalizes_max_extract_size_mb_within_bounds() {
        assert_eq!(normalize_max_extract_size_mb(None), DEFAULT_MAX_EXTRACT_SIZE_MB);
        assert_eq!(normalize_max_extract_size_mb(Some(0)), MIN_MAX_EXTRACT_SIZE_MB);
        assert_eq!(normalize_max_extract_size_mb(Some(10)), MIN_MAX_EXTRACT_SIZE_MB);
        assert_eq!(normalize_max_extract_size_mb(Some(4096)), 4096);
        assert_eq!(normalize_max_extract_size_mb(Some(999_999)), MAX_MAX_EXTRACT_SIZE_MB);
    }

    #[test]
    fn tracks_package_operation_locks_and_checks_profile_matches() {
        let lock = begin_package_operation_lock().unwrap();
        assert!(has_active_package_operations());
        assert!(!has_active_package_operations_except(Some(&lock.token)));
        assert!(has_active_package_operations_except(Some("other-token")));
        assert!(ensure_profile_matches(Some(&lock.profile_id)).is_ok());
        assert!(ensure_profile_matches(Some("nonexistent-other-profile")).is_err());
        end_package_operation_lock(lock.token.clone()).unwrap();
        assert!(!has_active_package_operations());
        assert!(end_package_operation_lock(lock.token).is_err());
    }

    #[test]
    fn detects_portable_data_dir_under_aviutl2_root() {
        let dir = std::env::temp_dir().join(format!("aviutl2-portable-detect-{}", now_millis()));
        fs::create_dir_all(&dir).unwrap();
        assert!(!has_aviutl2_portable_data_dir(dir.to_string_lossy().into_owned()));
        assert!(!has_aviutl2_portable_data_dir("relative/path".to_string()));
        fs::create_dir_all(dir.join("data")).unwrap();
        assert!(has_aviutl2_portable_data_dir(dir.to_string_lossy().into_owned()));
        let _ = fs::remove_dir_all(&dir);
    }
}
