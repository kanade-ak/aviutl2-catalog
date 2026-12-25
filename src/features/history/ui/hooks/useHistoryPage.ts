import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { useTranslation } from 'react-i18next';
import {
  acquireProfileOperationSession,
  assertActiveProfileMatches,
  useAviutl2ProfilesStore,
} from '@/utils/aviutl2Profiles';
import { resolveInstallableCatalogItem } from '@/utils/catalogInstallItem';
import { useCatalog, useCatalogDispatch } from '@/utils/catalogStore';
import { MISSING_DETECT_RESULT } from '@/utils/detectResult';
import { ensureExtensionSettingsLoadedStrict, useExtensionSettings } from '@/utils/extensionSettings';
import { addInstalledId, detectInstalledVersionsMap, loadInstalledMap, removeInstalledId } from '@/utils/installed-map';
import {
  appendInstallLogEntry,
  clearInstallLog,
  getVersionBackup,
  loadInstallLog,
  notifyInstallLogWarning,
  rollbackPackageToVersion,
  runPackageRemoveAction,
  subscribeInstallLogWarnings,
} from '@/utils/installer';
import { syncDetectedVersionWithDispatch } from '@/utils/installer/actions';
import { verifyVersionBackupFiles } from '@/utils/installer/backup';
import type { InstallLogEntry } from '@/utils/installer/install-log';
import { withPackageOperationLock } from '@/utils/installer/operation-lock';
import {
  beginRestoreOverwriteBackup,
  deleteOverwriteBackupDir,
  listOverwriteBackups,
  type OverwriteBackupManifest,
} from '@/utils/installer/overwrite-backup';
import { ensureAviutlClosed } from '@/utils/installer/process';
import { hasStrictVersionHashes, resolveUniqueVersionEntry } from '@/utils/installer/version-utils';
import { toErrorMessage } from '@/features/settings/model/helpers';

export default function useHistoryPage() {
  const { t } = useTranslation(['settings', 'common']);
  const { items: catalogItems } = useCatalog();
  const dispatch = useCatalogDispatch();
  const extension = useExtensionSettings();
  const backupMode = extension.backupMode;
  const backupDir = extension.backupDir;
  const { profiles: aviutl2Profiles, activeProfileId } = useAviutl2ProfilesStore();
  const profileId = activeProfileId || 'default';
  const [logEntries, setLogEntries] = useState<InstallLogEntry[]>([]);
  const [logLoaded, setLogLoaded] = useState(false);
  const [rollbackKeys, setRollbackKeys] = useState<Set<string>>(new Set());
  const [rollbackBusyId, setRollbackBusyId] = useState('');
  const [backupManifests, setBackupManifests] = useState<OverwriteBackupManifest[]>([]);
  const [backupBusyKey, setBackupBusyKey] = useState('');
  const [historyError, setHistoryError] = useState('');
  const logSeqRef = useRef(0);
  const backupSeqRef = useRef(0);

  useEffect(() => {
    return subscribeInstallLogWarnings((message) => {
      setHistoryError(message);
    });
  }, []);

  const refreshLog = useCallback(async () => {
    const seq = ++logSeqRef.current;
    const entries = await loadInstallLog(profileId);
    if (logSeqRef.current !== seq) return entries;
    setLogEntries(entries);
    setLogLoaded(true);
    return entries;
  }, [profileId]);

  const refreshBackups = useCallback(async () => {
    const seq = ++backupSeqRef.current;
    if (!backupMode) {
      setBackupManifests([]);
      return;
    }
    const manifests = await listOverwriteBackups(profileId);
    if (backupSeqRef.current !== seq) return;
    setBackupManifests(manifests);
  }, [backupMode, backupDir, profileId]);

  // 環境切替時は古い環境の表示を即時クリアして再読込する
  useEffect(() => {
    setLogEntries([]);
    setLogLoaded(false);
    setBackupManifests([]);
    setRollbackKeys(new Set());
    void refreshLog();
  }, [refreshLog]);

  useEffect(() => {
    void refreshBackups();
  }, [refreshBackups]);

  const itemById = useMemo(() => new Map(catalogItems.map((item) => [item.id, item])), [catalogItems]);

  const installedPackageIds = useMemo(
    () => new Set(catalogItems.filter((item) => item.installed).map((item) => item.id)),
    [catalogItems],
  );

  // 戻せる履歴 (対象環境にバックアップがあり現在導入済みで現行版と異なるもの) を判定する
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const checked = new Set<string>();
      const keys = new Set<string>();
      const candidates = logEntries.filter((entry) => {
        if (entry.status !== 'success') return false;
        if (entry.action !== 'update' && entry.action !== 'rollback') return false;
        if (!entry.fromVersion) return false;
        const item = itemById.get(entry.packageId);
        if (!item || !item.installed) return false;
        return String(item.installedVersion || '').trim() !== entry.fromVersion;
      });
      for (const entry of candidates) {
        const key = `${entry.packageId}@${entry.fromVersion}`;
        if (checked.has(key)) continue;
        checked.add(key);
        const backup = await getVersionBackup(entry.packageId, entry.fromVersion, profileId);
        if (backup && backup.files.length > 0) {
          try {
            await verifyVersionBackupFiles(backup);
            keys.add(key);
          } catch {
            // 退避ファイルが欠損している破損バックアップは復元候補から除外する
          }
        }
      }
      if (!cancelled) setRollbackKeys(keys);
    })();
    return () => {
      cancelled = true;
    };
  }, [itemById, logEntries, profileId]);

  const canRollbackEntry = useCallback(
    (entry: InstallLogEntry) => {
      if (entry.status !== 'success') return false;
      if (entry.action !== 'update' && entry.action !== 'rollback') return false;
      if (!entry.fromVersion || !installedPackageIds.has(entry.packageId)) return false;
      const item = itemById.get(entry.packageId);
      if (item && String(item.installedVersion || '').trim() === entry.fromVersion) return false;
      return rollbackKeys.has(`${entry.packageId}@${entry.fromVersion}`);
    },
    [installedPackageIds, itemById, rollbackKeys],
  );

  const onRollbackEntry = useCallback(
    async (entry: InstallLogEntry) => {
      if (rollbackBusyId) return;
      setHistoryError('');
      const item = catalogItems.find((catalogItem) => catalogItem.id === entry.packageId);
      if (!item) {
        setHistoryError(t('extension.history.errors.packageMissing'));
        return;
      }
      setRollbackBusyId(entry.id);
      try {
        let resolved: Awaited<ReturnType<typeof resolveInstallableCatalogItem>> = null;
        try {
          resolved = await resolveInstallableCatalogItem(item);
        } catch {
          resolved = null;
        }
        const rollbackItem = resolved
          ? {
              ...resolved,
              name: resolved.name || item.name,
              installedVersion: resolved.installedVersion || item.installedVersion,
              versions: resolved.versions ?? item.versions,
            }
          : item;
        await rollbackPackageToVersion(rollbackItem, entry.fromVersion, dispatch, undefined, {
          expectedProfileId: profileId,
        });
        await refreshLog();
      } catch (error) {
        setHistoryError(
          t('extension.history.errors.rollbackFailed', {
            detail: toErrorMessage(error, t('common:errors.unknown')),
          }),
        );
      } finally {
        setRollbackBusyId('');
      }
    },
    [catalogItems, dispatch, profileId, refreshLog, rollbackBusyId, t],
  );

  const onUninstallTracked = useCallback(
    async (entry: InstallLogEntry) => {
      if (backupBusyKey) return;
      setHistoryError('');
      const item = catalogItems.find((catalogItem) => catalogItem.id === entry.packageId);
      if (!item) {
        setHistoryError(t('extension.history.backup.errors.packageMissing'));
        return;
      }
      setBackupBusyKey(`uninstall:${entry.packageId}`);
      try {
        // カタログ解決エラーを握りつぶさずファイル残存のまま登録だけ消さない
        const resolved = await resolveInstallableCatalogItem(item);
        if (!resolved) {
          throw new Error(t('extension.history.errors.installerMissing'));
        }
        await runPackageRemoveAction(resolved, dispatch, { expectedProfileId: profileId });
        await refreshLog();
        await refreshBackups();
      } catch (error) {
        setHistoryError(
          t('extension.history.backup.errors.uninstallFailed', {
            detail: toErrorMessage(error, t('common:errors.unknown')),
          }),
        );
      } finally {
        setBackupBusyKey('');
      }
    },
    [backupBusyKey, catalogItems, dispatch, profileId, refreshBackups, refreshLog, t],
  );

  const onRestoreUpdate = useCallback(
    async (manifest: OverwriteBackupManifest) => {
      if (backupBusyKey) return;
      setHistoryError('');
      setBackupBusyKey(`restore:${manifest.backupDir}`);
      let resolvedProfileId = profileId;
      try {
        await withPackageOperationLock(async () => {
          await ensureAviutlClosed();
          await ensureExtensionSettingsLoadedStrict();
          const session = await acquireProfileOperationSession(manifest.profileId || undefined);
          resolvedProfileId = session.profileId;
          try {
            const installedMapBefore = await loadInstalledMap({ expectedProfileId: resolvedProfileId });
            const previousStoredVersion =
              typeof installedMapBefore[manifest.packageId] === 'string'
                ? installedMapBefore[manifest.packageId]
                : undefined;

            // 検証と installed map 更新が完了するまで manifest.backupDir を保持する
            const restoreTx = await beginRestoreOverwriteBackup(manifest);
            let installedIdUpdated = false;
            let committed = false;

            const item = catalogItems.find((catalogItem) => catalogItem.id === manifest.packageId);
            const targetItem = item ?? null;

            try {
              const hasDetectableFiles =
                Boolean(targetItem) &&
                Array.isArray(targetItem?.versions) &&
                targetItem.versions.some((entry) => Array.isArray(entry?.files) && entry.files.length > 0);
              const detectedResult =
                targetItem && hasDetectableFiles
                  ? ((
                      await detectInstalledVersionsMap([targetItem], {
                        bypassCache: true,
                        expectedProfileId: resolvedProfileId,
                      })
                    )[manifest.packageId] ?? MISSING_DETECT_RESULT)
                  : null;
              if (detectedResult && detectedResult.kind === 'missing') {
                throw new Error(
                  `[overwrite-backup ${manifest.packageId}] verification failed: restored files were not found`,
                );
              }
              if (targetItem && detectedResult && manifest.fromVersion) {
                const fromEntry = resolveUniqueVersionEntry(
                  targetItem.versions,
                  manifest.fromVersion,
                  manifest.packageId,
                );
                if (hasStrictVersionHashes(fromEntry)) {
                  if (detectedResult.kind !== 'detected' || detectedResult.version !== manifest.fromVersion) {
                    const label = detectedResult.kind === 'detected' ? detectedResult.version : detectedResult.kind;
                    throw new Error(
                      `[overwrite-backup ${manifest.packageId}] verification failed: detected ${label} instead of ${manifest.fromVersion}`,
                    );
                  }
                } else if (detectedResult.kind === 'detected' && detectedResult.version !== manifest.fromVersion) {
                  throw new Error(
                    `[overwrite-backup ${manifest.packageId}] verification failed: detected ${detectedResult.version} instead of ${manifest.fromVersion}`,
                  );
                }
              }

              assertActiveProfileMatches(session.profileId, session.generation, session.catalogGeneration);
              const nextInstalledMap = await addInstalledId(
                manifest.packageId,
                manifest.fromVersion,
                resolvedProfileId,
              );
              installedIdUpdated = true;
              dispatch({ type: 'SET_INSTALLED_MAP', payload: nextInstalledMap });
              if (detectedResult) {
                dispatch({
                  type: 'SET_DETECTED_ONE',
                  payload: {
                    id: manifest.packageId,
                    result: detectedResult,
                    forceLatest: false,
                  },
                });
              }

              await restoreTx.commit();
              committed = true;
            } catch (postRestoreError) {
              if (!committed) {
                let rollbackSucceeded = false;
                let rollbackError: unknown = null;
                try {
                  await restoreTx.rollback();
                  rollbackSucceeded = true;
                } catch (err) {
                  rollbackError = err;
                }
                if (installedIdUpdated && rollbackSucceeded) {
                  try {
                    const revertedMap =
                      typeof previousStoredVersion === 'string'
                        ? await addInstalledId(manifest.packageId, previousStoredVersion, resolvedProfileId)
                        : await removeInstalledId(manifest.packageId, resolvedProfileId);
                    dispatch({ type: 'SET_INSTALLED_MAP', payload: revertedMap });
                  } catch {}
                }
                if (targetItem) {
                  try {
                    await syncDetectedVersionWithDispatch(targetItem, dispatch, {
                      bypassCache: true,
                      expectedProfileId: resolvedProfileId,
                    });
                  } catch {}
                }
                if (rollbackError) {
                  throw new Error(
                    `${toErrorMessage(postRestoreError, t('common:errors.unknown'))} (${toErrorMessage(rollbackError, t('common:errors.unknown'))})`,
                    { cause: postRestoreError },
                  );
                }
              }
              throw postRestoreError;
            }

            // コミット後の履歴ログ保存失敗は復元を巻き戻さず警告として通知する
            try {
              await appendInstallLogEntry(
                {
                  packageId: manifest.packageId,
                  packageName: manifest.packageName,
                  action: 'rollback',
                  fromVersion: manifest.toVersion,
                  toVersion: manifest.fromVersion,
                  status: 'success',
                  backupMode: true,
                },
                resolvedProfileId,
              );
            } catch (logError) {
              notifyInstallLogWarning(
                t('common:errors.installLogWriteFailed', {
                  detail: toErrorMessage(logError, t('common:errors.unknown')),
                  defaultValue: `履歴ログの保存に失敗しました: ${toErrorMessage(logError, t('common:errors.unknown'))}`,
                }),
              );
            }
          } finally {
            await session.release();
          }
        });
        await refreshLog();
        await refreshBackups();
      } catch (error) {
        const detail = toErrorMessage(error, t('common:errors.unknown'));
        try {
          await appendInstallLogEntry(
            {
              packageId: manifest.packageId,
              packageName: manifest.packageName,
              action: 'rollback',
              fromVersion: manifest.toVersion,
              toVersion: manifest.fromVersion,
              status: 'failed',
              error: detail,
              backupMode: true,
            },
            resolvedProfileId,
          );
        } catch {}
        await refreshLog();
        await refreshBackups();
        setHistoryError(t('extension.history.backup.errors.restoreFailed', { detail }));
      } finally {
        setBackupBusyKey('');
      }
    },
    [backupBusyKey, catalogItems, dispatch, profileId, refreshBackups, refreshLog, t],
  );

  const onClearLog = useCallback(async () => {
    if (rollbackBusyId || backupBusyKey) return;
    try {
      const backupDirSet = new Set<string>();
      for (const entry of logEntries) {
        if (typeof entry.backupDir === 'string' && entry.backupDir.trim()) {
          backupDirSet.add(entry.backupDir.trim());
        }
      }
      for (const manifest of backupManifests) {
        if (manifest.backupDir.trim()) {
          backupDirSet.add(manifest.backupDir.trim());
        }
      }
      const backupDirs = Array.from(backupDirSet);
      if (backupDirs.length > 0) {
        const confirmed = await tauriDialog.confirm(
          t('extension.history.clearWithBackupsConfirm', { count: backupDirs.length }),
          {
            title: t('extension.history.clear'),
            kind: 'warning',
          },
        );
        if (!confirmed) return;
      }

      await clearInstallLog(profileId);
      if (backupDirs.length > 0) {
        await Promise.allSettled(backupDirs.map((dir) => deleteOverwriteBackupDir(dir)));
      }
      setLogEntries([]);
      setRollbackKeys(new Set());
      setHistoryError('');
      await refreshBackups();
    } catch (error) {
      // クリア保存に失敗したのに UI だけ空にしない
      setHistoryError(
        t('common:errors.installLogClearFailed', {
          detail: toErrorMessage(error, t('common:errors.unknown')),
          defaultValue: `履歴ログのクリアに失敗しました: ${toErrorMessage(error, t('common:errors.unknown'))}`,
        }),
      );
    }
  }, [backupBusyKey, backupManifests, logEntries, profileId, refreshBackups, rollbackBusyId, t]);

  const packageNameById = useMemo(
    () => new Map(catalogItems.map((item) => [item.id, item.name || item.id])),
    [catalogItems],
  );

  const activeProfileName =
    aviutl2Profiles.find((profile) => profile.id === activeProfileId)?.name ||
    aviutl2Profiles.find((profile) => profile.id === activeProfileId)?.aviutl2Root ||
    '';

  return {
    backupMode,
    activeProfileName,
    logEntries,
    logLoaded,
    rollbackBusyId,
    historyError,
    canRollbackEntry,
    packageNameById,
    installedPackageIds,
    onRollbackEntry,
    onClearLog,
    backupUpdates: backupManifests,
    backupBusyKey,
    onUninstallTracked,
    onRestoreUpdate,
  };
}
