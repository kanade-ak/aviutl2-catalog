import * as tauriPath from '@tauri-apps/api/path';
import * as tauriFs from '@tauri-apps/plugin-fs';
import { i18n } from '@/i18n';
import { acquireProfileOperationSession, assertActiveProfileMatches } from '../aviutl2Profiles';
import { MISSING_DETECT_RESULT } from '../detectResult';
import { formatUnknownError } from '../errors';
import { ensureExtensionSettingsLoadedStrict, getBackupModeSync } from '../extensionSettings';
import { addInstalledId, detectInstalledVersionsMap, loadInstalledMap, removeInstalledId } from '../installed-map';
import { ipc } from '../invokeIpc';
import { bestEffortLogError, logInfo } from '../logging';
import { recordPackageStateEvent } from '../package-state';
import { syncDetectedVersionWithDispatch } from './actions';
import { createVersionBackup, expandVersionFilePaths } from './backup';
import { appendInstallLogEntry, notifyInstallLogWarning } from './install-log';
import { createInstallProgressTools } from './install-progress';
import { executeInstallStep } from './install-step';
import { withPackageOperationLock } from './operation-lock';
import {
  createOverwriteBackup,
  deleteOverwriteBackupDir,
  extendOverwriteBackup,
  type OverwriteBackupManifest,
} from './overwrite-backup';
import { normalizePathForCompare } from './path-helpers';
import {
  deletePath,
  ensureAbsolutePath,
  ensureAviutlClosed,
  ensurePathWithinAllowedRoots,
  ensureTmpDir,
  expandMacros,
  getAllowedOperationRoots,
} from './runtime';
import { normalizeInstallerConfig, toTestOperationKind, toTestOperationLabel } from './shape';
import {
  collectCopyDestinationFiles,
  collectExistingFilesInPath,
  createRecoveryStashDir,
  PackageFileTransaction,
} from './transaction';
import type {
  CatalogDispatchFn,
  InstallerAction,
  InstallerMacroContext,
  InstallerMacroDirOverrides,
  InstallProgressPayload,
  InstallerRunnableItem,
  TestOperationKind,
} from './types';
import {
  collectUniqueFilesAcrossVersionEntries,
  collectVersionEntriesByName,
  hasStrictVersionHashes,
  isVersionAmbiguousDuplicate,
  resolveUniqueVersionEntry,
} from './version-utils';

export type InstallHistoryAction = 'install' | 'update' | 'rollback';

export interface RunInstallerOptions {
  action?: InstallHistoryAction;
  skipHistory?: boolean;
  testMode?: boolean;
  expectedProfileId?: string;
  expectedCatalogGeneration?: number;
  skipDependencyCheck?: boolean;
  catalogItems?: readonly InstallerRunnableItem[];
  macroDirOverrides?: InstallerMacroDirOverrides;
}

type InstallStepOperation = {
  kind: TestOperationKind;
  summary: string;
  fromPath: string;
  toPath: string;
  targetPath: string;
};

function isMutatingStep(action: InstallerAction['action']): boolean {
  return (
    action === 'copy' ||
    action === 'delete' ||
    action === 'run' ||
    action === 'runAuoSetup' ||
    action === 'extract' ||
    action === 'extractSfx'
  );
}

function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const target = normalizePathForCompare(targetPath);
  const base = normalizePathForCompare(baseDir);
  if (!target || !base) return false;
  return target === base || target.startsWith(`${base}/`);
}

function dedupePaths(paths: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const key = trimmed.replaceAll('\\', '/').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export async function runInstallerForItem(
  item: InstallerRunnableItem,
  dispatch: CatalogDispatchFn,
  onProgress?: (progress: InstallProgressPayload) => void,
  onOperation?: (operation: Record<string, unknown>) => void,
  options?: RunInstallerOptions,
): Promise<void> {
  await withPackageOperationLock(async () => {
    await ensureAviutlClosed();
    await ensureExtensionSettingsLoadedStrict();

    const version = typeof item.latestVersion === 'string' ? item.latestVersion.trim() : '';
    // セッション確保/一時ディレクトリ作成より先に実行可能な版定義を確定する
    const versions = Array.isArray(item.versions) ? item.versions : [];
    if (!version) {
      throw new Error(`[installer ${item.id}] latestVersion is empty`);
    }
    const toEntry = resolveUniqueVersionEntry(versions, version, item.id);
    if (!toEntry) {
      throw new Error(`[installer ${item.id}] catalog version entry is missing for ${version}`);
    }

    const session = await acquireProfileOperationSession(
      options?.expectedProfileId,
      options?.expectedCatalogGeneration,
    );
    const { profileId, generation, catalogGeneration } = session;

    const idVersion = `${item.id}-${version}`.replace(/[^A-Za-z0-9._-]/g, '_');
    const isTestMode = options?.testMode === true;
    const packageName = String(item.name || item.id);
    const recordHistory = !options?.skipHistory && !isTestMode;
    const backupMode = getBackupModeSync();

    let tmpDir = '';
    let fromVersion = '';
    let resolvedAction: InstallHistoryAction = options?.action ?? 'install';
    let installedMap: Record<string, string> = {};
    let previousStoredVersion: string | undefined;
    let expandedFromFiles: string[] = [];
    let expandedToFiles: string[] = [];
    let overwriteBackup: OverwriteBackupManifest | null = null;
    let installedIdUpdated = false;
    let externalMutatingStarted = false;
    let committed = false;
    let tx: PackageFileTransaction | null = null;

    try {
      tmpDir = await ensureTmpDir(idVersion, profileId);
      tx = new PackageFileTransaction(
        await createRecoveryStashDir(profileId, item.id, 'install', isTestMode ? tmpDir : undefined),
      );
      const installer = normalizeInstallerConfig(item.installer);
      const ctx: InstallerMacroContext = {
        tmpDir,
        downloadPath: '',
        ...(options?.macroDirOverrides ? { dirOverrides: options.macroDirOverrides } : {}),
      };
      const allowedRoots = await getAllowedOperationRoots(ctx);
      const steps = installer.installSteps;

      // installed map の破損/読込エラーを空扱いせず即時中断する
      installedMap = await loadInstalledMap({ expectedProfileId: profileId });
      previousStoredVersion = typeof installedMap[item.id] === 'string' ? installedMap[item.id] : undefined;
      fromVersion = String(item.installedVersion || previousStoredVersion || '').trim();
      resolvedAction = options?.action ?? (fromVersion && version && fromVersion !== version ? 'update' : 'install');
      const isVersionUpdate = recordHistory && Boolean(fromVersion && version && fromVersion !== version);

      // 旧版が同名異内容の重複定義を持っても一意な最新版への更新を止めない
      const fromFiles = isVersionUpdate
        ? isVersionAmbiguousDuplicate(versions, fromVersion)
          ? collectUniqueFilesAcrossVersionEntries(collectVersionEntriesByName(versions, fromVersion))
          : (resolveUniqueVersionEntry(versions, fromVersion, item.id)?.files ?? [])
        : [];

      // 必須依存パッケージが未導入ならインストールを中断する
      if (
        !isTestMode &&
        !options?.skipDependencyCheck &&
        Array.isArray(item.relations?.requires) &&
        item.relations.requires.length > 0
      ) {
        const requiredIds = item.relations.requires
          .map((id) => String(id || '').trim())
          .filter((id) => id && id !== item.id);
        if (requiredIds.length > 0) {
          const catalogById = new Map<string, InstallerRunnableItem>();
          for (const candidate of options?.catalogItems ?? []) {
            if (candidate?.id) catalogById.set(candidate.id, candidate);
          }
          const detectableDeps = requiredIds
            .map((id) => catalogById.get(id))
            .filter(
              (dep): dep is InstallerRunnableItem =>
                Boolean(dep) &&
                Array.isArray(dep?.versions) &&
                dep.versions.some((v) => Array.isArray(v?.files) && v.files.length > 0),
            );
          const detectedDeps =
            detectableDeps.length > 0
              ? await detectInstalledVersionsMap(detectableDeps, { expectedProfileId: profileId })
              : {};
          const missingDeps: string[] = [];
          for (const depId of requiredIds) {
            const depDetected = detectedDeps[depId];
            const isPresent = depDetected ? depDetected.kind !== 'missing' : Boolean(installedMap[depId]);
            if (!isPresent) {
              missingDeps.push(depId);
            }
          }
          if (missingDeps.length > 0) {
            throw new Error(`[installer ${item.id}] missing required dependencies: ${missingDeps.join(', ')}`);
          }
        }
      }

      const { emitProgress, createDownloadProgressReporter } = createInstallProgressTools(steps.length, onProgress);
      emitProgress(0, null, -1, 'init');

      try {
        await logInfo(`[installer ${item.id}] start version=${version || ''} steps=${steps.length}`);
      } catch {}

      if (fromFiles.length) {
        expandedFromFiles = await expandVersionFilePaths(fromFiles, ctx.dirOverrides);
      }
      if (toEntry?.files?.length) {
        expandedToFiles = await expandVersionFilePaths(toEntry.files, ctx.dirOverrides);
      }

      if (isVersionUpdate && fromFiles.length) {
        let existingCount = 0;
        for (const filePath of expandedFromFiles) {
          try {
            if (await tauriFs.exists(filePath)) existingCount += 1;
          } catch {}
        }
        if (backupMode) {
          // バックアップモード有効時は対象ファイルが存在しバックアップを作成できない場合に更新を中断する
          const versionBackup = await createVersionBackup({
            profileId,
            packageId: item.id,
            packageName,
            version: fromVersion,
            files: fromFiles,
            expandedPaths: expandedFromFiles,
          });
          if (existingCount > 0 && !versionBackup) {
            throw new Error(
              `[installer ${item.id}] backup failed: could not create version backup for ${fromVersion} before update`,
            );
          }
        } else {
          try {
            await createVersionBackup({
              profileId,
              packageId: item.id,
              packageName,
              version: fromVersion,
              files: fromFiles,
              expandedPaths: expandedFromFiles,
            });
          } catch (backupError: unknown) {
            await bestEffortLogError(`[installer ${item.id}] backup failed: ${formatUnknownError(backupError)}`);
          }
        }
      }

      const hasCopyStep = steps.some((step) => step.action === 'copy');
      const hasExternalStep = steps.some((step) => step.action === 'run' || step.action === 'runAuoSetup');
      const removeOriginalsForCopy = hasCopyStep && !hasExternalStep;
      let baseVersionPathsStaged = false;

      const ensureOverwriteBackupForPaths = async (
        current: OverwriteBackupManifest | null,
        extraPaths: readonly string[],
        removeOriginals: boolean,
      ): Promise<OverwriteBackupManifest | null> => {
        if (!backupMode || resolvedAction !== 'update' || !isVersionUpdate) return current;
        const cleanExtra = dedupePaths(extraPaths);
        if (!current) {
          const mergedToFiles = dedupePaths([...expandedToFiles, ...cleanExtra]);
          if (expandedFromFiles.length === 0 && mergedToFiles.length === 0) return null;
          return await createOverwriteBackup({
            profileId,
            packageId: item.id,
            packageName,
            fromVersion,
            toVersion: version,
            fromFiles: expandedFromFiles,
            toFiles: mergedToFiles,
            removeOriginals,
            hasExternalInstaller: hasExternalStep,
          });
        }
        if (cleanExtra.length > 0) {
          return await extendOverwriteBackup(current, cleanExtra, { removeOriginals });
        }
        return current;
      };

      for (let idx = 0; idx < steps.length; idx++) {
        const step = steps[idx];
        assertActiveProfileMatches(profileId, generation, catalogGeneration);

        // 最初の破壊的ステップの直前でバージョン定義ファイルと実操作対象ファイルを両方退避する
        if (isMutatingStep(step.action)) {
          if (step.action === 'extract' || step.action === 'extractSfx') {
            const toAbs = ensurePathWithinAllowedRoots(
              ensureAbsolutePath(await expandMacros(step.to || '{tmp}', ctx), `install.${step.action}.to`),
              `install.${step.action}.to`,
              allowedRoots,
            );
            // {tmp} 外の実ディレクトリへ直接展開する場合は退避/上書きバックアップ対象に含める
            if (!isPathInsideDir(toAbs, tmpDir)) {
              if (!baseVersionPathsStaged) {
                baseVersionPathsStaged = true;
                await tx.stagePaths(dedupePaths([...expandedFromFiles, ...expandedToFiles]));
              }
              let extractDestFiles: string[] = [];
              if (step.action === 'extract') {
                const fromAbs = ensurePathWithinAllowedRoots(
                  ensureAbsolutePath(await expandMacros(step.from || ctx.downloadPath, ctx), 'install.extract.from'),
                  'install.extract.from',
                  allowedRoots,
                );
                try {
                  const entries = await ipc.listZipEntries({ zipPath: fromAbs });
                  extractDestFiles = await Promise.all(entries.map((entry) => tauriPath.join(toAbs, entry)));
                } catch {
                  // 一覧取得失敗時はバージョン定義ファイル退避を継続する
                }
              }
              if (extractDestFiles.length > 0) {
                await tx.stagePaths(extractDestFiles);
              }
              overwriteBackup = await ensureOverwriteBackupForPaths(overwriteBackup, extractDestFiles, false);
            }
          } else {
            if (!baseVersionPathsStaged) {
              baseVersionPathsStaged = true;
              await tx.stagePaths(dedupePaths([...expandedFromFiles, ...expandedToFiles]));
            }

            if (step.action === 'copy') {
              const fromAbs = ensurePathWithinAllowedRoots(
                ensureAbsolutePath(await expandMacros(step.from, ctx), 'install.copy.from'),
                'install.copy.from',
                allowedRoots,
              );
              const toAbs = ensurePathWithinAllowedRoots(
                ensureAbsolutePath(await expandMacros(step.to, ctx), 'install.copy.to'),
                'install.copy.to',
                allowedRoots,
              );
              const copyDestFiles = await collectCopyDestinationFiles(fromAbs, toAbs);
              await tx.stagePaths(copyDestFiles);
              overwriteBackup = await ensureOverwriteBackupForPaths(
                overwriteBackup,
                copyDestFiles,
                removeOriginalsForCopy,
              );
            } else if (step.action === 'delete') {
              const deleteAbs = ensurePathWithinAllowedRoots(
                ensureAbsolutePath(await expandMacros(step.path, ctx), 'install.delete.path'),
                'install.delete.path',
                allowedRoots,
                { requireStrictDescendant: true },
              );
              await tx.stagePath(deleteAbs);
              const existingFiles = await collectExistingFilesInPath(deleteAbs);
              overwriteBackup = await ensureOverwriteBackupForPaths(overwriteBackup, existingFiles, false);
            } else {
              // run/runAuoSetup は開始前に退避し実行開始フラグを立てる
              overwriteBackup = await ensureOverwriteBackupForPaths(overwriteBackup, [], false);
              externalMutatingStarted = true;
            }
          }
        }

        const stepOperation: InstallStepOperation = {
          kind: toTestOperationKind(step.action),
          summary: toTestOperationLabel(step.action),
          fromPath: '',
          toPath: '',
          targetPath: '',
        };
        const runningUnits = idx;
        const reportDownloadProgress = createDownloadProgressReporter(step, idx, runningUnits);
        emitProgress(runningUnits, step, idx, 'running');

        try {
          await executeInstallStep({
            itemId: item.id,
            installerSource: installer.source,
            step: step as InstallerAction,
            tmpDir,
            ctx,
            stepOperation,
            onOperation,
            reportDownloadProgress,
            skipDownloadPolicy: isTestMode,
            expectedVersion: version,
            expectedSha256: installer.downloadSha256,
          });
          emitProgress(idx + 1, step, idx, 'step-complete');
        } catch (e: unknown) {
          emitProgress(runningUnits, step, idx, 'error');
          const err = e instanceof Error ? e : new Error(String(e));
          const stepAction = step.action;
          if (typeof onOperation === 'function') {
            try {
              onOperation({
                kind: stepOperation.kind,
                status: 'error',
                summary: i18n.t('register:tests.operationFailed', { action: toTestOperationLabel(stepAction) }),
                detail: err.message || String(err),
                fromPath: stepOperation.fromPath,
                toPath: stepOperation.toPath,
                targetPath: stepOperation.targetPath,
              });
            } catch {}
          }
          const prefix = `[installer ${item.id}] step ${idx + 1}/${steps.length} action=${stepAction} failed`;
          await bestEffortLogError(`${prefix}:\n${err.message}\n${err.stack ?? '(no stack)'}`);
          throw new Error(`${prefix}: ${err.message}`, { cause: e });
        }
      }

      if (!isTestMode) {
        assertActiveProfileMatches(profileId, generation, catalogGeneration);
        // 完了後にキャッシュをバイパスして実ファイルを厳密検証する
        const hasDetectableFiles = toEntry.files.length > 0;
        const detectedMap = hasDetectableFiles
          ? await detectInstalledVersionsMap([item], { bypassCache: true, expectedProfileId: profileId })
          : {};
        const detectedResult = detectedMap[item.id] ?? MISSING_DETECT_RESULT;
        if (hasDetectableFiles && detectedResult.kind === 'missing') {
          throw new Error(
            `[installer ${item.id}] verification failed: installed files were not found after running installer`,
          );
        }
        if (hasStrictVersionHashes(toEntry)) {
          if (detectedResult.kind !== 'detected') {
            throw new Error(
              `[installer ${item.id}] verification failed: installed files did not match expected version ${version || '(unknown)'} (detected: ${detectedResult.kind})`,
            );
          }
          if (version && detectedResult.version !== version) {
            throw new Error(
              `[installer ${item.id}] verification failed: detected ${detectedResult.version} instead of requested ${version}`,
            );
          }
        } else if (hasDetectableFiles) {
          if (detectedResult.kind === 'detected' && version && detectedResult.version !== version) {
            throw new Error(
              `[installer ${item.id}] verification failed: detected ${detectedResult.version} instead of requested ${version}`,
            );
          }
          if (isVersionUpdate && detectedResult.kind === 'detected' && detectedResult.version === fromVersion) {
            throw new Error(
              `[installer ${item.id}] verification failed: version remained ${fromVersion} instead of updating to ${version}`,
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
      }

      await tx.commit();
      committed = true;

      // コミット後の付随処理は失敗してもインストールを巻き戻さない
      if (!isTestMode) {
        try {
          await recordPackageStateEvent('install', item.id);
        } catch (e: unknown) {
          await bestEffortLogError(`[installer ${item.id}] record package-state failed: ${formatUnknownError(e)}`);
        }
      }
      try {
        await logInfo(`[installer ${item.id}] completed version=${version || ''}`);
      } catch {}
      if (recordHistory) {
        try {
          await appendInstallLogEntry(
            {
              packageId: item.id,
              packageName,
              action: resolvedAction,
              fromVersion,
              toVersion: version,
              status: 'success',
              backupMode,
              backupDir: overwriteBackup?.backupDir,
            },
            profileId,
          );
        } catch (logError: unknown) {
          const msg = formatUnknownError(logError);
          await bestEffortLogError(`[installer ${item.id}] append install log failed: ${msg}`);
          notifyInstallLogWarning(
            i18n.t('common:errors.installLogWriteFailed', {
              detail: msg,
              defaultValue: `履歴ログの保存に失敗しました: ${msg}`,
            }),
          );
        }
      }
      emitProgress(steps.length, null, null, 'done');
    } catch (e: unknown) {
      if (committed) {
        throw e;
      }
      let detail = formatUnknownError(e) || 'unknown error';
      const rollbackResult = tx
        ? await tx.rollback(`installer ${item.id}`)
        : { ok: true, failures: [], stashDir: '', preservedStash: false };

      if (rollbackResult.ok) {
        if (overwriteBackup) {
          await deleteOverwriteBackupDir(overwriteBackup.backupDir);
        }
      } else {
        const preservedLocations = [
          rollbackResult.preservedStash ? rollbackResult.stashDir : '',
          overwriteBackup?.backupDir || '',
        ].filter(Boolean);
        detail = `${detail} (partial rollback failed: ${rollbackResult.failures.join(', ')}; backups preserved at: ${preservedLocations.join(', ')})`;
      }

      if (externalMutatingStarted) {
        detail = `${detail} (external installer already ran; complete rollback cannot be guaranteed)`;
      }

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
            `[installer ${item.id}] revert installed map failed: ${formatUnknownError(revertError)}`,
          );
        }
      }

      if (!isTestMode) {
        try {
          await syncDetectedVersionWithDispatch(item, dispatch, {
            bypassCache: true,
            expectedProfileId: profileId,
          });
        } catch {}
      }

      if (recordHistory) {
        try {
          await appendInstallLogEntry(
            {
              packageId: item.id,
              packageName,
              action: resolvedAction,
              fromVersion,
              toVersion: version,
              status: 'failed',
              error: detail,
              backupMode,
              backupDir: overwriteBackup && !rollbackResult.ok ? overwriteBackup.backupDir : undefined,
            },
            profileId,
          );
        } catch (logError: unknown) {
          const msg = formatUnknownError(logError);
          await bestEffortLogError(`[installer ${item.id}] append failed log failed: ${msg}`);
          notifyInstallLogWarning(
            i18n.t('common:errors.installLogWriteFailed', {
              detail: msg,
              defaultValue: `履歴ログの保存に失敗しました: ${msg}`,
            }),
          );
        }
      }
      await bestEffortLogError(`[installer ${item.id}] error: ${detail}`);
      throw !rollbackResult.ok || externalMutatingStarted ? new Error(detail, { cause: e }) : e;
    } finally {
      if (tmpDir && import.meta.env?.VITE_KEEP_INSTALLER_TMP !== '1') {
        try {
          await deletePath(tmpDir);
        } catch (e: unknown) {
          await bestEffortLogError(`[installer ${item.id}] cleanup tmp failed: ${formatUnknownError(e)}`);
        }
      }
      try {
        const { closeBoothAuthWindow } = await import('./download');
        await closeBoothAuthWindow();
      } finally {
        await session.release();
      }
    }
  }, options?.expectedCatalogGeneration);
}
