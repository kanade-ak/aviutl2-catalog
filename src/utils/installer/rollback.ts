import * as tauriFs from '@tauri-apps/plugin-fs';
import { i18n } from '@/i18n';
import { acquireProfileOperationSession, assertActiveProfileMatches } from '../aviutl2Profiles';
import { MISSING_DETECT_RESULT, type DetectResultMap } from '../detectResult';
import { formatUnknownError } from '../errors';
import { ensureExtensionSettingsLoadedStrict, getBackupModeSync } from '../extensionSettings';
import { addInstalledId, detectInstalledVersionsMap, loadInstalledMap, removeInstalledId } from '../installed-map';
import { bestEffortLogError, logInfo } from '../logging';
import { syncDetectedVersionWithDispatch } from './actions';
import {
  createVersionBackup,
  expandVersionFilePaths,
  getVersionBackup,
  restoreVersionBackup,
  verifyVersionBackupFiles,
} from './backup';
import { appendInstallLogEntry, notifyInstallLogWarning } from './install-log';
import { withPackageOperationLock } from './operation-lock';
import { normalizePathForCompare } from './path-helpers';
import { deletePath, ensureAviutlClosed } from './runtime';
import { createRecoveryStashDir, PackageFileTransaction } from './transaction';
import type { CatalogDispatchFn, InstallerRunnableItem } from './types';
import {
  hasStrictVersionHashes,
  isVersionAmbiguousDuplicate,
  resolveUniqueVersionEntry,
  resolveVersionEntryByFilePaths,
} from './version-utils';

export interface RollbackProgressPayload {
  ratio: number;
  phase: 'init' | 'running' | 'done' | 'error';
  message: string;
}

export async function rollbackPackageToVersion(
  item: InstallerRunnableItem,
  targetVersion: string,
  dispatch: CatalogDispatchFn,
  onProgress?: (progress: RollbackProgressPayload) => void,
  options?: { expectedProfileId?: string; expectedCatalogGeneration?: number },
): Promise<void> {
  await withPackageOperationLock(async () => {
    await ensureAviutlClosed();
    await ensureExtensionSettingsLoadedStrict();
    const session = await acquireProfileOperationSession(
      options?.expectedProfileId,
      options?.expectedCatalogGeneration,
    );
    const { profileId, generation, catalogGeneration } = session;

    const version = String(targetVersion || '').trim();
    const packageName = String(item.name || item.id);
    const backupMode = getBackupModeSync();
    const emit = (ratio: number, phase: RollbackProgressPayload['phase'], message: string) => {
      try {
        onProgress?.({ ratio, phase, message });
      } catch {}
    };

    let currentVersion = '';
    let previousStoredVersion: string | undefined;
    let installedIdUpdated = false;
    let committed = false;
    let tx: PackageFileTransaction | null = null;

    try {
      tx = new PackageFileTransaction(await createRecoveryStashDir(profileId, item.id, 'rollback'));
      emit(0, 'init', i18n.t('common:status.preparing'));

      const installedMap = await loadInstalledMap({ expectedProfileId: profileId });
      previousStoredVersion = typeof installedMap[item.id] === 'string' ? installedMap[item.id] : undefined;
      const hasDetectableFiles =
        Array.isArray(item.versions) &&
        item.versions.some((entry) => Array.isArray(entry?.files) && entry.files.length > 0);
      const beforeDetectedMap: DetectResultMap = hasDetectableFiles
        ? await detectInstalledVersionsMap([item], { bypassCache: true, expectedProfileId: profileId })
        : {};
      const beforeDetected = beforeDetectedMap[item.id] ?? MISSING_DETECT_RESULT;
      // 最新版フォールバックで誤削除しないよう実検出 > installed.json > item.installedVersion の順で現在版を確定する
      const confirmedCurrentVersion =
        beforeDetected.kind === 'detected' ? beforeDetected.version : String(previousStoredVersion || '').trim();
      currentVersion = confirmedCurrentVersion || String(item.installedVersion || '').trim();

      try {
        await logInfo(`[rollback ${item.id}] start from=${currentVersion} to=${version}`);
      } catch {}

      if (!version) throw new Error(i18n.t('common:errors.rollbackBackupMissing'));
      const manifest = await getVersionBackup(item.id, version, profileId);
      if (!manifest || manifest.files.length === 0) {
        throw new Error(i18n.t('common:errors.rollbackBackupMissing'));
      }
      await verifyVersionBackupFiles(manifest);

      emit(0.1, 'running', i18n.t('common:status.preparing'));

      const versions = Array.isArray(item.versions) ? item.versions : [];
      const currentEntry = confirmedCurrentVersion
        ? isVersionAmbiguousDuplicate(versions, confirmedCurrentVersion)
          ? undefined
          : resolveUniqueVersionEntry(versions, confirmedCurrentVersion, item.id)
        : undefined;
      const targetVersionIsAmbiguous = isVersionAmbiguousDuplicate(versions, version);
      // 復元先の版名が重複する場合はバックアップ済みファイル集合から一意に照合する
      const targetEntry = targetVersionIsAmbiguous
        ? await resolveVersionEntryByFilePaths(
            versions,
            version,
            manifest.files.map((file) => file.originalPath),
            (entry) => expandVersionFilePaths(entry.files),
          )
        : resolveUniqueVersionEntry(versions, version, item.id);

      // ロールバック後のやり直し用に現行版もバックアップし失敗時は中断する
      if (confirmedCurrentVersion && confirmedCurrentVersion !== version && currentEntry?.files?.length) {
        const currentBackup = await createVersionBackup({
          profileId,
          packageId: item.id,
          packageName,
          version: confirmedCurrentVersion,
          files: currentEntry.files,
          protectedVersions: [version],
        });
        if (!currentBackup) {
          throw new Error(
            `[rollback ${item.id}] failed to back up current version (${confirmedCurrentVersion}) before rollback`,
          );
        }
      }

      // 削除候補 (現行版で追加されたファイル) を事前に確定する
      const addedFilesToDelete: string[] = [];
      if (currentEntry?.files?.length && targetEntry?.files?.length) {
        const targetPaths = new Set((await expandVersionFilePaths(targetEntry.files)).map(normalizePathForCompare));
        const restoredPaths = new Set(manifest.files.map((f) => normalizePathForCompare(f.originalPath)));
        const currentPaths = await expandVersionFilePaths(currentEntry.files);
        for (const p of currentPaths) {
          const key = normalizePathForCompare(p);
          if (targetPaths.has(key) || restoredPaths.has(key)) continue;
          addedFilesToDelete.push(p);
        }
      }

      assertActiveProfileMatches(profileId, generation, catalogGeneration);

      // 復元対象/削除対象の全パスを事前に退避し途中/検証失敗時に現行版へ復帰できるようにする
      await tx.stagePaths([...manifest.files.map((f) => f.originalPath), ...addedFilesToDelete]);

      emit(0.5, 'running', i18n.t('common:status.processing'));
      await restoreVersionBackup(manifest);

      // 追加ファイルの削除失敗は握りつぶさず全体をロールバックする
      for (const path of addedFilesToDelete) {
        await deletePath(path);
        if (await tauriFs.exists(path)) {
          throw new Error(`[rollback ${item.id}] failed to delete added file: ${path}`);
        }
      }

      assertActiveProfileMatches(profileId, generation, catalogGeneration);

      // 復元後の実ファイルを検証し missing/unknown/別バージョンなら現行版へ巻き戻す
      const afterDetectedMap = hasDetectableFiles
        ? await detectInstalledVersionsMap([item], { bypassCache: true, expectedProfileId: profileId })
        : {};
      const detectedResult = afterDetectedMap[item.id] ?? MISSING_DETECT_RESULT;
      if (hasDetectableFiles) {
        if (detectedResult.kind === 'missing') {
          throw new Error(`[rollback ${item.id}] verification failed: restored files were not found`);
        }
        if (targetVersionIsAmbiguous) {
          // 同名バージョンの再公開エントリがある場合は復元ファイルの実在と別版への誤一致がないことを検証する
          for (const file of manifest.files) {
            if (!(await tauriFs.exists(file.originalPath))) {
              throw new Error(
                `[rollback ${item.id}] verification failed: restored file is missing (${file.originalPath})`,
              );
            }
          }
          if (detectedResult.kind === 'detected' && detectedResult.version !== version) {
            throw new Error(
              `[rollback ${item.id}] verification failed: detected ${detectedResult.version} instead of ${version}`,
            );
          }
        } else if (hasStrictVersionHashes(targetEntry)) {
          if (detectedResult.kind !== 'detected' || detectedResult.version !== version) {
            const label = detectedResult.kind === 'detected' ? detectedResult.version : detectedResult.kind;
            throw new Error(`[rollback ${item.id}] verification failed: detected ${label} instead of ${version}`);
          }
        } else if (detectedResult.kind === 'detected' && detectedResult.version !== version) {
          throw new Error(
            `[rollback ${item.id}] verification failed: detected ${detectedResult.version} instead of ${version}`,
          );
        }
      }

      const latestInstalledMap = await addInstalledId(item.id, version, profileId);
      installedIdUpdated = true;
      if (dispatch) {
        dispatch({ type: 'SET_INSTALLED_MAP', payload: latestInstalledMap });
        dispatch({
          type: 'SET_DETECTED_ONE',
          payload: {
            id: item.id,
            result: detectedResult,
            forceLatest: false,
          },
        });
      }

      await tx.commit();
      committed = true;

      try {
        await appendInstallLogEntry(
          {
            packageId: item.id,
            packageName,
            action: 'rollback',
            fromVersion: currentVersion,
            toVersion: version,
            status: 'success',
            backupMode,
          },
          profileId,
        );
      } catch (logError: unknown) {
        const msg = formatUnknownError(logError);
        await bestEffortLogError(`[rollback ${item.id}] append install log failed: ${msg}`);
        notifyInstallLogWarning(
          i18n.t('common:errors.installLogWriteFailed', {
            detail: msg,
            defaultValue: `履歴ログの保存に失敗しました: ${msg}`,
          }),
        );
      }
      emit(1, 'done', i18n.t('common:status.completed'));
      try {
        await logInfo(`[rollback ${item.id}] completed to=${version}`);
      } catch {}
    } catch (error) {
      if (committed) {
        throw error;
      }
      const rollbackResult = tx
        ? await tx.rollback(`rollback ${item.id}`)
        : { ok: true, failures: [], stashDir: '', preservedStash: false };
      if (installedIdUpdated && rollbackResult.ok) {
        try {
          const revertedMap =
            typeof previousStoredVersion === 'string'
              ? await addInstalledId(item.id, previousStoredVersion, profileId)
              : await removeInstalledId(item.id, profileId);
          if (dispatch) {
            dispatch({ type: 'SET_INSTALLED_MAP', payload: revertedMap });
          }
        } catch (revertError: unknown) {
          await bestEffortLogError(
            `[rollback ${item.id}] revert installed map failed: ${formatUnknownError(revertError)}`,
          );
        }
      }

      try {
        await syncDetectedVersionWithDispatch(item, dispatch, {
          bypassCache: true,
          expectedProfileId: profileId,
        });
      } catch {}

      let detail = formatUnknownError(error) || 'unknown error';
      if (!rollbackResult.ok) {
        detail = `${detail} (failed to restore current files: ${rollbackResult.failures.join(', ')}; backup preserved at ${rollbackResult.stashDir})`;
      }

      try {
        await appendInstallLogEntry(
          {
            packageId: item.id,
            packageName,
            action: 'rollback',
            fromVersion: currentVersion,
            toVersion: version,
            status: 'failed',
            error: detail,
            backupMode,
          },
          profileId,
        );
      } catch (logError: unknown) {
        const msg = formatUnknownError(logError);
        await bestEffortLogError(`[rollback ${item.id}] append failed log failed: ${msg}`);
        notifyInstallLogWarning(
          i18n.t('common:errors.installLogWriteFailed', {
            detail: msg,
            defaultValue: `履歴ログの保存に失敗しました: ${msg}`,
          }),
        );
      }
      await bestEffortLogError(`[rollback ${item.id}] failed: ${detail}`);
      emit(1, 'error', detail);
      throw !rollbackResult.ok ? new Error(detail, { cause: error }) : error;
    } finally {
      await session.release();
    }
  }, options?.expectedCatalogGeneration);
}
