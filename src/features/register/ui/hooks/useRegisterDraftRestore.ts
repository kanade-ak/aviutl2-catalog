import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  getRegisterDraft,
  getRegisterDraftById,
  isRegisterDraftPending,
  restoreRegisterDraft,
} from '../../model/draft';
import { cleanupImagePreviews } from '../../model/helpers';
import type { RegisterDraftRecord } from '../../model/draft';
import type { RegisterPackageForm } from '../../model/types';
import type { RegisterMarkdownTab } from '../types';

interface UseRegisterDraftRestoreArgs {
  selectedPackageId: string;
  setSelectedPackageId: React.Dispatch<React.SetStateAction<string>>;
  setPackageForm: React.Dispatch<React.SetStateAction<RegisterPackageForm>>;
  setPackageSender: React.Dispatch<React.SetStateAction<string>>;
  setDescriptionTab: React.Dispatch<React.SetStateAction<RegisterMarkdownTab>>;
  setExpandedVersionKeys: React.Dispatch<React.SetStateAction<Set<string>>>;
  setError: React.Dispatch<React.SetStateAction<string>>;
  applyTagList: (list: string[]) => void;
  suspendNextAutoSave: (durationMs?: number) => void;
  markUserEditsAsHandled: () => void;
  setActiveDraftId: (draftId: string) => void;
  reloadDraftPackages: () => void;
  onBeforeApplyDraft?: (packageId: string) => void;
}

export default function useRegisterDraftRestore({
  selectedPackageId,
  setSelectedPackageId,
  setPackageForm,
  setPackageSender,
  setDescriptionTab,
  setExpandedVersionKeys,
  setError,
  applyTagList,
  suspendNextAutoSave,
  markUserEditsAsHandled,
  setActiveDraftId,
  reloadDraftPackages,
  onBeforeApplyDraft,
}: UseRegisterDraftRestoreArgs) {
  const { t } = useTranslation('register');
  const draftRestoreTokenRef = useRef(0);
  const skipNextSelectedRestoreIdRef = useRef('');

  const cancelPendingDraftRestore = useCallback(() => {
    draftRestoreTokenRef.current += 1;
  }, []);

  const applyDraftRecord = useCallback(
    async (draft: RegisterDraftRecord, options?: { preserveError?: boolean }) => {
      suspendNextAutoSave();
      onBeforeApplyDraft?.(draft.packageId);
      const token = draftRestoreTokenRef.current + 1;
      draftRestoreTokenRef.current = token;
      const restored = await restoreRegisterDraft(draft);
      if (draftRestoreTokenRef.current !== token) {
        cleanupImagePreviews(restored.packageForm.images);
        return;
      }
      setActiveDraftId(draft.draftId);
      markUserEditsAsHandled();
      setPackageForm((prev) => {
        cleanupImagePreviews(prev.images);
        return restored.packageForm;
      });
      applyTagList(restored.tags);
      setPackageSender(restored.packageSender);
      setDescriptionTab('edit');
      setExpandedVersionKeys(new Set());
      if (!options?.preserveError) {
        if (restored.warnings.length > 0) {
          setError(restored.warnings[0]);
        } else {
          setError('');
        }
      }
    },
    [
      applyTagList,
      markUserEditsAsHandled,
      onBeforeApplyDraft,
      setActiveDraftId,
      setDescriptionTab,
      setError,
      setExpandedVersionKeys,
      setPackageForm,
      setPackageSender,
      suspendNextAutoSave,
    ],
  );

  useEffect(() => {
    const normalizedSelectedId = String(selectedPackageId || '').trim();
    if (!normalizedSelectedId) return;
    if (skipNextSelectedRestoreIdRef.current && skipNextSelectedRestoreIdRef.current === normalizedSelectedId) {
      skipNextSelectedRestoreIdRef.current = '';
      return;
    }
    const draft = getRegisterDraft(normalizedSelectedId);
    if (!draft) {
      setActiveDraftId('');
      return;
    }
    setActiveDraftId(draft.draftId);
    if (!isRegisterDraftPending(draft)) return;
    void applyDraftRecord(draft);
  }, [applyDraftRecord, selectedPackageId, setActiveDraftId]);

  const handleOpenDraftPackage = useCallback(
    async (draftId: string, options?: { preserveError?: boolean }) => {
      const draft = getRegisterDraftById(draftId);
      if (!draft) {
        reloadDraftPackages();
        if (!options?.preserveError) {
          setError(t('errors.draftNotFound'));
        }
        return;
      }
      skipNextSelectedRestoreIdRef.current = draft.packageId;
      setSelectedPackageId(draft.packageId);
      await applyDraftRecord(draft, options);
    },
    [applyDraftRecord, reloadDraftPackages, setError, setSelectedPackageId, t],
  );

  const restoreDraftForPackage = useCallback(
    async (packageId: string) => {
      const normalizedPackageId = String(packageId || '').trim();
      if (!normalizedPackageId) return false;
      const draft = getRegisterDraft(normalizedPackageId);
      if (!draft) {
        reloadDraftPackages();
        return false;
      }
      skipNextSelectedRestoreIdRef.current = normalizedPackageId;
      setSelectedPackageId(normalizedPackageId);
      await applyDraftRecord(draft);
      return true;
    },
    [applyDraftRecord, reloadDraftPackages, setSelectedPackageId],
  );

  return {
    cancelPendingDraftRestore,
    handleOpenDraftPackage,
    restoreDraftForPackage,
  };
}
