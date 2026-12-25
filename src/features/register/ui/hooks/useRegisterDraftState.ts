/**
 * 一時保存・自動保存・復元フローを管理する hook
 */
import { useCallback, useMemo, useRef } from 'react';
import {
  deleteRegisterDraft,
  getRegisterDraft,
  getRegisterDraftById,
  isRegisterDraftPending,
  listRegisterDraftRecords,
  updateRegisterDraftTestState,
  type RegisterDraftTestKind,
} from '../../model/draft';
import { samePackageId } from '../../model/helpers';
import { computeRegisterRelevantHash } from '../../model/registerTestRequirement';
import type { RegisterCatalogItem, RegisterPackageForm } from '../../model/types';
import type { RegisterMarkdownTab } from '../types';
import useRegisterDraftPersistence from './useRegisterDraftPersistence';
import useRegisterDraftRestore from './useRegisterDraftRestore';

interface UseRegisterDraftStateArgs {
  packageForm: RegisterPackageForm;
  packageSender: string;
  currentTags: string[];
  userEditToken: number;
  selectedPackageId: string;
  loadedPackageId: string;
  isSourceLoading: boolean;
  isSubmitting: boolean;
  sourceAppliedSeq: number;
  catalogItems: RegisterCatalogItem[];
  setSelectedPackageId: React.Dispatch<React.SetStateAction<string>>;
  getCatalogPackageById: (packageId: string) => RegisterCatalogItem | null;
  onSelectCatalogPackage: (item: RegisterCatalogItem | null) => void;
  onStartCatalogNewPackage: () => void;
  onBeforeApplyDraft?: (packageId: string) => void;
  applyTagList: (list: string[]) => void;
  setPackageForm: React.Dispatch<React.SetStateAction<RegisterPackageForm>>;
  setPackageSender: React.Dispatch<React.SetStateAction<string>>;
  setDescriptionTab: React.Dispatch<React.SetStateAction<RegisterMarkdownTab>>;
  setExpandedVersionKeys: React.Dispatch<React.SetStateAction<Set<string>>>;
  setError: React.Dispatch<React.SetStateAction<string>>;
}

export default function useRegisterDraftState({
  packageForm,
  packageSender,
  currentTags,
  userEditToken,
  selectedPackageId,
  loadedPackageId,
  isSourceLoading,
  isSubmitting,
  sourceAppliedSeq,
  catalogItems,
  setSelectedPackageId,
  getCatalogPackageById,
  onSelectCatalogPackage,
  onStartCatalogNewPackage,
  onBeforeApplyDraft,
  applyTagList,
  setPackageForm,
  setPackageSender,
  setDescriptionTab,
  setExpandedVersionKeys,
  setError,
}: UseRegisterDraftStateArgs) {
  const isSubmittingRef = useRef(isSubmitting);
  isSubmittingRef.current = isSubmitting;
  // フォーム ID が入力済みなら常にフォーム ID を正とし未入力時は読み込み済みの既存パッケージ ID のみ参照する
  // 非同期読み込み中の selectedPackageId へ旧フォームが誤紐付けされるバグを防ぐ
  const draftPackageId = useMemo(() => {
    const formId = String(packageForm.id || '').trim();
    if (formId) return formId;
    const normalizedLoadedId = String(loadedPackageId || '').trim();
    if (normalizedLoadedId && getCatalogPackageById(normalizedLoadedId)) {
      return normalizedLoadedId;
    }
    return '';
  }, [getCatalogPackageById, loadedPackageId, packageForm.id]);

  const {
    activeDraftId,
    activeDraftIdRef,
    setActiveDraftId,
    pendingDraftPackages,
    pendingSubmitCount,
    blockedSubmitCount,
    reloadDraftPackages,
    removeDraftListItem,
    upsertDraftRecord,
    markUserEditsAsHandled,
    suspendNextAutoSave,
    clearPendingAutoSave,
    flushAutoSaveNow,
    flushBeforeNavigation,
  } = useRegisterDraftPersistence({
    packageForm,
    packageSender,
    currentTags,
    userEditToken,
    draftPackageId,
    isSourceLoading,
    isSubmitting,
    sourceAppliedSeq,
    catalogItems,
    setError,
  });

  const {
    cancelPendingDraftRestore,
    handleOpenDraftPackage: restoreDraftPackage,
    restoreDraftForPackage,
  } = useRegisterDraftRestore({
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
  });

  const handleSelectPackage = useCallback(
    (item: RegisterCatalogItem | null) => {
      if (isSubmittingRef.current) return;
      if (!flushBeforeNavigation()) return;
      cancelPendingDraftRestore();
      clearPendingAutoSave();
      markUserEditsAsHandled();
      suspendNextAutoSave();
      if (!item) {
        setActiveDraftId('');
        onSelectCatalogPackage(null);
        return;
      }
      const existingDraft = getRegisterDraft(item.id);
      if (existingDraft && isRegisterDraftPending(existingDraft)) {
        setActiveDraftId(existingDraft.draftId);
        void restoreDraftPackage(existingDraft.draftId);
        return;
      }
      setActiveDraftId(String(existingDraft?.draftId || '').trim());
      onSelectCatalogPackage(item);
    },
    [
      cancelPendingDraftRestore,
      clearPendingAutoSave,
      flushBeforeNavigation,
      markUserEditsAsHandled,
      onSelectCatalogPackage,
      restoreDraftPackage,
      setActiveDraftId,
      suspendNextAutoSave,
    ],
  );

  const handleStartNewPackage = useCallback(() => {
    if (isSubmittingRef.current) return;
    if (!flushBeforeNavigation()) return;
    cancelPendingDraftRestore();
    clearPendingAutoSave();
    markUserEditsAsHandled();
    suspendNextAutoSave();
    setActiveDraftId('');
    onStartCatalogNewPackage();
  }, [
    cancelPendingDraftRestore,
    clearPendingAutoSave,
    flushBeforeNavigation,
    markUserEditsAsHandled,
    onStartCatalogNewPackage,
    setActiveDraftId,
    suspendNextAutoSave,
  ]);

  const handleDeleteDraftPackage = useCallback(
    (draftId: string) => {
      if (isSubmittingRef.current) return;
      const targetDraftId = draftId.trim();
      if (!targetDraftId) return;
      const targetDraft = getRegisterDraftById(targetDraftId);
      const targetPackageId = String(targetDraft?.packageId || '').trim();
      deleteRegisterDraft(targetDraftId);
      removeDraftListItem(targetDraftId);

      const selectedId = selectedPackageId.trim();
      const isActiveDraft = activeDraftIdRef.current === targetDraftId;
      const isSelectedPackageDraft = Boolean(targetPackageId && samePackageId(selectedId, targetPackageId));
      if (!isActiveDraft && !isSelectedPackageDraft) return;

      cancelPendingDraftRestore();
      clearPendingAutoSave();
      setActiveDraftId('');
      markUserEditsAsHandled();
      suspendNextAutoSave();

      const catalogItem = targetPackageId ? getCatalogPackageById(targetPackageId) : null;
      if (catalogItem) {
        onSelectCatalogPackage(catalogItem);
      } else {
        onStartCatalogNewPackage();
      }
      setError('');
    },
    [
      activeDraftIdRef,
      cancelPendingDraftRestore,
      clearPendingAutoSave,
      getCatalogPackageById,
      markUserEditsAsHandled,
      onSelectCatalogPackage,
      onStartCatalogNewPackage,
      removeDraftListItem,
      selectedPackageId,
      setActiveDraftId,
      setError,
      suspendNextAutoSave,
    ],
  );

  const handleOpenDraftPackage = useCallback(
    async (draftId: string) => {
      if (isSubmittingRef.current) return;
      const normalizedDraftId = draftId.trim();
      if (!normalizedDraftId) return;
      if (normalizedDraftId === activeDraftIdRef.current) return;
      if (!flushBeforeNavigation()) return;
      clearPendingAutoSave();
      markUserEditsAsHandled();
      await restoreDraftPackage(normalizedDraftId);
    },
    [activeDraftIdRef, clearPendingAutoSave, flushBeforeNavigation, markUserEditsAsHandled, restoreDraftPackage],
  );

  const reapplyDraftForPackage = useCallback(
    async (packageId: string) => {
      clearPendingAutoSave();
      markUserEditsAsHandled();
      suspendNextAutoSave();
      await restoreDraftForPackage(packageId);
    },
    [clearPendingAutoSave, markUserEditsAsHandled, restoreDraftForPackage, suspendNextAutoSave],
  );

  const reapplyDraftById = useCallback(
    async (draftId: string) => {
      const normalized = draftId.trim();
      if (!normalized) return;
      clearPendingAutoSave();
      markUserEditsAsHandled();
      suspendNextAutoSave();
      await restoreDraftPackage(normalized);
    },
    [clearPendingAutoSave, markUserEditsAsHandled, restoreDraftPackage, suspendNextAutoSave],
  );

  const handleDraftsSubmitted = useCallback(
    (submittedDrafts: Array<{ draftId: string; packageId: string }>, options?: { hasFailure?: boolean }) => {
      if (!submittedDrafts.length) return;
      const activeId = activeDraftIdRef.current.trim();
      const currentPkgId = draftPackageId.trim();
      const matched = submittedDrafts.find(
        (entry) =>
          (activeId && entry.draftId === activeId) || (currentPkgId && samePackageId(entry.packageId, currentPkgId)),
      );
      if (!matched) return;
      cancelPendingDraftRestore();
      clearPendingAutoSave();
      setActiveDraftId('');
      markUserEditsAsHandled();
      suspendNextAutoSave();
      const nextPending = listRegisterDraftRecords().filter(isRegisterDraftPending)[0];
      if (nextPending) {
        void restoreDraftPackage(nextPending.draftId, { preserveError: Boolean(options?.hasFailure) });
        return;
      }
      setPackageSender('');
      onStartCatalogNewPackage();
    },
    [
      activeDraftIdRef,
      cancelPendingDraftRestore,
      clearPendingAutoSave,
      draftPackageId,
      markUserEditsAsHandled,
      onStartCatalogNewPackage,
      restoreDraftPackage,
      setActiveDraftId,
      setPackageSender,
      suspendNextAutoSave,
    ],
  );

  const markCurrentDraftTestPassed = useCallback(
    (kind: RegisterDraftTestKind, explicitTestedHash?: string) => {
      const packageId = String(draftPackageId || '').trim();
      let draftId = String(activeDraftIdRef.current || '').trim();
      if (!draftId) {
        const latest = (packageId ? getRegisterDraft(packageId) : null) ?? flushAutoSaveNow(true);
        if (!latest) return;
        draftId = latest.draftId;
        setActiveDraftId(draftId);
      }
      // テスト開始時に確定したハッシュを記録しテスト中の編集に合格が付かないようにする
      const testedHash = explicitTestedHash || computeRegisterRelevantHash(packageForm);
      const updated = updateRegisterDraftTestState({
        draftId,
        kind,
        testedHash,
      });
      if (!updated) return;
      upsertDraftRecord(updated);
    },
    [activeDraftIdRef, draftPackageId, flushAutoSaveNow, packageForm, setActiveDraftId, upsertDraftRecord],
  );

  return {
    activeDraftId,
    draftPackageId,
    pendingDraftPackages,
    pendingSubmitCount,
    blockedSubmitCount,
    reloadDraftPackages,
    flushAutoSaveNow,
    markCurrentDraftTestPassed,
    handleSelectPackage,
    handleStartNewPackage,
    handleOpenDraftPackage,
    handleDeleteDraftPackage,
    reapplyDraftForPackage,
    reapplyDraftById,
    handleDraftsSubmitted,
  };
}
