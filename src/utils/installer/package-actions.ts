import { i18n } from '@/i18n';
import { acquireProfileOperationSession, assertActiveProfileMatches } from '../aviutl2Profiles';
import type { CatalogInstallPackage } from '../catalog-schema/distribution/installSchema';
import { loadInstallCatalog } from '../catalogClient';
import { assertCatalogSourceGeneration, getCatalogSourceGeneration } from '../catalogSource';
import { resolveInstallableCatalogItem } from '../catalogInstallItem';
import type { CatalogDispatch } from '../catalogStore';
import { MISSING_DETECT_RESULT } from '../detectResult';
import { formatUnknownError } from '../errors';
import { ensureExtensionSettingsLoadedStrict, getBackupModeSync } from '../extensionSettings';
import { detectInstalledVersionsMap, loadInstalledMap, removeInstalledId } from '../installed-map';
import { bestEffortLogError } from '../logging';
import { deleteVersionBackups } from './backup';
import { resolveDependencyInstallPlan } from './dependencies';
import { runInstallerForItem } from './install';
import { appendInstallLogEntry, notifyInstallLogWarning } from './install-log';
import { withPackageOperationLock } from './operation-lock';
import { hasInstaller } from './shape';
import type { Installer, InstallProgressPayload, InstallerRunnableItem } from './types';
import { runUninstallerForItem } from './uninstall';

function hasUninstallScript(item: InstallerRunnableItem & { installer: Installer }): boolean {
  return Array.isArray(item.installer?.uninstallSteps) && item.installer.uninstallSteps.length > 0;
}

function hasDetectableVersionFiles(item: InstallerRunnableItem): boolean {
  return (
    Array.isArray(item.versions) && item.versions.some((entry) => Array.isArray(entry?.files) && entry.files.length > 0)
  );
}

export interface RunPackageInstallActionOptions {
  expectedProfileId?: string;
  expectedCatalogGeneration?: number;
  catalogItems?: readonly InstallerRunnableItem[];
  onConfirmDependencies?: (dependencyIds: string[]) => Promise<boolean>;
}

/** ファイルが既に存在しないパッケージの管理情報のみを外す。実体が残る場合は誤って消さないよう拒否する */
export async function unregisterMissingPackageState(
  item: InstallerRunnableItem,
  dispatch: CatalogDispatch | null | undefined,
  options?: { expectedProfileId?: string; expectedCatalogGeneration?: number },
): Promise<void> {
  await withPackageOperationLock(async () => {
    await ensureExtensionSettingsLoadedStrict();
    const session = await acquireProfileOperationSession(
      options?.expectedProfileId,
      options?.expectedCatalogGeneration,
    );
    const { profileId, generation, catalogGeneration } = session;
    try {
      const backupMode = getBackupModeSync();
      const installedMapBefore = await loadInstalledMap({ expectedProfileId: profileId });
      const fromVersion = String(item.installedVersion || installedMapBefore[item.id] || '').trim();

      const hasFilesDef = hasDetectableVersionFiles(item);
      if (!hasFilesDef) {
        throw new Error(
          i18n.t('package:actions.missingUninstaller', {
            defaultValue: 'アンインストール手順が定義されていないため削除できません。',
          }),
        );
      }

      const detectedMap = await detectInstalledVersionsMap([item], {
        bypassCache: true,
        expectedProfileId: profileId,
      });
      const detected = detectedMap[item.id] ?? MISSING_DETECT_RESULT;
      if (detected.kind !== 'missing') {
        throw new Error(
          i18n.t('package:actions.missingUninstallerWithFiles', {
            defaultValue:
              'アンインストール定義を取得できないため削除を中止しました。ファイルがディスク上に残っています。',
          }),
        );
      }

      assertActiveProfileMatches(profileId, generation, catalogGeneration);
      const installedMap = await removeInstalledId(item.id, profileId);

      if (dispatch) {
        dispatch({ type: 'SET_INSTALLED_MAP', payload: installedMap });
        dispatch({
          type: 'SET_DETECTED_ONE',
          payload: { id: item.id, result: MISSING_DETECT_RESULT },
        });
      }

      try {
        await appendInstallLogEntry(
          {
            packageId: item.id,
            packageName: String(item.name || item.id),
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
        await bestEffortLogError(`[unregister ${item.id}] append install log failed: ${msg}`);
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
          `[unregister ${item.id}] delete version backups failed: ${formatUnknownError(backupError)}`,
        );
      }
    } finally {
      await session.release();
    }
  }, options?.expectedCatalogGeneration);
}

export type PackageInstallActionOutcome = 'installed' | 'cancelled';

export async function runPackageInstallAction(
  item: InstallerRunnableItem,
  dispatch: CatalogDispatch | null | undefined,
  onProgress?: (progress: InstallProgressPayload) => void,
  missingInstallerMessage: string = i18n.t('package:actions.missingInstaller'),
  options?: RunPackageInstallActionOptions,
): Promise<PackageInstallActionOutcome> {
  if (!hasInstaller(item)) throw new Error(missingInstallerMessage);
  const catalogGeneration = options?.expectedCatalogGeneration ?? getCatalogSourceGeneration();

  // 必須依存 (relations.requires) を解決し依存先から順次導入する
  let installPackages: Record<string, CatalogInstallPackage | undefined> = {};
  try {
    const installCatalog = await loadInstallCatalog();
    installPackages = { ...installCatalog.install.packages };
  } catch {
    // カタログキャッシュが無いテスト環境等ではアイテム自身の relations を利用する
  }
  assertCatalogSourceGeneration(catalogGeneration);
  if (!installPackages[item.id] && item.installer) {
    installPackages[item.id] = {
      installation: item.installer,
      ...(item.relations?.requires?.length ? { relations: { requires: item.relations.requires } } : {}),
    };
  }
  if (options?.catalogItems) {
    for (const candidate of options.catalogItems) {
      if (!candidate?.id || installPackages[candidate.id]) continue;
      if (hasInstaller(candidate)) {
        installPackages[candidate.id] = {
          installation: candidate.installer,
          ...(candidate.relations?.requires?.length ? { relations: { requires: candidate.relations.requires } } : {}),
        };
      }
    }
  }

  const rootRequires = installPackages[item.id]?.relations?.requires ?? item.relations?.requires ?? [];
  if (rootRequires.length === 0) {
    await runInstallerForItem(item, dispatch, onProgress, undefined, {
      expectedProfileId: options?.expectedProfileId,
      expectedCatalogGeneration: catalogGeneration,
      skipDependencyCheck: true,
    });
    return 'installed';
  }

  const session = await acquireProfileOperationSession(options?.expectedProfileId, catalogGeneration);
  try {
    const installedMap = await loadInstalledMap({ expectedProfileId: session.profileId });
    const catalogById = new Map<string, InstallerRunnableItem>();
    for (const candidate of options?.catalogItems ?? []) {
      if (candidate?.id) catalogById.set(candidate.id, candidate);
    }

    // 推移的な必須依存パッケージのみを抽出し実ファイル検出の対象を限定する
    const transitiveDepIds = new Set<string>();
    const queue = [...rootRequires];
    while (queue.length > 0) {
      const depId = String(queue.shift() || '').trim();
      if (!depId || depId === item.id || transitiveDepIds.has(depId)) continue;
      transitiveDepIds.add(depId);
      const nextRequires =
        installPackages[depId]?.relations?.requires ?? catalogById.get(depId)?.relations?.requires ?? [];
      for (const nested of nextRequires) {
        queue.push(nested);
      }
    }

    const installedIdSet = new Set<string>(
      Object.entries(installedMap)
        .filter(([, ver]) => typeof ver === 'string' && ver.trim().length > 0)
        .map(([id]) => id),
    );
    const detectableCandidates = Array.from(transitiveDepIds)
      .map((depId) => catalogById.get(depId))
      .filter(
        (candidate): candidate is InstallerRunnableItem => candidate != null && hasDetectableVersionFiles(candidate),
      );
    if (detectableCandidates.length > 0) {
      const detectedMap = await detectInstalledVersionsMap(detectableCandidates, {
        expectedProfileId: session.profileId,
      });
      for (const candidate of detectableCandidates) {
        const res = detectedMap[candidate.id] ?? MISSING_DETECT_RESULT;
        if (res.kind === 'missing') {
          installedIdSet.delete(candidate.id);
        } else {
          installedIdSet.add(candidate.id);
        }
      }
    }

    const plan = resolveDependencyInstallPlan({
      rootIds: [item.id],
      installPackages,
      installedIdSet,
    });

    if (plan.missingDependencyIds.length > 0) {
      if (options?.onConfirmDependencies) {
        const confirmed = await options.onConfirmDependencies(plan.missingDependencyIds);
        if (!confirmed) {
          return 'cancelled';
        }
      }

      for (const depId of plan.missingDependencyIds) {
        assertActiveProfileMatches(session.profileId, session.generation, session.catalogGeneration);
        const rawDep = catalogById.get(depId);
        let runnableDep: InstallerRunnableItem | null = null;
        if (rawDep) {
          runnableDep = hasInstaller(rawDep) ? rawDep : await resolveInstallableCatalogItem(rawDep);
        }
        if (!runnableDep || !hasInstaller(runnableDep)) {
          throw new Error(`Required dependency package cannot be installed automatically: ${depId}`);
        }
        await runInstallerForItem(runnableDep, dispatch, undefined, undefined, {
          expectedProfileId: session.profileId,
          expectedCatalogGeneration: catalogGeneration,
          skipDependencyCheck: true,
        });
      }
    }

    assertActiveProfileMatches(session.profileId, session.generation, session.catalogGeneration);
    await runInstallerForItem(item, dispatch, onProgress, undefined, {
      expectedProfileId: session.profileId,
      expectedCatalogGeneration: catalogGeneration,
      skipDependencyCheck: true,
    });
    return 'installed';
  } finally {
    await session.release();
  }
}

export async function runPackageRemoveAction(
  item: InstallerRunnableItem,
  dispatch: CatalogDispatch | null | undefined,
  options?: { expectedProfileId?: string; expectedCatalogGeneration?: number },
): Promise<void> {
  if (hasInstaller(item) && hasUninstallScript(item)) {
    await runUninstallerForItem(item, dispatch, undefined, {
      expectedProfileId: options?.expectedProfileId,
      expectedCatalogGeneration: options?.expectedCatalogGeneration,
    });
    return;
  }

  // 削除定義がない場合はファイルを残したまま管理情報だけ消さない
  await unregisterMissingPackageState(item, dispatch, options);
}
