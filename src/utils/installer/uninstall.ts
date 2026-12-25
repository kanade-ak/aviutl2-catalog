import * as tauriFs from '@tauri-apps/plugin-fs';
import { i18n } from '@/i18n';
import { acquireProfileOperationSession, assertActiveProfileMatches } from '../aviutl2Profiles';
import { MISSING_DETECT_RESULT } from '../detectResult';
import { assertNever, formatUnknownError } from '../errors';
import { ensureExtensionSettingsLoadedStrict, getBackupModeSync } from '../extensionSettings';
import { addInstalledId, detectInstalledVersionsMap, loadInstalledMap, removeInstalledId } from '../installed-map';
import { bestEffortLogError, logInfo } from '../logging';
import { recordPackageStateEvent } from '../package-state';
import { executeDeleteAction, executeRunAction, syncDetectedVersionWithDispatch } from './actions';
import { deleteVersionBackups, expandVersionFilePaths } from './backup';
import { appendInstallLogEntry, notifyInstallLogWarning } from './install-log';
import { withPackageOperationLock } from './operation-lock';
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
import { emitTestOperation, normalizeInstallerConfig, toTestOperationKind, toTestOperationLabel } from './shape';
import { createRecoveryStashDir, PackageFileTransaction } from './transaction';
import type {
  CatalogDispatchFn,
  InstallerMacroContext,
  InstallerMacroDirOverrides,
  InstallerRunnableItem,
  TestOperationKind,
} from './types';

export interface RunUninstallerOptions {
  skipHistory?: boolean;
  testMode?: boolean;
  expectedProfileId?: string;
  expectedCatalogGeneration?: number;
  macroDirOverrides?: InstallerMacroDirOverrides;
}

export async function runUninstallerForItem(
  item: InstallerRunnableItem,
  dispatch: CatalogDispatchFn,
  onOperation?: (operation: Record<string, unknown>) => void,
  options?: RunUninstallerOptions,
): Promise<void> {
  await withPackageOperationLock(async () => {
    await ensureAviutlClosed();
    await ensureExtensionSettingsLoadedStrict();
    const session = await acquireProfileOperationSession(
      options?.expectedProfileId,
      options?.expectedCatalogGeneration,
    );
    const { profileId, generation, catalogGeneration } = session;

    const backupMode = getBackupModeSync();
    const version = typeof item.latestVersion === 'string' ? item.latestVersion.trim() : '';
    const idVersion = `${item.id}-${version || 'latest'}`.replace(/[^A-Za-z0-9._-]/g, '_');
    const isTestMode = options?.testMode === true;
    const packageName = String(item.name || item.id);
    const recordHistory = !options?.skipHistory && !isTestMode;

    let tmpDir = '';
    let fromVersion = '';
    let previousStoredVersion: string | undefined;
    let installedIdRemoved = false;
    let externalStarted = false;
    let committed = false;
    let tx: PackageFileTransaction | null = null;

    try {
      tmpDir = await ensureTmpDir(idVersion, profileId);
      // 復旧用 stash は一時ディレクトリ外の永続リカバリ領域に配置する (テストモードは一時ディレクトリ内に隔離)
      tx = new PackageFileTransaction(
        await createRecoveryStashDir(profileId, item.id, 'uninstall', isTestMode ? tmpDir : undefined),
      );
      const installer = normalizeInstallerConfig(item.installer);
      const ctx: InstallerMacroContext = {
        tmpDir,
        downloadPath: '',
        ...(options?.macroDirOverrides ? { dirOverrides: options.macroDirOverrides } : {}),
      };
      const allowedRoots = await getAllowedOperationRoots(ctx);
      const uninstallSteps = installer.uninstallSteps;
      const installedMap = await loadInstalledMap({ expectedProfileId: profileId });
      previousStoredVersion = typeof installedMap[item.id] === 'string' ? installedMap[item.id] : undefined;
      fromVersion = String(item.installedVersion || previousStoredVersion || '').trim();

      const deleteTargetPaths: string[] = [];
      const seenDeleteKeys = new Set<string>();

      // 削除ステップの対象を事前に永続 stash へ退避し途中失敗時にロールバックできるようにする
      for (const step of uninstallSteps) {
        if (step.action !== 'delete') continue;
        const expanded = await expandMacros(step.path, ctx);
        const absPath = ensurePathWithinAllowedRoots(
          ensureAbsolutePath(expanded, 'uninstall.delete.path'),
          'uninstall.delete.path',
          allowedRoots,
          { requireStrictDescendant: true },
        );
        const key = normalizePathForCompare(absPath);
        if (seenDeleteKeys.has(key)) continue;
        seenDeleteKeys.add(key);
        deleteTargetPaths.push(absPath);
        await tx.stagePath(absPath);
      }

      // 外部アンインストーラーがある場合も把握できるバージョン定義ファイルを退避しておく
      if (uninstallSteps.some((step) => step.action === 'run') && Array.isArray(item.versions)) {
        const matched = item.versions.filter((v) => Array.isArray(v?.files) && v.files.length > 0);
        for (const entry of matched) {
          const paths = await expandVersionFilePaths(entry.files, ctx.dirOverrides);
          for (const p of paths) {
            if (await tauriFs.exists(p)) {
              await tx.stagePath(p);
            }
          }
        }
      }

      try {
        try {
          await logInfo(`[uninstall ${item.id}] start steps=${uninstallSteps.length}`);
        } catch {}

        for (let i = 0; i < uninstallSteps.length; i++) {
          assertActiveProfileMatches(profileId, generation, catalogGeneration);
          const step = uninstallSteps[i];
          const stepAction = step.action;
          const stepOperation: {
            kind: TestOperationKind;
            summary: string;
            targetPath?: string;
          } = {
            kind: toTestOperationKind(stepAction),
            summary: toTestOperationLabel(stepAction),
          };
          try {
            switch (stepAction) {
              case 'delete': {
                await executeDeleteAction({
                  logPrefix: 'uninstall',
                  itemId: item.id,
                  pathValue: step.path,
                  ctx,
                  pathLabel: 'uninstall.delete.path',
                  stepOperation,
                  onOperation,
                });
                break;
              }
              case 'run': {
                // 実行開始前にフラグを立て非0終了/タイムアウトでも部分変更の可能性を示す
                externalStarted = true;
                await executeRunAction({
                  step,
                  ctx,
                  pathLabel: 'uninstall.run.path',
                  stepOperation,
                  onOperation,
                });
                break;
              }
              default:
                assertNever(stepAction);
            }
          } catch (e: unknown) {
            const msg = `[uninstall ${item.id}] step ${i + 1}/${uninstallSteps.length} action=${stepAction} failed: ${formatUnknownError(e)}`;
            emitTestOperation(onOperation, {
              kind: stepOperation.kind,
              status: 'error',
              summary: i18n.t('register:tests.operationFailed', { action: toTestOperationLabel(stepAction) }),
              detail: formatUnknownError(e),
              targetPath: stepOperation.targetPath,
            });
            await bestEffortLogError(msg);
            throw new Error(msg, { cause: e });
          }
        }

        if (!isTestMode) {
          assertActiveProfileMatches(profileId, generation, catalogGeneration);

          // 全 delete 対象パスの消失を先に確認する
          const remainingTargets: string[] = [];
          for (const targetPath of deleteTargetPaths) {
            if (await tauriFs.exists(targetPath)) {
              remainingTargets.push(targetPath);
            }
          }
          if (remainingTargets.length > 0) {
            throw new Error(
              `[uninstall ${item.id}] verification failed: target paths still exist after uninstall (${remainingTargets.join(', ')})`,
            );
          }

          // バージョン定義ファイルの消失を removeInstalledId より前に検証する
          const hasDetectableFiles =
            Array.isArray(item.versions) &&
            item.versions.some((entry) => Array.isArray(entry?.files) && entry.files.length > 0);
          if (hasDetectableFiles) {
            const detectedMap = await detectInstalledVersionsMap([item], {
              bypassCache: true,
              expectedProfileId: profileId,
            });
            const detectedResult = detectedMap[item.id] ?? MISSING_DETECT_RESULT;
            if (detectedResult.kind !== 'missing') {
              const detectedLabel = detectedResult.kind === 'detected' ? detectedResult.version : detectedResult.kind;
              throw new Error(
                `[uninstall ${item.id}] verification failed: package files still remain after uninstall (detected: ${detectedLabel})`,
              );
            }
          }

          // 検証成功後にのみ installed map から削除する
          const nextInstalledMap = await removeInstalledId(item.id, profileId);
          installedIdRemoved = true;
          if (dispatch) {
            dispatch({ type: 'SET_INSTALLED_MAP', payload: nextInstalledMap });
            dispatch({
              type: 'SET_DETECTED_ONE',
              payload: { id: item.id, result: MISSING_DETECT_RESULT },
            });
          }
        }

        await tx.commit();
        committed = true;

        // コミット後の付随処理は失敗しても削除をロールバックしない
        if (!isTestMode) {
          if (recordHistory) {
            try {
              await appendInstallLogEntry(
                {
                  packageId: item.id,
                  packageName,
                  action: 'uninstall',
                  fromVersion,
                  toVersion: '',
                  status: 'success',
                  backupMode,
                },
                profileId,
              );
            } catch (logError: unknown) {
              const msg = formatUnknownError(logError);
              await bestEffortLogError(`[uninstall ${item.id}] append install log failed: ${msg}`);
              notifyInstallLogWarning(
                i18n.t('common:errors.installLogWriteFailed', {
                  detail: msg,
                  defaultValue: `履歴ログの保存に失敗しました: ${msg}`,
                }),
              );
            }
            try {
              await deleteVersionBackups(item.id, profileId);
            } catch (backupError: unknown) {
              await bestEffortLogError(
                `[uninstall ${item.id}] delete version backups failed: ${formatUnknownError(backupError)}`,
              );
            }
          }
          try {
            await recordPackageStateEvent('uninstall', item.id);
          } catch (e: unknown) {
            await bestEffortLogError(`[uninstall ${item.id}] record package-state failed: ${formatUnknownError(e)}`);
          }
        }
        try {
          await logInfo(`[uninstall ${item.id}] completed`);
        } catch {}
      } catch (e: unknown) {
        if (committed) {
          throw e;
        }
        const rollbackResult = tx
          ? await tx.rollback(`uninstall ${item.id}`)
          : { ok: true, failures: [], stashDir: '', preservedStash: false };

        if (installedIdRemoved && rollbackResult.ok && typeof previousStoredVersion === 'string') {
          try {
            const restoredMap = await addInstalledId(item.id, previousStoredVersion, profileId);
            if (dispatch) {
              dispatch({ type: 'SET_INSTALLED_MAP', payload: restoredMap });
            }
          } catch (restoreMapError: unknown) {
            await bestEffortLogError(
              `[uninstall ${item.id}] restore installed map failed: ${formatUnknownError(restoreMapError)}`,
            );
          }
        }

        let detail = formatUnknownError(e);
        if (!rollbackResult.ok) {
          detail = `${detail} (partial uninstall: failed to restore ${rollbackResult.failures.join(', ')}; backup preserved at ${rollbackResult.stashDir})`;
        } else if (externalStarted) {
          detail = `${detail} (partial uninstall: an external uninstaller step started; state may be partially modified and cannot be fully restored)`;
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
                action: 'uninstall',
                fromVersion,
                toVersion: '',
                status: 'failed',
                error: detail,
                backupMode,
              },
              profileId,
            );
          } catch (logError: unknown) {
            const msg = formatUnknownError(logError);
            await bestEffortLogError(`[uninstall ${item.id}] append failed log failed: ${msg}`);
            notifyInstallLogWarning(
              i18n.t('common:errors.installLogWriteFailed', {
                detail: msg,
                defaultValue: `履歴ログの保存に失敗しました: ${msg}`,
              }),
            );
          }
        }
        await bestEffortLogError(`[uninstall ${item.id}] error: ${detail}`);
        throw !rollbackResult.ok || externalStarted ? new Error(detail, { cause: e }) : e;
      }
    } catch (earlyError: unknown) {
      await bestEffortLogError(`[uninstall ${item.id}] error: ${formatUnknownError(earlyError)}`);
      if (tx && !tx.isStashPreserved) {
        await tx.cleanup();
      }
      throw earlyError;
    } finally {
      // 復旧 stash は tmpDir の外にあるため tmpDir は安全に削除できる
      if (tmpDir && import.meta.env?.VITE_KEEP_INSTALLER_TMP !== '1') {
        try {
          await deletePath(tmpDir);
        } catch (e: unknown) {
          await bestEffortLogError(`[uninstall ${item.id}] cleanup tmp failed: ${formatUnknownError(e)}`);
        }
      }
      await session.release();
    }
  }, options?.expectedCatalogGeneration);
}
