import { useEffect, useRef } from 'react';
import { getWindowMode } from '@/bootstrap/window';
import {
  acquireProfileOperationSession,
  assertActiveProfileMatches,
  getActiveProfileIdSync,
  useAviutl2ProfilesStore,
} from './aviutl2Profiles';
import { getCatalogSourceGeneration } from './catalogSource';
import { useCatalog, useCatalogDispatch, type CatalogDispatch } from './catalogStore';
import type { DetectResult, DetectResultMap } from './detectResult';
import { formatUnknownError } from './errors';
import { detectInstalledVersionsMap, loadInstalledMap, saveInstalledSnapshot } from './installed-map';
import { isPackageOperationRunning, withPackageOperationLock } from './installer/operation-lock';
import type { InstallerRunnableItem } from './installer/types';
import { bestEffortLogError } from './logging';

const FOCUS_SYNC_COOLDOWN_MS = 1500;

function isSameDetectResult(a: DetectResult | undefined, b: DetectResult | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'detected' && b.kind === 'detected') {
    return a.version === b.version;
  }
  return true;
}

export function areDetectResultMapsEqual(a: DetectResultMap, b: DetectResultMap): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!isSameDetectResult(a[key], b[key])) return false;
  }
  return true;
}

export interface RefreshInstalledVersionsOptions {
  onlyIfChanged?: boolean;
  currentDetectedMap?: DetectResultMap;
  skipIfOperationRunning?: boolean;
}

export async function refreshInstalledVersionsForActiveProfile(
  items: InstallerRunnableItem[],
  dispatch: CatalogDispatch,
  options: RefreshInstalledVersionsOptions = {},
): Promise<boolean> {
  if (!items.length) return false;
  if (options.skipIfOperationRunning && isPackageOperationRunning()) {
    return false;
  }
  const catalogGeneration = getCatalogSourceGeneration();
  let updated = false;

  await withPackageOperationLock(async () => {
    const expectedProfileId = getActiveProfileIdSync().trim() || undefined;
    const session = await acquireProfileOperationSession(expectedProfileId, catalogGeneration);
    try {
      const detected = await detectInstalledVersionsMap(items, {
        expectedProfileId: session.profileId,
      });
      assertActiveProfileMatches(session.profileId, session.generation, session.catalogGeneration);
      if (
        options.onlyIfChanged &&
        options.currentDetectedMap &&
        areDetectResultMapsEqual(detected, options.currentDetectedMap)
      ) {
        return;
      }
      updated = true;
      dispatch({ type: 'SET_DETECTED_MAP', payload: detected });
      try {
        const existingMap = await loadInstalledMap({ expectedProfileId: session.profileId });
        assertActiveProfileMatches(session.profileId, session.generation, session.catalogGeneration);
        const snapshot = await saveInstalledSnapshot(detected, existingMap, {
          expectedProfileId: session.profileId,
        });
        assertActiveProfileMatches(session.profileId, session.generation, session.catalogGeneration);
        dispatch({ type: 'SET_INSTALLED_MAP', payload: snapshot });
      } catch (snapshotError: unknown) {
        await bestEffortLogError(`[installed-sync] saveInstalledSnapshot failed: ${formatUnknownError(snapshotError)}`);
      }
    } finally {
      await session.release();
    }
  }, catalogGeneration);

  return updated;
}

/** 再フォーカス時に AviUtl2 フォルダ内の外部変更を自動再検出する。パッケージ操作中はスキップし変化時のみ installed.json を更新する。 */
export function useExternalInstalledSync(): void {
  const { items, loading, detectedMap } = useCatalog();
  const dispatch = useCatalogDispatch();
  const { busy: profileBusy } = useAviutl2ProfilesStore();

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const detectedMapRef = useRef(detectedMap);
  detectedMapRef.current = detectedMap;
  const profileBusyRef = useRef(profileBusy);
  profileBusyRef.current = profileBusy;

  const inFlightRef = useRef(false);
  const lastSyncAtRef = useRef(0);

  // 初回ロード完了直後のフォーカスイベントで重複スキャンしないよう基準時刻を記録する
  useEffect(() => {
    if (!loading && items.length > 0 && lastSyncAtRef.current === 0) {
      lastSyncAtRef.current = Date.now();
    }
  }, [items.length, loading]);

  useEffect(() => {
    if (getWindowMode() === 'init') return;

    const triggerSync = () => {
      if (loadingRef.current || profileBusyRef.current || inFlightRef.current) return;
      if (itemsRef.current.length === 0) return;
      if (isPackageOperationRunning()) return;
      const now = Date.now();
      if (now - lastSyncAtRef.current < FOCUS_SYNC_COOLDOWN_MS) return;

      inFlightRef.current = true;
      lastSyncAtRef.current = now;
      void refreshInstalledVersionsForActiveProfile(itemsRef.current, dispatch, {
        onlyIfChanged: true,
        currentDetectedMap: detectedMapRef.current,
        skipIfOperationRunning: true,
      })
        .catch((error: unknown) => {
          void bestEffortLogError(`[installed-sync] focus sync failed: ${formatUnknownError(error)}`);
        })
        .finally(() => {
          inFlightRef.current = false;
        });
    };

    const onFocus = () => {
      triggerSync();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerSync();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [dispatch]);
}
