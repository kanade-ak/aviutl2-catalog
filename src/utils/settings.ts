import * as tauriFs from '@tauri-apps/plugin-fs';
import * as z from 'zod';
import { formatUnknownError } from './errors';
import { logError } from './logging';

const CUSTOM_SETTINGS_FILE = 'custom-settings.json';
const SETTINGS_FILE = 'settings.json';

const optionalString = z.preprocess((v) => (v === null ? undefined : v), z.string().optional());
const optionalBoolean = z.preprocess((v) => (v === null ? undefined : v), z.boolean().optional());
const optionalNumber = z.preprocess((v) => (v === null ? undefined : v), z.number().finite().optional());
const optionalStringArray = z.preprocess((v) => (v === null ? undefined : v), z.array(z.string()).optional());

const settingsFileSchema = z.object({
  theme: optionalString,
  locale: optionalString,
  aviutl2_root: optionalString,
  is_portable_mode: optionalBoolean,
  init_setup_completed: optionalBoolean,
  package_state_opt_out: optionalBoolean,
  package_updates_paused_ids: optionalStringArray,
  deprecated_notice_dismissed_ids: optionalStringArray,
  local_mode_enabled: optionalBoolean,
  local_manifest_path: optionalString,
  catalog_source_kind: z.preprocess(
    (v) => (v === null || v === '' ? undefined : v),
    z.enum(['official', 'github', 'local']).optional(),
  ),
  catalog_repository: optionalString,
  catalog_ref: optionalString,
  catalog_local_index_path: optionalString,
  catalog_index_url: optionalString,
  catalog_commit_sha: optionalString,
  allow_aviutl_room_downloads: optionalBoolean,
  allow_direct_url_downloads: optionalBoolean,
  allow_google_drive_downloads: optionalBoolean,
  allow_booth_downloads: optionalBoolean,
  hide_download_restricted_packages: optionalBoolean,
  max_extract_size_mb: optionalNumber,
  max_download_size_mb: optionalNumber,
  blocked_package_ids: optionalStringArray,
  blocked_authors: optionalStringArray,
  hidden_sidebar_items: optionalStringArray,
  custom_shortcuts: z.preprocess((v) => (v === null ? undefined : v), z.array(z.unknown()).optional()),
  sidebar_shortcut_overrides: z.preprocess(
    (v) => (v === null ? undefined : v),
    z.record(z.string(), z.unknown()).optional(),
  ),
  sidebar_item_order: optionalStringArray,
  backup_mode: optionalBoolean,
  backup_dir: optionalString,
  register_tag_suggestions_position: optionalString,
  register_show_pending_preview_in_home: optionalBoolean,
  register_target_authors: optionalStringArray,
  register_show_other_packages: optionalBoolean,
  use_classic_package_card: optionalBoolean,
  show_search_operator_suggestions: optionalBoolean,
  confirm_deep_link_install: optionalBoolean,
});

export type AppSettings = Partial<z.infer<typeof settingsFileSchema>>;

// 一部のフィールドが壊れていても他の正常な設定値まで失われないようにフィールド単位で救済する
function parseSettingsSafely(rawObject: Record<string, unknown>): { settings: AppSettings; invalidKeys: string[] } {
  const shape = settingsFileSchema.shape;
  const out: Record<string, unknown> = {};
  const invalidKeys: string[] = [];

  for (const [key, fieldSchema] of Object.entries(shape)) {
    if (!Object.prototype.hasOwnProperty.call(rawObject, key)) continue;
    const result = fieldSchema.safeParse(rawObject[key]);
    if (result.success) {
      if (result.data !== undefined) {
        out[key] = result.data;
      }
    } else {
      invalidKeys.push(key);
    }
  }

  return { settings: out as AppSettings, invalidKeys };
}

const SETTINGS_FILE_CANDIDATES = [CUSTOM_SETTINGS_FILE, SETTINGS_FILE] as const;

type ReadSettingsFileResult =
  | { status: 'missing' }
  | { status: 'ok'; settings: AppSettings }
  | { status: 'error'; file: string; detail: string };

async function readSettingsCandidate(file: string): Promise<ReadSettingsFileResult> {
  try {
    const hasFile = await tauriFs.exists(file, { baseDir: tauriFs.BaseDirectory.AppConfig });
    if (!hasFile) return { status: 'missing' };
    const raw = await tauriFs.readTextFile(file, { baseDir: tauriFs.BaseDirectory.AppConfig });
    const data: unknown = JSON.parse(raw || '{}');
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      const detail = `invalid ${file} root shape`;
      try {
        await logError(`[getSettings] ${detail}`);
      } catch {}
      return { status: 'error', file, detail };
    }

    const parsed = settingsFileSchema.safeParse(data);
    if (parsed.success) {
      return { status: 'ok', settings: parsed.data };
    }

    const recovered = parseSettingsSafely(data as Record<string, unknown>);
    try {
      await logError(
        `[getSettings] invalid fields in ${file} (${recovered.invalidKeys.join(', ') || 'unknown'}); recovered valid fields`,
      );
    } catch {}
    return { status: 'ok', settings: recovered.settings };
  } catch (e: unknown) {
    const detail = formatUnknownError(e);
    try {
      await logError(`[getSettings] failed reading ${file}: ${detail}`);
    } catch {}
    return { status: 'error', file, detail };
  }
}

/**
 * 設定ファイルを読み込む。custom-settings.json が破損/読込不能なら settings.json へフォールバックする。
 * 存在する設定ファイルがすべて読めなかった場合は例外を投げる (存在しない場合のみ空オブジェクト)。
 */
export async function getSettingsStrict(): Promise<AppSettings> {
  const errors: string[] = [];
  for (const file of SETTINGS_FILE_CANDIDATES) {
    const result = await readSettingsCandidate(file);
    if (result.status === 'ok') {
      return result.settings;
    }
    if (result.status === 'error') {
      errors.push(`${result.file}: ${result.detail}`);
    }
  }
  if (errors.length > 0) {
    throw new Error(`Failed to load settings file (${errors.join('; ')})`);
  }
  return {};
}

export async function getSettings(): Promise<AppSettings> {
  try {
    return await getSettingsStrict();
  } catch (e: unknown) {
    try {
      await logError(`[getSettings] failed: ${formatUnknownError(e)}`);
    } catch {}
    return {};
  }
}
