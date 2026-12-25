import { i18n } from '@/i18n';
import { getActiveProfileIdSync, useAviutl2ProfilesStore } from './aviutl2Profiles';
import { getCatalogSourceGeneration } from './catalogSource';
import { confirmUpdateSources } from './confirmUpdateSources';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveInstallableCatalogItem } from './catalogInstallItem';
import { useCatalog, type CatalogDispatch } from './catalogStore';
import { bestEffortLogError } from './logging';
import { loadPackageNoticeContent } from './packageNotice';
import { rollbackPackageToVersion, runPackageInstallAction, runPackageRemoveAction } from './installer';
import type { InstallProgressPayload, InstallerRunnableItem } from './installer/types';
import useExclusiveBusyAction from './useExclusiveBusyAction';

export type PackageInstallBusyAction = 'idle' | 'download' | 'update' | 'remove' | 'rollback';

export interface UsePackageInstallerActionsParams {
  item: InstallerRunnableItem | undefined;
  dispatch: CatalogDispatch | null | undefined;
  missingInstallerMessage?: string;
}

export interface UsePackageInstallerActionsResult {
  error: string;
  setError: (value: string) => void;
  busyAction: PackageInstallBusyAction;
  isBusy: boolean;
  progress: InstallProgressPayload;
  noticeModal: {
    open: boolean;
    title: string;
    html: string;
  };
  closeNoticeModal: () => void;
  confirmNoticeModal: () => Promise<void>;
  onDownload: () => Promise<void>;
  onUpdate: () => Promise<void>;
  onRemove: () => Promise<void>;
  onRollback: (targetVersion: string) => Promise<void>;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error || i18n.t('common:errors.unknown'));
}

export function createInitialInstallProgress(label: string): InstallProgressPayload {
  return {
    ratio: 0,
    percent: 0,
    step: null,
    stepIndex: null,
    totalSteps: 0,
    label,
    phase: 'init',
  };
}

export default function usePackageInstallerActions({
  item,
  dispatch,
  missingInstallerMessage,
}: UsePackageInstallerActionsParams): UsePackageInstallerActionsResult {
  const { t } = useTranslation(['common', 'package']);
  const { items: catalogItems, catalogSource } = useCatalog();
  const { activeProfileId } = useAviutl2ProfilesStore();
  const resolvedMissingInstallerMessage = missingInstallerMessage || t('package:actions.missingInstaller');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<InstallProgressPayload>(() =>
    createInitialInstallProgress(t('common:status.preparing')),
  );
  const [noticeModal, setNoticeModal] = useState(() => ({
    open: false,
    title: '',
    html: '',
  }));
  const [pendingDownload, setPendingDownload] = useState<null | (() => Promise<void>)>(null);
  const noticeLoadingRef = useRef(false);
  const { busyAction, beginAction, finishAction, isBusy } = useExclusiveBusyAction<PackageInstallBusyAction, 'idle'>(
    'idle',
  );

  const resetProgress = useCallback(() => {
    setProgress(createInitialInstallProgress(t('common:status.preparing')));
  }, [t]);

  const runInstall = useCallback(
    async (
      action: Extract<PackageInstallBusyAction, 'download' | 'update'>,
      actionLabel: string,
      capturedContext?: { expectedProfileId?: string; expectedCatalogGeneration?: number },
    ) => {
      if (!item) return;
      if (!beginAction(action)) return;

      const expectedProfileId =
        capturedContext?.expectedProfileId ?? (activeProfileId || getActiveProfileIdSync()).trim();
      const expectedCatalogGeneration = capturedContext?.expectedCatalogGeneration ?? getCatalogSourceGeneration();

      try {
        resetProgress();
        if (action === 'update' && !(await confirmUpdateSources([item.id], expectedProfileId, catalogSource?.sourceId)))
          return;
        const resolvedItem = await resolveInstallableCatalogItem(item);
        if (!resolvedItem) {
          throw new Error(resolvedMissingInstallerMessage);
        }
        await runPackageInstallAction(
          resolvedItem,
          dispatch,
          (nextProgress) => {
            setProgress(nextProgress ?? createInitialInstallProgress(t('common:status.preparing')));
          },
          resolvedMissingInstallerMessage,
          {
            expectedProfileId: expectedProfileId || undefined,
            expectedCatalogGeneration,
            catalogItems,
            onConfirmDependencies: async (depIds) => {
              const labels = depIds.map((depId) => {
                const matched = catalogItems.find((candidate) => candidate.id === depId);
                return matched?.name ? `${matched.name} (${depId})` : depId;
              });
              return await tauriDialog.confirm(
                t('package:dependencies.confirmMessage', {
                  packages: labels.join('\n'),
                }),
                {
                  title: t('package:dependencies.confirmTitle'),
                  kind: 'info',
                },
              );
            },
          },
        );
      } catch (installError) {
        setError(t('package:errors.actionFailed', { action: actionLabel, detail: toErrorMessage(installError) }));
      } finally {
        finishAction();
        resetProgress();
      }
    },
    [
      activeProfileId,
      beginAction,
      catalogItems,
      catalogSource,
      dispatch,
      finishAction,
      item,
      resolvedMissingInstallerMessage,
      resetProgress,
      t,
    ],
  );

  const closeNoticeModal = useCallback(() => {
    setNoticeModal({ open: false, title: '', html: '' });
    setPendingDownload(null);
  }, []);

  const confirmNoticeModal = useCallback(async () => {
    const nextDownload = pendingDownload;
    closeNoticeModal();
    if (nextDownload) {
      await nextDownload();
    }
  }, [closeNoticeModal, pendingDownload]);

  const onDownload = useCallback(async () => {
    if (!item || isBusy || noticeLoadingRef.current || noticeModal.open) return;
    noticeLoadingRef.current = true;
    const expectedProfileId = (activeProfileId || getActiveProfileIdSync()).trim();
    const expectedCatalogGeneration = getCatalogSourceGeneration();
    const capturedContext = {
      expectedProfileId: expectedProfileId || undefined,
      expectedCatalogGeneration,
    };
    let shouldRunInstall = true;
    try {
      const notice = await loadPackageNoticeContent(item.id);
      if (notice?.html) {
        shouldRunInstall = false;
        setPendingDownload(() => async () => {
          await runInstall('download', t('package:actions.install'), capturedContext);
        });
        const itemName =
          'name' in item && typeof item.name === 'string' && item.name.trim() ? item.name.trim() : item.id;
        setNoticeModal({
          open: true,
          title: itemName,
          html: notice.html,
        });
      }
    } catch (noticeError) {
      // notice は任意情報なので読み込みに失敗してもインストールは続行する
      await bestEffortLogError(`[install] notice load failed: ${toErrorMessage(noticeError)}`);
    } finally {
      noticeLoadingRef.current = false;
    }
    if (shouldRunInstall) {
      await runInstall('download', t('package:actions.install'), capturedContext);
    }
  }, [activeProfileId, isBusy, item, noticeModal.open, runInstall, t]);

  const onUpdate = useCallback(async () => {
    await runInstall('update', t('package:actions.update'));
  }, [runInstall, t]);

  const onRemove = useCallback(async () => {
    if (!item) return;
    if (!beginAction('remove')) return;

    const expectedProfileId = (activeProfileId || getActiveProfileIdSync()).trim();
    const expectedCatalogGeneration = getCatalogSourceGeneration();

    try {
      // カタログ解決エラーを握りつぶして実体ファイル残存のまま登録だけ消さない
      const resolvedItem = await resolveInstallableCatalogItem(item);
      if (!resolvedItem) {
        throw new Error(t('package:actions.missingUninstaller'));
      }
      await runPackageRemoveAction(resolvedItem, dispatch, {
        expectedProfileId: expectedProfileId || undefined,
        expectedCatalogGeneration,
      });
    } catch (removeError) {
      setError(
        t('package:errors.actionFailed', { action: t('package:actions.remove'), detail: toErrorMessage(removeError) }),
      );
    } finally {
      finishAction();
      resetProgress();
    }
  }, [activeProfileId, beginAction, dispatch, finishAction, item, resetProgress, t]);

  const onRollback = useCallback(
    async (targetVersion: string) => {
      if (!item) return;
      if (!beginAction('rollback')) return;

      const expectedProfileId = (activeProfileId || getActiveProfileIdSync()).trim();
      const expectedCatalogGeneration = getCatalogSourceGeneration();

      try {
        resetProgress();
        let resolvedItem: Awaited<ReturnType<typeof resolveInstallableCatalogItem>> = null;
        try {
          resolvedItem = await resolveInstallableCatalogItem(item);
        } catch {
          resolvedItem = null;
        }
        const rollbackItem: InstallerRunnableItem = resolvedItem
          ? {
              ...resolvedItem,
              name: resolvedItem.name || item.name,
              installedVersion: resolvedItem.installedVersion || item.installedVersion,
              versions: resolvedItem.versions ?? item.versions,
            }
          : item;
        await rollbackPackageToVersion(
          rollbackItem,
          targetVersion,
          dispatch,
          (nextProgress) => {
            if (!nextProgress) {
              setProgress(createInitialInstallProgress(t('common:status.preparing')));
              return;
            }
            const ratio = Number.isFinite(nextProgress.ratio) ? Math.max(0, Math.min(1, nextProgress.ratio)) : 0;
            setProgress({
              ratio,
              percent: Math.round(ratio * 100),
              step: null,
              stepIndex: null,
              totalSteps: 0,
              label: nextProgress.message || t('common:status.preparing'),
              phase: nextProgress.phase,
            });
          },
          {
            expectedProfileId: expectedProfileId || undefined,
            expectedCatalogGeneration,
          },
        );
      } catch (rollbackError) {
        setError(
          t('package:errors.actionFailed', {
            action: t('package:actions.rollback'),
            detail: toErrorMessage(rollbackError),
          }),
        );
      } finally {
        finishAction();
        resetProgress();
      }
    },
    [activeProfileId, beginAction, dispatch, finishAction, item, resetProgress, resolvedMissingInstallerMessage, t],
  );

  return {
    error,
    setError,
    busyAction,
    isBusy,
    progress,
    noticeModal,
    closeNoticeModal,
    confirmNoticeModal,
    onDownload,
    onUpdate,
    onRemove,
    onRollback,
  };
}
