import { useMemo, useSyncExternalStore } from 'react';
import { ipc } from './invokeIpc';
import { getSettingsStrict, type AppSettings } from './settings';
import { normalize } from './text';

export type RegisterTagSuggestionsPosition = 'top' | 'bottom';

export const DEFAULT_MAX_EXTRACT_SIZE_MB = 2048;
export const MIN_MAX_EXTRACT_SIZE_MB = 64;
export const MAX_MAX_EXTRACT_SIZE_MB = 102400;
export const DEFAULT_MAX_DOWNLOAD_SIZE_MB = 4096;
export const MIN_MAX_DOWNLOAD_SIZE_MB = 1;
export const MAX_MAX_DOWNLOAD_SIZE_MB = 102400;

export function normalizeMaxDownloadSizeMb(raw: unknown): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_MAX_DOWNLOAD_SIZE_MB;
  return Math.min(MAX_MAX_DOWNLOAD_SIZE_MB, Math.max(MIN_MAX_DOWNLOAD_SIZE_MB, Math.round(value)));
}

export function normalizeMaxExtractSizeMb(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_MAX_EXTRACT_SIZE_MB;
  return Math.min(MAX_MAX_EXTRACT_SIZE_MB, Math.max(MIN_MAX_EXTRACT_SIZE_MB, Math.round(num)));
}

export interface ExtensionSettingsPayload {
  allowAviutlRoomDownloads: boolean;
  allowDirectUrlDownloads: boolean;
  allowGoogleDriveDownloads: boolean;
  allowBoothDownloads: boolean;
  hideDownloadRestrictedPackages: boolean;
  maxExtractSizeMb: number;
  maxDownloadSizeMb: number;
  blockedPackageIds: string[];
  blockedAuthors: string[];
  backupMode: boolean;
  backupDir: string;
  registerTagSuggestionsPosition: RegisterTagSuggestionsPosition;
  registerShowPendingPreviewInHome: boolean;
  registerTargetAuthors: string[];
  registerShowOtherPackages: boolean;
  useClassicPackageCard: boolean;
  showSearchOperatorSuggestions: boolean;
  confirmDeepLinkInstall: boolean;
}

export function normalizeRegisterTagSuggestionsPosition(raw: unknown): RegisterTagSuggestionsPosition {
  return String(raw ?? '')
    .trim()
    .toLowerCase() === 'top'
    ? 'top'
    : 'bottom';
}

export interface ExtensionSettingsState extends ExtensionSettingsPayload {
  loaded: boolean;
}

function normalizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map((value) => String(value ?? '').trim()).filter(Boolean))).toSorted((a, b) =>
    a.localeCompare(b),
  );
}

export function normalizeAuthorList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of raw) {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) continue;
    const key = normalize(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out.toSorted((a, b) => a.localeCompare(b));
}

export function extensionSettingsFromAppSettings(settings: AppSettings): ExtensionSettingsPayload {
  return {
    allowAviutlRoomDownloads: settings.allow_aviutl_room_downloads !== false,
    allowDirectUrlDownloads: settings.allow_direct_url_downloads !== false,
    allowGoogleDriveDownloads: settings.allow_google_drive_downloads !== false,
    allowBoothDownloads: settings.allow_booth_downloads !== false,
    hideDownloadRestrictedPackages: settings.hide_download_restricted_packages === true,
    maxExtractSizeMb: normalizeMaxExtractSizeMb(settings.max_extract_size_mb),
    maxDownloadSizeMb: normalizeMaxDownloadSizeMb(settings.max_download_size_mb),
    blockedPackageIds: normalizeIdList(settings.blocked_package_ids),
    blockedAuthors: normalizeAuthorList(settings.blocked_authors),
    backupMode: settings.backup_mode === true,
    backupDir: String(settings.backup_dir ?? '').trim(),
    registerTagSuggestionsPosition: normalizeRegisterTagSuggestionsPosition(settings.register_tag_suggestions_position),
    registerShowPendingPreviewInHome: settings.register_show_pending_preview_in_home !== false,
    registerTargetAuthors: normalizeAuthorList(settings.register_target_authors),
    registerShowOtherPackages: settings.register_show_other_packages !== false,
    useClassicPackageCard: settings.use_classic_package_card === true,
    showSearchOperatorSuggestions: settings.show_search_operator_suggestions !== false,
    confirmDeepLinkInstall: settings.confirm_deep_link_install !== false,
  };
}

let storeState: ExtensionSettingsState = {
  loaded: false,
  allowAviutlRoomDownloads: true,
  allowDirectUrlDownloads: true,
  allowGoogleDriveDownloads: true,
  allowBoothDownloads: true,
  hideDownloadRestrictedPackages: false,
  maxExtractSizeMb: DEFAULT_MAX_EXTRACT_SIZE_MB,
  maxDownloadSizeMb: DEFAULT_MAX_DOWNLOAD_SIZE_MB,
  blockedPackageIds: [],
  blockedAuthors: [],
  backupMode: false,
  backupDir: '',
  registerTagSuggestionsPosition: 'bottom',
  registerShowPendingPreviewInHome: true,
  registerTargetAuthors: [],
  registerShowOtherPackages: true,
  useClassicPackageCard: false,
  showSearchOperatorSuggestions: true,
  confirmDeepLinkInstall: true,
};
let loadPromise: Promise<void> | null = null;
let mutationQueue: Promise<unknown> = Promise.resolve();
const storeListeners = new Set<() => void>();

function emitStoreChange(): void {
  storeListeners.forEach((listener) => {
    try {
      listener();
    } catch {}
  });
}

function setStoreState(patch: Partial<ExtensionSettingsState>): void {
  storeState = { ...storeState, ...patch };
  emitStoreChange();
}

function currentPayload(): ExtensionSettingsPayload {
  return {
    allowAviutlRoomDownloads: storeState.allowAviutlRoomDownloads,
    allowDirectUrlDownloads: storeState.allowDirectUrlDownloads,
    allowGoogleDriveDownloads: storeState.allowGoogleDriveDownloads,
    allowBoothDownloads: storeState.allowBoothDownloads,
    hideDownloadRestrictedPackages: storeState.hideDownloadRestrictedPackages,
    maxExtractSizeMb: storeState.maxExtractSizeMb,
    maxDownloadSizeMb: storeState.maxDownloadSizeMb,
    blockedPackageIds: storeState.blockedPackageIds,
    blockedAuthors: storeState.blockedAuthors,
    backupMode: storeState.backupMode,
    backupDir: storeState.backupDir,
    registerTagSuggestionsPosition: storeState.registerTagSuggestionsPosition,
    registerShowPendingPreviewInHome: storeState.registerShowPendingPreviewInHome,
    registerTargetAuthors: storeState.registerTargetAuthors,
    registerShowOtherPackages: storeState.registerShowOtherPackages,
    useClassicPackageCard: storeState.useClassicPackageCard,
    showSearchOperatorSuggestions: storeState.showSearchOperatorSuggestions,
    confirmDeepLinkInstall: storeState.confirmDeepLinkInstall,
  };
}

function normalizePayload(raw: unknown): ExtensionSettingsPayload {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<ExtensionSettingsPayload>;
  return {
    allowAviutlRoomDownloads: value.allowAviutlRoomDownloads !== false,
    allowDirectUrlDownloads: value.allowDirectUrlDownloads !== false,
    allowGoogleDriveDownloads: value.allowGoogleDriveDownloads !== false,
    allowBoothDownloads: value.allowBoothDownloads !== false,
    hideDownloadRestrictedPackages: value.hideDownloadRestrictedPackages === true,
    maxExtractSizeMb: normalizeMaxExtractSizeMb(value.maxExtractSizeMb),
    maxDownloadSizeMb: normalizeMaxDownloadSizeMb(value.maxDownloadSizeMb),
    blockedPackageIds: normalizeIdList(value.blockedPackageIds),
    blockedAuthors: normalizeAuthorList(value.blockedAuthors),
    backupMode: value.backupMode === true,
    backupDir: String(value.backupDir ?? '').trim(),
    registerTagSuggestionsPosition: normalizeRegisterTagSuggestionsPosition(value.registerTagSuggestionsPosition),
    registerShowPendingPreviewInHome: value.registerShowPendingPreviewInHome !== false,
    registerTargetAuthors: normalizeAuthorList(value.registerTargetAuthors),
    registerShowOtherPackages: value.registerShowOtherPackages !== false,
    useClassicPackageCard: value.useClassicPackageCard === true,
    showSearchOperatorSuggestions: value.showSearchOperatorSuggestions !== false,
    confirmDeepLinkInstall: value.confirmDeepLinkInstall !== false,
  };
}

function loadExtensionSettingsInternal(): Promise<void> {
  if (storeState.loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const settings = await getSettingsStrict();
        setStoreState({ loaded: true, ...extensionSettingsFromAppSettings(settings) });
      } catch (error) {
        // 一時失敗で fail-open 固定しないよう再試行可能にする
        loadPromise = null;
        throw error;
      }
    })();
  }
  return loadPromise;
}

/** インストール/ダウンロードポリシー/バックアップ判定などクリティカル経路向け。設定読み込み失敗時は既定値で続行せず例外を投げる (fail-closed)。 */
export async function ensureExtensionSettingsLoadedStrict(): Promise<void> {
  await loadExtensionSettingsInternal();
}

export async function ensureExtensionSettingsLoaded(): Promise<void> {
  try {
    await loadExtensionSettingsInternal();
  } catch {
    // UI 購読など非クリティカルな参照はエラーを握りつぶし次回再試行する
  }
}

async function persistPayload(next: ExtensionSettingsPayload): Promise<void> {
  const response = await ipc.updateExtensionSettings({
    allowAviutlRoomDownloads: next.allowAviutlRoomDownloads,
    allowDirectUrlDownloads: next.allowDirectUrlDownloads,
    allowGoogleDriveDownloads: next.allowGoogleDriveDownloads,
    allowBoothDownloads: next.allowBoothDownloads,
    hideDownloadRestrictedPackages: next.hideDownloadRestrictedPackages,
    maxExtractSizeMb: next.maxExtractSizeMb,
    maxDownloadSizeMb: next.maxDownloadSizeMb,
    blockedPackageIds: next.blockedPackageIds,
    blockedAuthors: next.blockedAuthors,
    backupMode: next.backupMode,
    backupDir: next.backupDir,
    registerTagSuggestionsPosition: next.registerTagSuggestionsPosition,
    registerShowPendingPreviewInHome: next.registerShowPendingPreviewInHome,
    registerTargetAuthors: next.registerTargetAuthors,
    registerShowOtherPackages: next.registerShowOtherPackages,
    useClassicPackageCard: next.useClassicPackageCard,
    showSearchOperatorSuggestions: next.showSearchOperatorSuggestions,
    confirmDeepLinkInstall: next.confirmDeepLinkInstall,
  });
  setStoreState({ loaded: true, ...normalizePayload(response) });
}

function enqueueMutation(build: (current: ExtensionSettingsPayload) => ExtensionSettingsPayload): Promise<void> {
  const run = async () => {
    await ensureExtensionSettingsLoadedStrict();
    const previous = currentPayload();
    const next = normalizePayload(build(previous));
    setStoreState(next);
    try {
      await persistPayload(next);
    } catch (error) {
      setStoreState(previous);
      throw error;
    }
  };
  const queued = mutationQueue.catch(() => undefined).then(run);
  mutationQueue = queued.catch(() => undefined);
  return queued;
}

export function setAllowAviutlRoomDownloads(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, allowAviutlRoomDownloads: Boolean(next) }));
}

export function setAllowDirectUrlDownloads(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, allowDirectUrlDownloads: Boolean(next) }));
}

export function setAllowGoogleDriveDownloads(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, allowGoogleDriveDownloads: Boolean(next) }));
}

export function setAllowBoothDownloads(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, allowBoothDownloads: Boolean(next) }));
}

export function setHideDownloadRestrictedPackages(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, hideDownloadRestrictedPackages: Boolean(next) }));
}

export function setMaxExtractSizeMb(next: number): Promise<void> {
  const value = normalizeMaxExtractSizeMb(next);
  return enqueueMutation((current) => ({ ...current, maxExtractSizeMb: value }));
}

export function setMaxDownloadSizeMb(next: number): Promise<void> {
  const value = normalizeMaxDownloadSizeMb(next);
  return enqueueMutation((current) => ({ ...current, maxDownloadSizeMb: value }));
}

export function setPackageBlocked(packageId: string, blocked: boolean): Promise<void> {
  const id = String(packageId || '').trim();
  if (!id) return Promise.resolve();
  return enqueueMutation((current) => ({
    ...current,
    blockedPackageIds: blocked
      ? normalizeIdList([...current.blockedPackageIds, id])
      : current.blockedPackageIds.filter((existing) => existing !== id),
  }));
}

export function setAuthorBlocked(author: string, blocked: boolean): Promise<void> {
  const name = String(author || '').trim();
  if (!name) return Promise.resolve();
  const key = normalize(name);
  return enqueueMutation((current) => ({
    ...current,
    blockedAuthors: blocked
      ? normalizeAuthorList([...current.blockedAuthors, name])
      : current.blockedAuthors.filter((existing) => normalize(existing) !== key),
  }));
}

export function setBackupMode(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, backupMode: Boolean(next) }));
}

export function setBackupDir(next: string): Promise<void> {
  const value = String(next ?? '').trim();
  return enqueueMutation((current) => ({ ...current, backupDir: value }));
}

export function setRegisterTagSuggestionsPosition(next: RegisterTagSuggestionsPosition): Promise<void> {
  const value = normalizeRegisterTagSuggestionsPosition(next);
  return enqueueMutation((current) => ({ ...current, registerTagSuggestionsPosition: value }));
}

export function setRegisterShowPendingPreviewInHome(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, registerShowPendingPreviewInHome: Boolean(next) }));
}

export function setRegisterTargetAuthors(next: string[]): Promise<void> {
  const normalized = normalizeAuthorList(next);
  return enqueueMutation((current) => ({ ...current, registerTargetAuthors: normalized }));
}

export function setRegisterShowOtherPackages(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, registerShowOtherPackages: Boolean(next) }));
}

export function setUseClassicPackageCard(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, useClassicPackageCard: Boolean(next) }));
}

export function setShowSearchOperatorSuggestions(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, showSearchOperatorSuggestions: Boolean(next) }));
}

export function setConfirmDeepLinkInstall(next: boolean): Promise<void> {
  return enqueueMutation((current) => ({ ...current, confirmDeepLinkInstall: Boolean(next) }));
}

export function getAllowAviutlRoomDownloadsSync(): boolean {
  return storeState.allowAviutlRoomDownloads;
}

export function getAllowDirectUrlDownloadsSync(): boolean {
  return storeState.allowDirectUrlDownloads;
}

export function getAllowGoogleDriveDownloadsSync(): boolean {
  return storeState.allowGoogleDriveDownloads;
}

export function getAllowBoothDownloadsSync(): boolean {
  return storeState.allowBoothDownloads;
}

export function getHideDownloadRestrictedPackagesSync(): boolean {
  return storeState.hideDownloadRestrictedPackages;
}

export function getMaxExtractSizeMbSync(): number {
  return storeState.maxExtractSizeMb;
}

export function getBackupModeSync(): boolean {
  return storeState.backupMode;
}

export function getBackupDirSync(): string {
  return storeState.backupDir;
}

export function getRegisterTagSuggestionsPositionSync(): RegisterTagSuggestionsPosition {
  return storeState.registerTagSuggestionsPosition;
}

export function getRegisterShowPendingPreviewInHomeSync(): boolean {
  return storeState.registerShowPendingPreviewInHome;
}

export function getRegisterTargetAuthorsSync(): string[] {
  return storeState.registerTargetAuthors;
}

export function getRegisterShowOtherPackagesSync(): boolean {
  return storeState.registerShowOtherPackages;
}

export function getUseClassicPackageCardSync(): boolean {
  return storeState.useClassicPackageCard;
}

export function getShowSearchOperatorSuggestionsSync(): boolean {
  return storeState.showSearchOperatorSuggestions;
}

export function getConfirmDeepLinkInstallSync(): boolean {
  return storeState.confirmDeepLinkInstall;
}

export function isItemBlocked(
  item: { id?: string; author?: string },
  blockedPackageIdSet: ReadonlySet<string>,
  blockedAuthorKeySet: ReadonlySet<string>,
): boolean {
  const id = String(item.id || '').trim();
  if (id && blockedPackageIdSet.has(id)) return true;
  const authorKey = normalize(item.author || '');
  return Boolean(authorKey) && blockedAuthorKeySet.has(authorKey);
}

function subscribeStore(listener: () => void): () => void {
  void ensureExtensionSettingsLoaded();
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): ExtensionSettingsState {
  return storeState;
}

export function useExtensionSettings() {
  const snapshot = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
  const blockedPackageIdSet = useMemo(() => new Set(snapshot.blockedPackageIds), [snapshot.blockedPackageIds]);
  const blockedAuthorKeySet = useMemo(
    () => new Set(snapshot.blockedAuthors.map((author) => normalize(author))),
    [snapshot.blockedAuthors],
  );
  const registerTargetAuthorKeySet = useMemo(
    () => new Set(snapshot.registerTargetAuthors.map((author) => normalize(author)).filter(Boolean)),
    [snapshot.registerTargetAuthors],
  );

  return {
    loaded: snapshot.loaded,
    allowAviutlRoomDownloads: snapshot.allowAviutlRoomDownloads,
    allowDirectUrlDownloads: snapshot.allowDirectUrlDownloads,
    allowGoogleDriveDownloads: snapshot.allowGoogleDriveDownloads,
    allowBoothDownloads: snapshot.allowBoothDownloads,
    hideDownloadRestrictedPackages: snapshot.hideDownloadRestrictedPackages,
    maxExtractSizeMb: snapshot.maxExtractSizeMb,
    maxDownloadSizeMb: snapshot.maxDownloadSizeMb,
    blockedPackageIds: snapshot.blockedPackageIds,
    blockedAuthors: snapshot.blockedAuthors,
    backupMode: snapshot.backupMode,
    backupDir: snapshot.backupDir,
    registerTagSuggestionsPosition: snapshot.registerTagSuggestionsPosition,
    registerShowPendingPreviewInHome: snapshot.registerShowPendingPreviewInHome,
    registerTargetAuthors: snapshot.registerTargetAuthors,
    registerTargetAuthorKeySet,
    registerShowOtherPackages: snapshot.registerShowOtherPackages,
    useClassicPackageCard: snapshot.useClassicPackageCard,
    showSearchOperatorSuggestions: snapshot.showSearchOperatorSuggestions,
    confirmDeepLinkInstall: snapshot.confirmDeepLinkInstall,
    blockedPackageIdSet,
    blockedAuthorKeySet,
    setAllowAviutlRoomDownloads,
    setAllowDirectUrlDownloads,
    setAllowGoogleDriveDownloads,
    setAllowBoothDownloads,
    setHideDownloadRestrictedPackages,
    setMaxExtractSizeMb,
    setMaxDownloadSizeMb,
    setPackageBlocked,
    setAuthorBlocked,
    setBackupMode,
    setBackupDir,
    setRegisterTagSuggestionsPosition,
    setRegisterShowPendingPreviewInHome,
    setRegisterTargetAuthors,
    setRegisterShowOtherPackages,
    setUseClassicPackageCard,
    setShowSearchOperatorSuggestions,
    setConfirmDeepLinkInstall,
  };
}
