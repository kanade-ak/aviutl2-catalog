import { useEffect } from 'react';
import { i18n } from '@/i18n';
import { getWindowMode } from './window';
import { exportNiconiCommonsIdsFromDetectedMap } from '@/features/niconi-commons/model/export';
import {
  acquireProfileOperationSession,
  getActiveProfileIdSync,
  getProfileGeneration,
  requireActiveProfileId,
  subscribeProfileSwitch,
} from '@/utils/aviutl2Profiles';
import { loadBootstrapCatalog } from '@/utils/catalogClient';
import {
  assertCatalogSourceGeneration,
  getCatalogSourceGeneration,
  getConfiguredCatalogSource,
  markCatalogSourceApplied,
} from '@/utils/catalogSource';
import { buildCatalogBootstrapPackages } from '@/utils/catalogBootstrapModel';
import type { CatalogDispatch } from '@/utils/catalogStore';
import { formatUnknownError } from '@/utils/errors';
import { ensureCustomShortcutsLoaded } from '@/utils/customShortcuts';
import { ensureSidebarOrderLoaded } from '@/utils/sidebarOrder';
import { ensureSidebarShortcutOverridesLoaded } from '@/utils/sidebarShortcutOverrides';
import { ensureExtensionSettingsLoaded } from '@/utils/extensionSettings';
import { detectInstalledVersionsMap, loadInstalledMap, saveInstalledSnapshot } from '@/utils/installed-map';
import { notifyInstallLogWarning } from '@/utils/installer/install-log';
import { withPackageOperationLock } from '@/utils/installer/operation-lock';
import { ensureSidebarVisibilityLoaded } from '@/utils/sidebarVisibility';
import { logError } from '@/utils/logging';
import { flushPackageStateQueue, maybeSendPackageStateSnapshot } from '@/utils/package-state';
import { getSettings } from '@/utils/settings';

const PACKAGE_STATE_FLUSH_DELAY_MS = 8000;
const PACKAGE_STATE_SNAPSHOT_DELAY_MS = 12000;
const NICONI_COMMONS_EXPORT_DELAY_MS = 5000;

async function logBootstrapError(message: string, error: unknown): Promise<void> {
  try {
    await logError(`[bootstrap] ${message}: ${formatUnknownError(error)}`);
  } catch {}
}

async function runBootstrapStep(message: string, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error: unknown) {
    await logBootstrapError(message, error);
  }
}

async function captureBootstrapResult<T>(
  promise: Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await promise };
  } catch (error: unknown) {
    return { ok: false, error };
  }
}

export function useCatalogBootstrap(dispatch: CatalogDispatch): void {
  useEffect(() => {
    let cancelled = false;
    let profileSwitched = false;
    let capturedProfileId = '';
    let capturedGeneration = getProfileGeneration();
    const bootstrapCatalogGeneration = getCatalogSourceGeneration();
    const delayedTaskIds: ReturnType<typeof setTimeout>[] = [];

    const cancelDelayedTasks = () => {
      delayedTaskIds.forEach((taskId) => clearTimeout(taskId));
      delayedTaskIds.length = 0;
    };

    const isProfileStillCurrent = (): boolean => {
      if (cancelled || profileSwitched) return false;
      if (getProfileGeneration() !== capturedGeneration) return false;
      const activeNow = getActiveProfileIdSync().trim();
      if (capturedProfileId && activeNow && activeNow !== capturedProfileId) return false;
      return true;
    };

    // 環境切替時に起動時の遅延タスクをキャンセルし旧環境データの誤上書きを防ぐ
    const unsubscribeProfileSwitch = subscribeProfileSwitch(() => {
      profileSwitched = true;
      cancelDelayedTasks();
    });

    const scheduleDelayedBootstrapStep = (delayMs: number, message: string, action: () => Promise<void>) => {
      if (!isProfileStillCurrent()) return;
      const taskId = setTimeout(() => {
        if (!isProfileStillCurrent()) return;
        void runBootstrapStep(message, action);
      }, delayMs);
      delayedTaskIds.push(taskId);
    };

    scheduleDelayedBootstrapStep(PACKAGE_STATE_FLUSH_DELAY_MS, 'package-state flush failed', async () => {
      await flushPackageStateQueue();
    });

    const settingsPromise = captureBootstrapResult(getSettings());
    void ensureExtensionSettingsLoaded();
    void ensureSidebarVisibilityLoaded();
    void ensureCustomShortcutsLoaded();
    void ensureSidebarOrderLoaded();
    void ensureSidebarShortcutOverridesLoaded();
    const bootstrapCatalogPromise = captureBootstrapResult(
      (async () => {
        const source = await getConfiguredCatalogSource();
        const result = await loadBootstrapCatalog({
          source,
          requestedLocale: i18n.resolvedLanguage || i18n.language,
          timeoutMs: 10000,
        });
        assertCatalogSourceGeneration(bootstrapCatalogGeneration);
        return result;
      })(),
    );

    (async () => {
      const root = document?.documentElement;
      await runBootstrapStep('theme apply failed', async () => {
        const settingsResult = await settingsPromise;
        if (!settingsResult.ok) {
          throw settingsResult.error;
        }
        const settings = settingsResult.value;
        let theme = settings && settings.theme ? String(settings.theme) : '';
        if (theme === 'noir') theme = 'darkmode';
        const isDark = theme !== 'lightmode';
        root?.classList.toggle('dark', isDark);
      });
      root?.classList.remove('theme-init');

      // 起動時の対象プロファイルを確定してから installed map と検出を実行する
      try {
        capturedProfileId = await requireActiveProfileId();
        capturedGeneration = getProfileGeneration();
      } catch (profileError: unknown) {
        await logBootstrapError('requireActiveProfileId failed', profileError);
      }

      let previousInstalledMap: Record<string, string> = {};
      let installedMapLoaded = false;
      const installedMapResult = await captureBootstrapResult(
        loadInstalledMap(capturedProfileId ? { expectedProfileId: capturedProfileId } : undefined),
      );
      if (!installedMapResult.ok) {
        // 破損/読込失敗時は空マップ扱いして後続の snapshot 保存で上書きしない
        await logBootstrapError('loadInstalledMap failed', installedMapResult.error);
        notifyInstallLogWarning(formatUnknownError(installedMapResult.error));
      } else {
        installedMapLoaded = true;
        previousInstalledMap = installedMapResult.value;
        if (isProfileStillCurrent()) {
          dispatch({ type: 'SET_INSTALLED_MAP', payload: previousInstalledMap });
        }
      }

      try {
        let catalogItems: ReturnType<typeof buildCatalogBootstrapPackages> | null = null;
        let appliedCatalogGeneration = bootstrapCatalogGeneration;
        const bootstrapCatalogResult = await bootstrapCatalogPromise;
        if (cancelled || getCatalogSourceGeneration() !== bootstrapCatalogGeneration) return;
        if (bootstrapCatalogResult.ok) {
          const result = bootstrapCatalogResult.value;
          markCatalogSourceApplied(result.source.sourceId);
          appliedCatalogGeneration = getCatalogSourceGeneration();
          dispatch({
            type: 'SET_CATALOG_INFO',
            payload: { source: result.source, cacheSource: result.cacheSource, fetchedAt: result.fetchedAt },
          });
          catalogItems = buildCatalogBootstrapPackages(result);
        } else {
          console.warn('Catalog load failed:', bootstrapCatalogResult.error);
          await logBootstrapError('loadBootstrapCatalog failed', bootstrapCatalogResult.error);
        }

        const isCatalogStillCurrent = (): boolean =>
          isProfileStillCurrent() && getCatalogSourceGeneration() === appliedCatalogGeneration;

        if (catalogItems?.length) {
          const items = catalogItems;
          if (!cancelled) dispatch({ type: 'SET_ITEMS', payload: items });
          if (getWindowMode() !== 'init' && isCatalogStillCurrent()) {
            try {
              const targetProfileId = capturedProfileId;
              // 並行するインストール/削除結果を古いスナップショットで巻き戻さないよう操作ロック配下で検出と保存を行う
              await withPackageOperationLock(async () => {
                if (!isCatalogStillCurrent()) return;
                const session = await acquireProfileOperationSession(
                  targetProfileId || undefined,
                  appliedCatalogGeneration,
                );
                try {
                  if (!isCatalogStillCurrent()) return;
                  const detected = await detectInstalledVersionsMap(items, {
                    expectedProfileId: session.profileId,
                  });
                  if (!isCatalogStillCurrent()) return;
                  dispatch({ type: 'SET_DETECTED_MAP', payload: detected });
                  if (installedMapLoaded) {
                    await runBootstrapStep('saveInstalledSnapshot failed', async () => {
                      if (!isCatalogStillCurrent()) return;
                      const latestInstalledMap = await loadInstalledMap({ expectedProfileId: session.profileId });
                      if (!isCatalogStillCurrent()) return;
                      const snap = await saveInstalledSnapshot(detected, latestInstalledMap, {
                        expectedProfileId: session.profileId,
                      });
                      if (isCatalogStillCurrent()) {
                        dispatch({ type: 'SET_INSTALLED_MAP', payload: snap });
                      }
                    });
                  }
                  scheduleDelayedBootstrapStep(
                    PACKAGE_STATE_SNAPSHOT_DELAY_MS,
                    'package-state snapshot failed',
                    async () => {
                      if (!isCatalogStillCurrent()) return;
                      await maybeSendPackageStateSnapshot(detected);
                    },
                  );
                  scheduleDelayedBootstrapStep(
                    NICONI_COMMONS_EXPORT_DELAY_MS,
                    'niconi-commons id export failed',
                    async () => {
                      if (!isCatalogStillCurrent()) return;
                      await exportNiconiCommonsIdsFromDetectedMap(items, detected, session.profileId);
                    },
                  );
                } finally {
                  await session.release();
                }
              }, appliedCatalogGeneration);
            } catch (error: unknown) {
              await logBootstrapError('detectInstalledVersionsMap failed', error);
            }
          }
        } else {
          if (!cancelled) {
            dispatch({
              type: 'SET_ERROR',
              payload: i18n.t('home:errors.catalogUnavailable'),
            });
          }
        }
      } catch (error: unknown) {
        console.error('Failed to load catalog:', error);
        if (!cancelled) dispatch({ type: 'SET_ERROR', payload: i18n.t('home:errors.catalogLoadFailed') });
      } finally {
        if (!cancelled) dispatch({ type: 'SET_LOADING', payload: false });
      }
    })();

    return () => {
      cancelled = true;
      cancelDelayedTasks();
      unsubscribeProfileSwitch();
    };
  }, [dispatch]);
}
