import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  hasRegisterDraftInput,
  isRegisterDraftPending,
  listRegisterDraftRecords,
  saveRegisterDraft,
  type RegisterDraftRecord,
} from '../../model/draft';
import { resolveRegisterDraftTestState } from '../../model/registerTestRequirement';
import type { RegisterCatalogItem, RegisterPackageForm } from '../../model/types';
import type { RegisterDraftListItemView } from '../types';

function toDraftListItem(record: RegisterDraftRecord, catalogItems: RegisterCatalogItem[]): RegisterDraftListItemView {
  const hasPackageId = Boolean(record.packageId.trim());
  const testStatus = hasPackageId
    ? resolveRegisterDraftTestState({
        catalogItems,
        packageId: record.packageId,
        installerTestedHash: record.installerTestedHash,
        uninstallerTestedHash: record.uninstallerTestedHash,
        packageForm: {
          id: record.form.id,
          installer: record.form.installer,
          versions: record.form.versions,
        },
      })
    : {
        installerReady: false,
        uninstallerReady: false,
        state: 'blocked' as const,
      };
  return {
    draftId: record.draftId,
    packageId: record.packageId,
    packageName: record.packageName,
    savedAt: record.savedAt,
    pending: isRegisterDraftPending(record),
    readyForSubmit: hasPackageId && testStatus.installerReady && testStatus.uninstallerReady,
    testStatus: testStatus.state,
    lastSubmitError: String(record.lastSubmitError || ''),
  };
}

interface UseRegisterDraftPersistenceArgs {
  packageForm: RegisterPackageForm;
  packageSender: string;
  currentTags: string[];
  userEditToken: number;
  draftPackageId: string;
  isSourceLoading: boolean;
  isSubmitting: boolean;
  sourceAppliedSeq: number;
  catalogItems: RegisterCatalogItem[];
  setError: React.Dispatch<React.SetStateAction<string>>;
}

export default function useRegisterDraftPersistence({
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
}: UseRegisterDraftPersistenceArgs) {
  const { t } = useTranslation('register');
  const [draftPackages, setDraftPackages] = useState<RegisterDraftListItemView[]>(() =>
    listRegisterDraftRecords().map((record) => toDraftListItem(record, catalogItems)),
  );
  const [activeDraftId, setActiveDraftIdState] = useState('');
  const suspendAutoSaveUntilRef = useRef(Date.now() + 600);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestUserEditTokenRef = useRef(userEditToken);
  const persistedUserEditTokenRef = useRef(userEditToken);
  const activeDraftIdRef = useRef('');
  const isSourceLoadingRef = useRef(isSourceLoading);
  const isSubmittingRef = useRef(isSubmitting);
  const didHydrateDraftPackagesRef = useRef(false);
  const latestSnapshotRef = useRef({
    packageForm,
    packageSender,
    currentTags,
    draftPackageId,
  });

  // 送信直前の onBlur や画面離脱で旧値を参照しないよう描画時に同期更新する
  latestUserEditTokenRef.current = userEditToken;
  isSourceLoadingRef.current = isSourceLoading;
  isSubmittingRef.current = isSubmitting;
  latestSnapshotRef.current = {
    packageForm,
    packageSender,
    currentTags,
    draftPackageId,
  };

  const setActiveDraftId = useCallback((nextId: string) => {
    const normalized = String(nextId || '').trim();
    activeDraftIdRef.current = normalized;
    setActiveDraftIdState(normalized);
  }, []);

  const reloadDraftPackages = useCallback(() => {
    setDraftPackages(listRegisterDraftRecords().map((record) => toDraftListItem(record, catalogItems)));
  }, [catalogItems]);

  useEffect(() => {
    if (!didHydrateDraftPackagesRef.current) {
      didHydrateDraftPackagesRef.current = true;
      return;
    }
    reloadDraftPackages();
  }, [reloadDraftPackages]);

  const suspendNextAutoSave = useCallback((durationMs = 250) => {
    const until = Date.now() + Math.max(50, durationMs);
    suspendAutoSaveUntilRef.current = Math.max(suspendAutoSaveUntilRef.current, until);
  }, []);

  const hasUnsavedUserEdits = useCallback(() => latestUserEditTokenRef.current > persistedUserEditTokenRef.current, []);

  const markUserEditsAsHandled = useCallback(() => {
    persistedUserEditTokenRef.current = latestUserEditTokenRef.current;
  }, []);

  const upsertDraftRecord = useCallback(
    (record: RegisterDraftRecord) => {
      const nextItem = toDraftListItem(record, catalogItems);
      setDraftPackages((prev) => {
        const filtered = prev.filter((item) => item.draftId !== nextItem.draftId);
        return [nextItem, ...filtered];
      });
    },
    [catalogItems],
  );

  const removeDraftListItem = useCallback((draftId: string) => {
    setDraftPackages((prev) => prev.filter((item) => item.draftId !== draftId));
  }, []);

  const clearPendingAutoSave = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, []);

  // 既存パッケージの読み込み直後は未編集状態として扱い自動保存の発火を防ぐ
  useEffect(() => {
    if (sourceAppliedSeq <= 0) return;
    clearPendingAutoSave();
    markUserEditsAsHandled();
  }, [clearPendingAutoSave, markUserEditsAsHandled, sourceAppliedSeq]);

  const persistCurrentDraft = useCallback((): RegisterDraftRecord | null => {
    if (isSourceLoadingRef.current || isSubmittingRef.current) return null;
    const packageId = String(draftPackageId || '').trim() || String(packageForm.id || '').trim();
    const hasInput = hasRegisterDraftInput({
      packageForm,
      tags: currentTags,
      packageSender,
    });
    if (!packageId && !activeDraftIdRef.current && !hasInput) {
      markUserEditsAsHandled();
      return null;
    }
    const record = saveRegisterDraft({
      packageForm,
      tags: currentTags,
      packageSender,
      draftId: activeDraftIdRef.current,
      packageId,
    });
    setActiveDraftId(record.draftId);
    upsertDraftRecord(record);
    markUserEditsAsHandled();
    return record;
  }, [
    currentTags,
    draftPackageId,
    markUserEditsAsHandled,
    packageForm,
    packageSender,
    setActiveDraftId,
    upsertDraftRecord,
  ]);

  const flushAutoSaveNow = useCallback(
    (forceSave = false): RegisterDraftRecord | null => {
      clearPendingAutoSave();
      if (isSourceLoadingRef.current || isSubmittingRef.current) return null;
      if (!forceSave && !hasUnsavedUserEdits()) return null;
      return persistCurrentDraft();
    },
    [clearPendingAutoSave, hasUnsavedUserEdits, persistCurrentDraft],
  );

  useEffect(() => {
    if (isSourceLoading || isSubmitting || !hasUnsavedUserEdits()) return;
    const packageId = String(draftPackageId || '').trim() || String(packageForm.id || '').trim();
    const hasInput = hasRegisterDraftInput({
      packageForm,
      tags: currentTags,
      packageSender,
    });
    if (!packageId && !activeDraftIdRef.current && !hasInput) return;
    clearPendingAutoSave();
    const waitMs = Math.max(800, suspendAutoSaveUntilRef.current - Date.now() + 50);
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (isSourceLoadingRef.current || isSubmittingRef.current || !hasUnsavedUserEdits()) return;
      try {
        persistCurrentDraft();
      } catch (err) {
        const message = err instanceof Error ? err.message : t('errors.draftSaveFailed');
        setError(message);
      }
    }, waitMs);
    return clearPendingAutoSave;
  }, [
    clearPendingAutoSave,
    currentTags,
    draftPackageId,
    hasUnsavedUserEdits,
    isSourceLoading,
    isSubmitting,
    packageForm,
    packageSender,
    persistCurrentDraft,
    setError,
    t,
  ]);

  // ページ離脱 (アンマウント) / ウィンドウ終了時に未保存のデバウンス中編集をフラッシュする
  useEffect(() => {
    const flushSync = () => {
      if (isSourceLoadingRef.current || isSubmittingRef.current) return;
      if (latestUserEditTokenRef.current <= persistedUserEditTokenRef.current) return;
      const snap = latestSnapshotRef.current;
      const packageId = String(snap.draftPackageId || '').trim() || String(snap.packageForm.id || '').trim();
      const hasInput = hasRegisterDraftInput({
        packageForm: snap.packageForm,
        tags: snap.currentTags,
        packageSender: snap.packageSender,
      });
      if (!packageId && !activeDraftIdRef.current && !hasInput) return;
      try {
        const record = saveRegisterDraft({
          packageForm: snap.packageForm,
          tags: snap.currentTags,
          packageSender: snap.packageSender,
          draftId: activeDraftIdRef.current,
          packageId,
        });
        activeDraftIdRef.current = record.draftId;
        persistedUserEditTokenRef.current = latestUserEditTokenRef.current;
      } catch {}
    };
    window.addEventListener('beforeunload', flushSync);
    return () => {
      window.removeEventListener('beforeunload', flushSync);
      flushSync();
    };
  }, []);

  const flushBeforeNavigation = useCallback((): boolean => {
    clearPendingAutoSave();
    if (isSourceLoadingRef.current || !hasUnsavedUserEdits()) {
      markUserEditsAsHandled();
      return true;
    }
    try {
      persistCurrentDraft();
      markUserEditsAsHandled();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : t('errors.draftSaveFailed');
      setError(message);
      return false;
    }
  }, [clearPendingAutoSave, hasUnsavedUserEdits, markUserEditsAsHandled, persistCurrentDraft, setError, t]);

  const pendingDraftPackages = useMemo(() => draftPackages.filter((item) => item.pending), [draftPackages]);
  const pendingSubmitCount = useMemo(
    () => pendingDraftPackages.filter((item) => item.readyForSubmit).length,
    [pendingDraftPackages],
  );
  const blockedSubmitCount = useMemo(
    () => pendingDraftPackages.length - pendingSubmitCount,
    [pendingDraftPackages, pendingSubmitCount],
  );

  return {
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
  };
}
