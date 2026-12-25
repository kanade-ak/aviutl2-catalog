import { normalizeUiLocale, type SupportedUiLocale } from '@/i18n/uiLocale';
import { resolveCatalogSource, toCatalogSourceSettings, type CatalogSourceKind } from './catalogSource';
import { ipc } from './invokeIpc';
import { getSettingsStrict, type AppSettings } from './settings';

export const DEFAULT_APP_THEME = 'darkmode';

export interface AppSettingsDraft {
  aviutl2Root?: string | null;
  isPortableMode?: boolean | null;
  theme?: string | null;
  locale?: string | null;
  packageStateOptOut?: boolean | null;
  localModeEnabled?: boolean | null;
  localManifestPath?: string | null;
  catalogSourceKind?: CatalogSourceKind | null;
  catalogRepository?: string | null;
  catalogRef?: string | null;
  catalogLocalIndexPath?: string | null;
  catalogCommitSha?: string | null;
  operationLockToken?: string | null;
  initSetupCompleted?: boolean | null;
}

interface UpdateAppSettingsPayload {
  aviutl2Root: string;
  isPortableMode: boolean;
  theme: string;
  locale: SupportedUiLocale;
  packageStateOptOut: boolean;
  localModeEnabled: boolean;
  localManifestPath: string;
  catalogSourceKind: CatalogSourceKind;
  catalogRepository: string;
  catalogRef: string;
  catalogLocalIndexPath: string;
  catalogIndexUrl: string;
  catalogCommitSha: string;
  operationLockToken?: string;
  initSetupCompleted?: boolean;
}

export function normalizeTheme(value: unknown): string {
  return String(value || '').trim() === 'lightmode' ? 'lightmode' : DEFAULT_APP_THEME;
}

export function resolveAppSettingsUpdate(
  draft: AppSettingsDraft,
  persisted: AppSettings = {},
): UpdateAppSettingsPayload {
  const aviutl2Root = String(draft.aviutl2Root ?? persisted.aviutl2_root ?? '').trim();
  const legacyLocal = draft.localModeEnabled ?? persisted.local_mode_enabled;
  const source = resolveCatalogSource({
    ...persisted,
    catalog_source_kind:
      draft.catalogSourceKind ??
      (persisted.catalog_source_kind || undefined) ??
      (legacyLocal === undefined ? undefined : legacyLocal ? 'local' : 'official'),
    catalog_repository: draft.catalogRepository ?? persisted.catalog_repository,
    catalog_ref: draft.catalogRef ?? persisted.catalog_ref,
    catalog_local_index_path:
      draft.catalogLocalIndexPath ??
      persisted.catalog_local_index_path ??
      (legacyLocal ? (draft.localManifestPath ?? persisted.local_manifest_path) : undefined),
    catalog_commit_sha: draft.catalogCommitSha ?? persisted.catalog_commit_sha,
  });
  const sourceSettings = toCatalogSourceSettings(source);

  return {
    aviutl2Root,
    isPortableMode: Boolean(draft.isPortableMode ?? persisted.is_portable_mode),
    theme: normalizeTheme(draft.theme ?? persisted.theme),
    locale: normalizeUiLocale(draft.locale ?? persisted.locale),
    packageStateOptOut: Boolean(draft.packageStateOptOut ?? persisted.package_state_opt_out),
    localModeEnabled: false,
    localManifestPath: '',
    catalogSourceKind: sourceSettings.catalog_source_kind,
    catalogRepository: sourceSettings.catalog_repository,
    catalogRef: sourceSettings.catalog_ref,
    catalogLocalIndexPath: sourceSettings.catalog_local_index_path,
    catalogIndexUrl: sourceSettings.catalog_index_url,
    catalogCommitSha: sourceSettings.catalog_commit_sha,
    operationLockToken: draft.operationLockToken?.trim() || undefined,
    ...(typeof draft.initSetupCompleted === 'boolean' ? { initSetupCompleted: draft.initSetupCompleted } : {}),
  };
}

export async function updateAppSettings(draft: AppSettingsDraft): Promise<boolean> {
  const payload = resolveAppSettingsUpdate(draft, await getSettingsStrict());
  await ipc.updateSettings(payload);
  return true;
}
