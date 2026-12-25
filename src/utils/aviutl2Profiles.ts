import { useSyncExternalStore } from 'react';
import { i18n } from '@/i18n';
import { formatUnknownError } from './errors';
import { ipc, type Aviutl2Profile, type Aviutl2ProfilesPayload } from './invokeIpc';
import { logError } from './logging';
import { assertCatalogSourceGeneration, getCatalogSourceGeneration } from './catalogSource';

export interface Aviutl2ProfilesState {
  loaded: boolean;
  busy: boolean;
  operationCount: number;
  profileGeneration: number;
  profiles: Aviutl2Profile[];
  activeProfileId: string;
}

let storeState: Aviutl2ProfilesState = {
  loaded: false,
  busy: false,
  operationCount: 0,
  profileGeneration: 0,
  profiles: [],
  activeProfileId: '',
};
let loadPromise: Promise<void> | null = null;
const storeListeners = new Set<() => void>();
const profileSwitchListeners = new Set<(profileId: string, generation: number) => void>();

function emitStoreChange(): void {
  storeListeners.forEach((listener) => {
    try {
      listener();
    } catch {}
  });
}

function emitProfileSwitch(profileId: string, generation: number): void {
  profileSwitchListeners.forEach((listener) => {
    try {
      listener(profileId, generation);
    } catch {}
  });
}

function setStoreState(patch: Partial<Aviutl2ProfilesState>): void {
  storeState = { ...storeState, ...patch };
  emitStoreChange();
}

function applyPayload(payload: Aviutl2ProfilesPayload | null | undefined, isExplicitChange = false): void {
  const prevActiveId = storeState.activeProfileId;
  const prevActiveProfile = storeState.profiles.find((p) => p.id === prevActiveId);
  const nextProfiles = Array.isArray(payload?.profiles) ? payload.profiles : [];
  const nextActiveId = String(payload?.activeProfileId || '');
  const nextActiveProfile = nextProfiles.find((p) => p.id === nextActiveId);
  const activeChanged =
    storeState.loaded &&
    (prevActiveId !== nextActiveId ||
      (isExplicitChange &&
        prevActiveProfile &&
        nextActiveProfile &&
        (prevActiveProfile.aviutl2Root !== nextActiveProfile.aviutl2Root ||
          prevActiveProfile.isPortableMode !== nextActiveProfile.isPortableMode)));
  const nextGeneration = activeChanged ? storeState.profileGeneration + 1 : storeState.profileGeneration;
  setStoreState({
    profiles: nextProfiles,
    activeProfileId: nextActiveId,
    loaded: true,
    profileGeneration: nextGeneration,
  });
  if (activeChanged) {
    emitProfileSwitch(nextActiveId, nextGeneration);
  }
}

function loadAviutl2ProfilesInternal(): Promise<void> {
  if (storeState.loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const payload = await ipc.getAviutl2Profiles();
        applyPayload(payload, false);
      } catch (error: unknown) {
        void logError(`[profiles] getAviutl2Profiles failed: ${formatUnknownError(error)}`).catch(() => undefined);
        // 一時失敗時は loaded: true に固定せず再試行可能にする
        loadPromise = null;
        throw error;
      }
    })();
  }
  return loadPromise;
}

export async function ensureAviutl2ProfilesLoaded(): Promise<void> {
  try {
    await loadAviutl2ProfilesInternal();
  } catch {
    // UI 購読など非クリティカルな参照では次回再試行に委ねる
  }
}

/** 読み込み失敗時は黙って 'default' へフォールバックせず例外を投げる。 */
export async function requireActiveProfileId(): Promise<string> {
  if (!storeState.loaded) {
    await loadAviutl2ProfilesInternal();
  }
  const active = storeState.activeProfileId.trim();
  if (active) return active;
  if (storeState.profiles.length === 0) {
    // 初回セットアップ未完了などプロファイル未作成の正常状態のみ 'default'
    return 'default';
  }
  return storeState.profiles[0].id || 'default';
}

export async function reloadAviutl2Profiles(): Promise<Aviutl2ProfilesPayload | null> {
  try {
    const payload = await ipc.getAviutl2Profiles();
    applyPayload(payload, true);
    return payload;
  } catch (error: unknown) {
    void logError(`[profiles] reloadAviutl2Profiles failed: ${formatUnknownError(error)}`).catch(() => undefined);
    return null;
  }
}

export function beginProfileOperation(): () => void {
  setStoreState({ operationCount: storeState.operationCount + 1 });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    setStoreState({ operationCount: Math.max(0, storeState.operationCount - 1) });
  };
}

export interface ProfileOperationSession {
  profileId: string;
  generation: number;
  catalogGeneration: number;
  token: string;
  release: () => Promise<void>;
}

/** フロントエンドとバックエンド両方で環境切替を禁止するロックを取得し開始時のアクティブプロファイル ID を固定して返す。 */
export async function acquireProfileOperationSession(
  expectedProfileId?: string,
  expectedCatalogGeneration?: number,
): Promise<ProfileOperationSession> {
  const releaseFrontendLock = beginProfileOperation();
  const catalogGeneration = expectedCatalogGeneration ?? getCatalogSourceGeneration();
  let backendToken = '';
  try {
    assertCatalogSourceGeneration(catalogGeneration);
    const lockInfo = await ipc.beginPackageOperationLock();
    backendToken = typeof lockInfo?.token === 'string' ? lockInfo.token.trim() : '';
    const lockedProfileId = typeof lockInfo?.profileId === 'string' ? lockInfo.profileId.trim() : '';
    if (!backendToken || !lockedProfileId) {
      throw new Error('PACKAGE_OPERATION_LOCK_INVALID: backend returned an invalid lock token or profile ID');
    }

    assertCatalogSourceGeneration(catalogGeneration);
    const activeProfileId = lockedProfileId;
    if (
      storeState.loaded &&
      storeState.activeProfileId &&
      lockedProfileId &&
      storeState.activeProfileId !== lockedProfileId
    ) {
      await reloadAviutl2Profiles();
    }
    const expected = String(expectedProfileId || '').trim();
    if (expected && expected !== activeProfileId) {
      throw new Error(
        `PROFILE_MISMATCH (expected=${expected}, active=${activeProfileId}): ${i18n.t('common:backend.errors.profileMismatch')}`,
      );
    }
    const generation = storeState.profileGeneration;
    let released = false;
    const release = async (): Promise<void> => {
      if (released) return;
      released = true;
      try {
        if (backendToken) {
          await ipc.endPackageOperationLock({ token: backendToken });
        }
      } catch (error) {
        await logError(`[profiles] endPackageOperationLock failed: ${formatUnknownError(error)}`).catch(
          () => undefined,
        );
        throw new Error(i18n.t('common:backend.errors.operationLockReleaseFailed'), { cause: error });
      } finally {
        releaseFrontendLock();
      }
    };
    return { profileId: activeProfileId, generation, catalogGeneration, token: backendToken, release };
  } catch (error) {
    if (backendToken) {
      try {
        await ipc.endPackageOperationLock({ token: backendToken });
      } catch (releaseError) {
        await logError(`[profiles] lock cleanup failed: ${formatUnknownError(releaseError)}`).catch(() => undefined);
      }
    }
    releaseFrontendLock();
    throw error;
  }
}

export function assertActiveProfileMatches(
  expectedProfileId: string,
  expectedGeneration: number | undefined,
  expectedCatalogGeneration: number,
): void {
  assertCatalogSourceGeneration(expectedCatalogGeneration);
  const expected = String(expectedProfileId || '').trim();
  if (!expected) return;
  if (typeof expectedGeneration === 'number' && storeState.profileGeneration !== expectedGeneration) {
    throw new Error(
      `PROFILE_MISMATCH (generation ${expectedGeneration} -> ${storeState.profileGeneration}): ${i18n.t('common:backend.errors.profileMismatch')}`,
    );
  }
  const current = storeState.activeProfileId.trim();
  if (storeState.loaded && current && current !== expected) {
    throw new Error(
      `PROFILE_MISMATCH (expected=${expected}, active=${current}): ${i18n.t('common:backend.errors.profileMismatch')}`,
    );
  }
}

async function runProfilesMutation(
  action: () => Promise<Aviutl2ProfilesPayload>,
  options: { rejectWhenBusy?: boolean; isExplicitChange?: boolean } = {},
): Promise<Aviutl2ProfilesPayload> {
  if (storeState.busy || (options.rejectWhenBusy !== false && storeState.operationCount > 0)) {
    throw new Error(i18n.t('common:backend.errors.profileBusy'));
  }
  setStoreState({ busy: true });
  try {
    const payload = await action();
    applyPayload(payload, options.isExplicitChange === true);
    return payload;
  } finally {
    setStoreState({ busy: false });
  }
}

export function switchAviutl2Profile(id: string): Promise<Aviutl2ProfilesPayload> {
  return runProfilesMutation(() => ipc.setActiveAviutl2Profile({ id }), {
    rejectWhenBusy: true,
    isExplicitChange: true,
  });
}

export function addAviutl2Profile(input: {
  name: string;
  aviutl2Root: string;
  isPortableMode: boolean;
}): Promise<Aviutl2ProfilesPayload> {
  return runProfilesMutation(() => ipc.addAviutl2Profile(input), { rejectWhenBusy: true });
}

export function updateAviutl2Profile(
  id: string,
  input: { name: string; aviutl2Root: string; isPortableMode: boolean },
): Promise<Aviutl2ProfilesPayload> {
  const isActive = id === storeState.activeProfileId;
  return runProfilesMutation(() => ipc.updateAviutl2Profile({ id, ...input }), {
    rejectWhenBusy: true,
    isExplicitChange: isActive,
  });
}

export function removeAviutl2Profile(id: string): Promise<Aviutl2ProfilesPayload> {
  return runProfilesMutation(() => ipc.removeAviutl2Profile({ id }), { rejectWhenBusy: true });
}

export function getActiveProfileIdSync(): string {
  return storeState.activeProfileId;
}

export function getProfileGeneration(): number {
  return storeState.profileGeneration;
}

export function subscribeProfileSwitch(listener: (profileId: string, generation: number) => void): () => void {
  profileSwitchListeners.add(listener);
  return () => {
    profileSwitchListeners.delete(listener);
  };
}

function subscribeStore(listener: () => void): () => void {
  void ensureAviutl2ProfilesLoaded();
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): Aviutl2ProfilesState {
  return storeState;
}

export function useAviutl2ProfilesStore(): Aviutl2ProfilesState {
  return useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
}
