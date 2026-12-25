/** 一時保存からのまとめ送信/単体送信フローを管理する hook */
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  deleteRegisterDraft,
  getRegisterDraft,
  getRegisterDraftById,
  isRegisterDraftPending,
  listRegisterDraftRecords,
  restoreRegisterDraft,
  updateRegisterDraftSubmitState,
  type RegisterDraftRecord,
} from '../../model/draft';
import { validatePackageForm } from '../../model/form';
import { cleanupImagePreviews } from '../../model/helpers';
import { resolveRegisterDraftTestState } from '../../model/registerTestRequirement';
import type { RegisterCatalogItem } from '../../model/types';
import type { RegisterSuccessDialogState } from '../types';
import type { SubmitSinglePackageInput, SubmitSinglePackageResult } from './useRegisterSubmitHandler';

interface UseRegisterBatchSubmitArgs {
  catalogItems: RegisterCatalogItem[];
  legacyRawEntries: Record<string, unknown>[];
  setLegacyRawEntries: React.Dispatch<React.SetStateAction<Record<string, unknown>[]>>;
  setCatalogItems: React.Dispatch<React.SetStateAction<RegisterCatalogItem[]>>;
  submitPackage: (input: SubmitSinglePackageInput) => Promise<SubmitSinglePackageResult>;
  flushAutoSaveNow: (forceSave?: boolean) => RegisterDraftRecord | null;
  reloadDraftPackages: () => void;
  onDraftsSubmitted?: (
    submittedDrafts: Array<{ draftId: string; packageId: string }>,
    options?: { hasFailure?: boolean },
  ) => void;
  setError: React.Dispatch<React.SetStateAction<string>>;
  setSubmitting: React.Dispatch<React.SetStateAction<boolean>>;
  setSuccessDialog: React.Dispatch<React.SetStateAction<RegisterSuccessDialogState>>;
}

export default function useRegisterBatchSubmit({
  catalogItems,
  legacyRawEntries,
  setLegacyRawEntries,
  setCatalogItems,
  submitPackage,
  flushAutoSaveNow,
  reloadDraftPackages,
  onDraftsSubmitted,
  setError,
  setSubmitting,
  setSuccessDialog,
}: UseRegisterBatchSubmitArgs) {
  const { t } = useTranslation(['register', 'common']);
  const [submitProgressText, setSubmitProgressText] = useState('');
  const submittingRef = useRef(false);

  const submitDraftList = useCallback(
    async (targetDrafts: RegisterDraftRecord[]) => {
      if (submittingRef.current || targetDrafts.length === 0) return;

      const blockedDrafts = targetDrafts.filter((draft) => {
        if (!draft.packageId.trim()) return true;
        const status = resolveRegisterDraftTestState({
          catalogItems,
          packageId: draft.packageId,
          installerTestedHash: draft.installerTestedHash,
          uninstallerTestedHash: draft.uninstallerTestedHash,
          packageForm: {
            id: draft.form.id,
            installer: draft.form.installer,
            versions: draft.form.versions,
          },
        });
        return !status.installerReady || !status.uninstallerReady;
      });
      if (blockedDrafts.length > 0) {
        const blockedLabels = blockedDrafts.map((draft) => {
          if (!draft.packageId.trim()) {
            return `${draft.packageName || '名称未設定'}(ID未入力)`;
          }
          const status = resolveRegisterDraftTestState({
            catalogItems,
            packageId: draft.packageId,
            installerTestedHash: draft.installerTestedHash,
            uninstallerTestedHash: draft.uninstallerTestedHash,
            packageForm: {
              id: draft.form.id,
              installer: draft.form.installer,
              versions: draft.form.versions,
            },
          });
          const missing: string[] = [];
          if (!status.installerReady) missing.push('install');
          if (!status.uninstallerReady) missing.push('uninstall');
          return `${draft.packageId}(${missing.join('/')})`;
        });
        const preview = blockedLabels.slice(0, 4).join(', ');
        const suffix = blockedLabels.length > 4 ? t('errors.batchSuffix', { count: blockedLabels.length - 4 }) : '';
        setError(t('errors.batchBlocked', { preview: `${preview}${suffix}` }));
        return;
      }

      // 全対象ドラフトを事前バリデーションして途中失敗による半分送信を防ぐ
      const restoredItems: Array<{
        draft: RegisterDraftRecord;
        restored: Awaited<ReturnType<typeof restoreRegisterDraft>>;
      }> = [];
      submittingRef.current = true;
      setSubmitting(true);
      try {
        for (const draft of targetDrafts) {
          const restored = await restoreRegisterDraft(draft);
          restoredItems.push({ draft, restored });
          const validationError = validatePackageForm(restored.packageForm);
          if (validationError) {
            setError(`${draft.packageId}: ${validationError}`);
            return;
          }
        }

        let workingCatalog = catalogItems;
        let workingLegacy = legacyRawEntries;
        let successCount = 0;
        let failureCount = 0;
        let lastSuccessUrl = '';
        let lastSuccessName = '';
        let firstError = '';
        const submittedDrafts: Array<{ draftId: string; packageId: string }> = [];

        for (let i = 0; i < restoredItems.length; i += 1) {
          const { draft, restored } = restoredItems[i];
          setSubmitProgressText(`${i + 1} / ${restoredItems.length}`);
          try {
            const submitResult = await submitPackage({
              packageForm: restored.packageForm,
              catalogItems: workingCatalog,
              legacyRawEntries: workingLegacy,
              tags: restored.tags,
              packageSender: restored.packageSender,
              syncCatalogState: false,
              openSuccessDialog: false,
            });
            workingCatalog = submitResult.nextCatalog;
            workingLegacy = submitResult.nextLegacyRawEntries;
            lastSuccessUrl = submitResult.url || lastSuccessUrl;
            lastSuccessName = submitResult.packageName || lastSuccessName;
            successCount += 1;
            submittedDrafts.push({
              draftId: draft.draftId,
              packageId: restored.packageForm.id.trim() || draft.packageId.trim(),
            });
            deleteRegisterDraft(draft.draftId);
          } catch (err) {
            const message = err instanceof Error ? err.message : t('common:errors.submitFailed');
            failureCount += 1;
            updateRegisterDraftSubmitState({
              draftId: draft.draftId,
              errorMessage: message,
            });
            if (!firstError) {
              firstError = `${draft.packageId}: ${message}`;
            }
          }
        }

        if (successCount > 0) {
          setCatalogItems(workingCatalog);
          setLegacyRawEntries(workingLegacy);
          onDraftsSubmitted?.(submittedDrafts, { hasFailure: failureCount > 0 });
          setSuccessDialog({
            open: true,
            message:
              failureCount > 0
                ? t('errors.batchCompletedWithFailure', { success: successCount, failure: failureCount })
                : t('errors.batchCompleted', { success: successCount }),
            url: lastSuccessUrl,
            packageName: successCount === 1 ? lastSuccessName : t('errors.batchCountLabel', { count: successCount }),
            packageAction: successCount === 1 ? t('common:submit.completeTitle') : t('page.successActionBatch'),
          });
        }
        if (failureCount > 0) {
          setError(firstError || t('errors.batchFailed', { count: failureCount }));
        } else {
          setError('');
        }
      } finally {
        for (const item of restoredItems) {
          cleanupImagePreviews(item.restored.packageForm.images);
        }
        submittingRef.current = false;
        setSubmitting(false);
        setSubmitProgressText('');
        reloadDraftPackages();
      }
    },
    [
      catalogItems,
      legacyRawEntries,
      onDraftsSubmitted,
      reloadDraftPackages,
      setCatalogItems,
      setError,
      setLegacyRawEntries,
      setSubmitting,
      setSuccessDialog,
      submitPackage,
      t,
    ],
  );

  const handleSubmitAllDrafts = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (submittingRef.current) return;
      try {
        setError('');
        flushAutoSaveNow();
        const pendingDrafts = listRegisterDraftRecords().filter(isRegisterDraftPending);
        await submitDraftList(pendingDrafts);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('errors.submitProcessFailed'));
      }
    },
    [flushAutoSaveNow, setError, submitDraftList, t],
  );

  const handleSubmitCurrentDraft = useCallback(
    async (currentPackageId: string, currentDraftId = '') => {
      if (submittingRef.current) return;
      try {
        setError('');
        const flushed = flushAutoSaveNow(true);
        const draftId = currentDraftId.trim();
        const id = currentPackageId.trim();
        const draft = flushed || (draftId ? getRegisterDraftById(draftId) : null) || (id ? getRegisterDraft(id) : null);
        if (!draft || !draft.packageId.trim()) {
          setError(t('errors.draftIdRequired'));
          return;
        }
        await submitDraftList([draft]);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('errors.submitProcessFailed'));
      }
    },
    [flushAutoSaveNow, setError, submitDraftList, t],
  );

  return {
    submitProgressText,
    handleSubmitAllDrafts,
    handleSubmitCurrentDraft,
  };
}
