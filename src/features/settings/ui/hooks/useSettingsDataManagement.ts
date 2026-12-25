import { useCallback, useState } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import * as tauriFs from '@tauri-apps/plugin-fs';
import { useTranslation } from 'react-i18next';
import type { Dispatch, SetStateAction } from 'react';
import {
  acquireProfileOperationSession,
  assertActiveProfileMatches,
  getActiveProfileIdSync,
  type ProfileOperationSession,
} from '@/utils/aviutl2Profiles';
import { loadInstallCatalog } from '@/utils/catalogClient';
import { getConfiguredCatalogSource } from '@/utils/catalogSource';
import { resolveInstallableCatalogItem } from '@/utils/catalogInstallItem';
import type { CatalogAction, CatalogStorePackage } from '@/utils/catalogStore';
import { getDetectedVersion, isInstalledDetectResult } from '@/utils/detectResult';
import { detectInstalledVersionsMap, loadInstalledMap, saveInstalledSnapshot } from '@/utils/installed-map';
import { hasInstaller, runInstallerForItem, runUninstallerForItem } from '@/utils/installer';
import { planInstalledSync } from '@/utils/installer/dependencies';
import { logError } from '@/utils/logging';
import { normalizeInstalledImport, normalizeInstalledImportEnvelope, toErrorMessage } from '../../model/helpers';

interface UseSettingsDataManagementParams {
  catalogItems: CatalogStorePackage[];
  dispatch: Dispatch<CatalogAction>;
  setError: Dispatch<SetStateAction<string>>;
}

async function logSettingsDataError(message: string, error: unknown): Promise<void> {
  try {
    await logError(`[settings] ${message}: ${toErrorMessage(error, 'unknown')}`);
  } catch {}
}

async function showDialogMessage(
  message: string,
  options: { title: string; kind: 'info' | 'warning' | 'error' },
): Promise<void> {
  try {
    await tauriDialog.message(message, options);
  } catch {}
}

function hasUninstaller(item: Awaited<ReturnType<typeof resolveInstallableCatalogItem>> | null | undefined): boolean {
  return Array.isArray(item?.installer?.uninstallSteps) && item.installer.uninstallSteps.length > 0;
}

export default function useSettingsDataManagement({
  catalogItems,
  dispatch,
  setError,
}: UseSettingsDataManagementParams) {
  const { t } = useTranslation(['settings', 'common']);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState('');

  const onExport = useCallback(async () => {
    if (syncBusy) return;
    setError('');
    setSyncBusy(true);
    setSyncStatus(t('dataManagement.status.pickExport'));
    const expectedProfileId = getActiveProfileIdSync().trim();
    try {
      const now = new Date();
      const stamp = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0'),
      ].join('');
      const output = await tauriDialog.save({
        title: t('dataManagement.dialogs.exportTitle'),
        defaultPath: `installed-export-${stamp}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      const savePath = Array.isArray(output) ? output[0] : output;
      if (typeof savePath !== 'string' || !savePath.trim()) return;

      setSyncStatus(t('dataManagement.status.exporting'));
      const installed = await loadInstalledMap(expectedProfileId ? { expectedProfileId } : undefined);
      const source = await getConfiguredCatalogSource();
      const payload = { formatVersion: 2, sourceId: source.sourceId, packages: installed };
      await tauriFs.writeTextFile(savePath, JSON.stringify(payload, null, 2));
      await showDialogMessage(t('dataManagement.messages.exportSaved'), {
        title: t('dataManagement.dialogs.exportTitle'),
        kind: 'info',
      });
    } catch (exportError) {
      setError(t('dataManagement.errors.exportFailed'));
      await logSettingsDataError('export failed', exportError);
    } finally {
      setSyncBusy(false);
      setSyncStatus('');
    }
  }, [setError, syncBusy, t]);

  const onImport = useCallback(async () => {
    if (syncBusy) return;
    setError('');
    setSyncBusy(true);
    setSyncStatus(t('dataManagement.status.prepareImport'));
    let session: ProfileOperationSession | null = null;
    try {
      session = await acquireProfileOperationSession();

      setSyncStatus(t('dataManagement.status.pickImport'));
      const selected = await tauriDialog.open({
        title: t('dataManagement.dialogs.importFileTitle'),
        multiple: false,
        directory: false,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      const selectedPath = Array.isArray(selected) ? selected[0] : selected;
      if (typeof selectedPath !== 'string' || !selectedPath.trim()) return;

      setSyncStatus(t('dataManagement.status.readingImport'));
      const raw = await tauriFs.readTextFile(selectedPath);

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw || '{}');
      } catch {
        throw new Error(t('dataManagement.errors.invalidJson'));
      }

      const imported = normalizeInstalledImportEnvelope(parsed);
      const targetMap = imported.map;
      const targetIds = Object.keys(targetMap);
      if (!targetIds.length) throw new Error(t('dataManagement.errors.emptyImport'));

      if (!catalogItems.length) throw new Error(t('dataManagement.errors.catalogMissing'));

      const { profileId, generation, catalogGeneration } = session;

      const idToItem = new Map(catalogItems.map((item) => [item.id, item] as const));
      const unknownIds = targetIds.filter((id) => !idToItem.has(id));

      setSyncStatus(t('dataManagement.status.detecting'));
      const detected = await detectInstalledVersionsMap(catalogItems, { expectedProfileId: profileId });
      const currentIds = Object.entries(detected || {})
        .filter(([, result]) => isInstalledDetectResult(result))
        .map(([id]) => id);

      const rawToInstall = targetIds.filter((id) => {
        if (!idToItem.has(id)) return false;
        const requested = targetMap[id]?.trim();
        if (!isInstalledDetectResult(detected?.[id])) return true;
        return Boolean(requested && getDetectedVersion(detected[id]) !== requested);
      });
      const { install } = await loadInstallCatalog();
      const knownIds = targetIds.filter((id) => idToItem.has(id));
      const { toInstall, toRemove } = planInstalledSync(knownIds, new Set(rawToInstall), currentIds, install.packages);
      const unavailable = toInstall.filter((id) => {
        const version = targetMap[id]?.trim();
        return version && version !== idToItem.get(id)?.latestVersion;
      });
      if (unknownIds.length || unavailable.length) {
        const reasons = unavailable.map(
          (id) => `${id}: ${t('dataManagement.errors.versionUnavailable', { version: targetMap[id] })}`,
        );
        if (unknownIds.length) reasons.push(t('dataManagement.summary.unknownIds', { ids: unknownIds.join(', ') }));
        throw new Error(reasons.join('\n'));
      }

      const currentSource = await getConfiguredCatalogSource();
      const planMessage = t('dataManagement.messages.importPlan', {
        install: toInstall.length,
        remove: toRemove.length,
        unknown: unknownIds.length,
        versionMismatches: unavailable.length,
        source: imported.sourceId || t('dataManagement.legacySource'),
        currentSource: currentSource.sourceId,
      });
      const ok = await tauriDialog.confirm(planMessage, {
        title: t('dataManagement.import'),
        kind: 'warning',
      });
      if (!ok) return;

      const skippedInstall: string[] = [];
      const skippedRemove: string[] = [];
      const failedInstall: string[] = [];
      const failedRemove: string[] = [];
      let installedCount = 0;
      let removedCount = 0;

      for (let i = 0; i < toInstall.length; i += 1) {
        assertActiveProfileMatches(profileId, generation, catalogGeneration);
        const id = toInstall[i];
        const item = idToItem.get(id);
        if (!item) {
          skippedInstall.push(id);
          continue;
        }
        if (failedInstall.length || skippedInstall.length) {
          skippedInstall.push(...toInstall.slice(i));
          break;
        }
        const label = item.name ? `${item.name} (${id})` : id;
        setSyncStatus(t('dataManagement.status.installing', { current: i + 1, total: toInstall.length, label }));
        try {
          const resolvedItem = await resolveInstallableCatalogItem(item);
          if (!resolvedItem || !hasInstaller(resolvedItem)) {
            skippedInstall.push(id);
            continue;
          }
          await runInstallerForItem(resolvedItem, dispatch, undefined, undefined, {
            expectedProfileId: profileId,
            expectedCatalogGeneration: catalogGeneration,
            catalogItems,
          });
          installedCount += 1;
        } catch (installError) {
          failedInstall.push(`${id}: ${toErrorMessage(installError, t('common:errors.unknown'))}`);
        }
      }

      for (let i = 0; i < toRemove.length; i += 1) {
        assertActiveProfileMatches(profileId, generation, catalogGeneration);
        if (failedInstall.length || skippedInstall.length || failedRemove.length || skippedRemove.length) {
          skippedRemove.push(...toRemove.slice(i));
          break;
        }
        const id = toRemove[i];
        const item = idToItem.get(id);
        if (!item) {
          skippedRemove.push(id);
          continue;
        }
        const label = item.name ? `${item.name} (${id})` : id;
        setSyncStatus(t('dataManagement.status.removing', { current: i + 1, total: toRemove.length, label }));
        try {
          const resolvedItem = await resolveInstallableCatalogItem(item);
          if (!resolvedItem || !hasUninstaller(resolvedItem)) {
            skippedRemove.push(id);
            continue;
          }
          await runUninstallerForItem(resolvedItem, dispatch, undefined, {
            expectedProfileId: profileId,
            expectedCatalogGeneration: catalogGeneration,
          });
          removedCount += 1;
        } catch (removeError) {
          failedRemove.push(`${id}: ${toErrorMessage(removeError, t('common:errors.unknown'))}`);
        }
      }

      assertActiveProfileMatches(profileId, generation, catalogGeneration);
      setSyncStatus(t('dataManagement.status.refreshing'));
      const finalDetected = await detectInstalledVersionsMap(catalogItems, {
        bypassCache: true,
        expectedProfileId: profileId,
      });
      dispatch({ type: 'SET_DETECTED_MAP', payload: finalDetected });
      const snapshot = normalizeInstalledImport(
        await saveInstalledSnapshot(finalDetected, undefined, { expectedProfileId: profileId }),
      );
      dispatch({ type: 'SET_INSTALLED_MAP', payload: snapshot });

      const summary = [
        t('dataManagement.summary.installed', { installed: installedCount, total: toInstall.length }),
        t('dataManagement.summary.removed', { removed: removedCount, total: toRemove.length }),
      ];
      if (skippedInstall.length)
        summary.push(t('dataManagement.summary.skippedInstall', { ids: skippedInstall.join(', ') }));
      if (skippedRemove.length)
        summary.push(t('dataManagement.summary.skippedRemove', { ids: skippedRemove.join(', ') }));
      if (failedInstall.length)
        summary.push(t('dataManagement.summary.failedInstall', { ids: failedInstall.join(', ') }));
      if (failedRemove.length) summary.push(t('dataManagement.summary.failedRemove', { ids: failedRemove.join(', ') }));

      const hasIssues =
        skippedInstall.length > 0 || skippedRemove.length > 0 || failedInstall.length > 0 || failedRemove.length > 0;
      await showDialogMessage(summary.join('\n'), {
        title: t('dataManagement.dialogs.importResultTitle'),
        kind: hasIssues ? 'warning' : 'info',
      });
    } catch (importError) {
      setError(toErrorMessage(importError, t('dataManagement.errors.importFailed')));
      await logSettingsDataError('import failed', importError);
    } finally {
      try {
        if (session) await session.release();
      } finally {
        setSyncBusy(false);
        setSyncStatus('');
      }
    }
  }, [catalogItems, dispatch, setError, syncBusy, t]);

  return {
    syncBusy,
    syncStatus,
    onExport,
    onImport,
  };
}
