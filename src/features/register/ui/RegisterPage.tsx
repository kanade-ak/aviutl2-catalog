/**
 * パッケージ登録画面のメインコンポーネント
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { buildPackageDetailHref, buildPackageDraftPreviewHref } from '@/features/package/model/helpers';
import { useAviutl2ProfilesStore } from '@/utils/aviutl2Profiles';
import { getSettings } from '@/utils/settings';
import { getRegisterDraftById, hasRegisterDraftInput, isRegisterDraftPending, saveRegisterDraft } from '../model/draft';
import { PACKAGE_GUIDE_FALLBACK_URL, createEmptyPackageForm, importLegacyCatalogJson } from '../model/form';
import { generateKey, getErrorMessage, samePackageId } from '../model/helpers';
import { deriveUninstallStepsFromInstallSteps } from '../model/installerRules';
import { buildLegacySubmitPayload } from '../model/legacyCatalog';
import { describeSubmitTargetSafe } from '../model/submitTransport';
import type { RegisterPackageForm, RegisterUninstallStep } from '../model/types';
import type { DragHandleState, RegisterMarkdownTab, RegisterSuccessDialogState } from './types';
import useRegisterBatchSubmit from './hooks/useRegisterBatchSubmit';
import useRegisterCatalogState from './hooks/useRegisterCatalogState';
import useRegisterDescriptionState from './hooks/useRegisterDescriptionState';
import useRegisterDraftState from './hooks/useRegisterDraftState';
import useRegisterGitHubReleaseHelper from './hooks/useRegisterGitHubReleaseHelper';
import useRegisterImageHandlers from './hooks/useRegisterImageHandlers';
import useRegisterInstallerLicenseHandlers from './hooks/useRegisterInstallerLicenseHandlers';
import useRegisterPackageFileImport from './hooks/useRegisterPackageFileImport';
import useRegisterStepDragHandlers from './hooks/useRegisterStepDragHandlers';
import useRegisterSubmitHandler from './hooks/useRegisterSubmitHandler';
import useRegisterTestState from './hooks/useRegisterTestState';
import useRegisterVersionHandlers from './hooks/useRegisterVersionHandlers';
import RegisterFormLayout from './layouts/RegisterFormLayout';
import { RegisterJsonImportDialog, RegisterSuccessDialog } from './sections';

export default function Register() {
  const { t } = useTranslation(['register', 'common']);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedDraftId = (searchParams.get('draft') || '').trim();
  const requestedPackageId = (searchParams.get('package') || '').trim();
  const submitEndpoint = (import.meta.env.VITE_SUBMIT_ENDPOINT || '').trim();
  const packageGuideUrl = (import.meta.env.VITE_PACKAGE_GUIDE_URL || PACKAGE_GUIDE_FALLBACK_URL).trim();
  const submitTarget = useMemo(() => describeSubmitTargetSafe(submitEndpoint), [submitEndpoint]);
  const { profiles, activeProfileId } = useAviutl2ProfilesStore();

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [previewDarkMode, setPreviewDarkMode] = useState(false);
  const [packageForm, setPackageForm] = useState<RegisterPackageForm>(createEmptyPackageForm());
  const [packageSender, setPackageSender] = useState('');
  const [userEditToken, setUserEditToken] = useState(0);
  const [descriptionTab, setDescriptionTab] = useState<RegisterMarkdownTab>('edit');
  const [expandedVersionKeys, setExpandedVersionKeys] = useState<Set<string>>(() => new Set());
  const [jsonExportCopied, setJsonExportCopied] = useState(false);
  const [successDialog, setSuccessDialog] = useState<RegisterSuccessDialogState>({
    open: false,
    message: '',
    url: '',
    packageName: '',
    packageAction: '',
  });
  const [jsonDialogOpen, setJsonDialogOpen] = useState(false);
  const [jsonDialogText, setJsonDialogText] = useState('');
  const [jsonDialogError, setJsonDialogError] = useState('');

  const versionDateRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const installListRef = useRef<HTMLDivElement | null>(null);
  const uninstallListRef = useRef<HTMLDivElement | null>(null);
  const dragHandleRef = useRef<DragHandleState>({ active: false, type: '', index: -1 });
  const packageFormRef = useRef(packageForm);
  const submittingRef = useRef(submitting);
  submittingRef.current = submitting;
  const jsonCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledRouteTargetRef = useRef('');

  const markUserEdit = useCallback(() => {
    if (submittingRef.current) return;
    setUserEditToken((prev) => prev + 1);
  }, []);

  useEffect(() => {
    packageFormRef.current = packageForm;
  }, [packageForm]);

  useEffect(() => {
    return () => {
      if (jsonCopyTimerRef.current) clearTimeout(jsonCopyTimerRef.current);
    };
  }, []);

  const activeProfileLabel = useMemo(() => {
    const active = profiles.find((profile) => profile.id === activeProfileId);
    if (!active) return '';
    return active.name ? `${active.name} (${active.aviutl2Root})` : active.aviutl2Root;
  }, [activeProfileId, profiles]);

  const catalog = useRegisterCatalogState({
    setPackageForm,
    setDescriptionTab,
    setExpandedVersionKeys,
    setError,
    onUserEdit: markUserEdit,
    suppressInitialAutoSelect: Boolean(requestedDraftId || requestedPackageId),
  });

  const description = useRegisterDescriptionState({
    packageForm,
    catalogBaseUrl: catalog.catalogBaseUrl,
    descriptionTab,
    setPackageForm,
  });

  const formHandlers = useRegisterInstallerLicenseHandlers({
    setPackageForm,
    onUserEdit: markUserEdit,
  });

  const versionHandlers = useRegisterVersionHandlers({
    packageForm,
    setPackageForm,
    setExpandedVersionKeys,
    versionDateRefs,
    setError,
    onUserEdit: markUserEdit,
  });

  const packageFileImport = useRegisterPackageFileImport({
    hasExistingVersions: packageForm.versions.length > 0,
    replaceInstallSteps: formHandlers.replaceInstallSteps,
    replaceUninstallSteps: formHandlers.replaceUninstallSteps,
    applyZipVersionFiles: versionHandlers.applyZipVersionFiles,
  });

  const githubReleaseHelper = useRegisterGitHubReleaseHelper({
    githubOwner: packageForm.installer.githubOwner,
    githubRepo: packageForm.installer.githubRepo,
    githubPattern: packageForm.installer.githubPattern,
    packagePageUrl: packageForm.packagePageUrl,
    updateInstallerFields: formHandlers.updateInstallerFields,
  });

  const imageHandlers = useRegisterImageHandlers({
    setPackageForm,
    onUserEdit: markUserEdit,
  });

  const dragHandlers = useRegisterStepDragHandlers({
    dragHandleRef,
    installListRef,
    uninstallListRef,
    reorderSteps: formHandlers.reorderSteps,
  });

  const submitHandlers = useRegisterSubmitHandler({
    submitEndpoint,
    legacyRawEntries: catalog.legacyRawEntries,
    setLegacyRawEntries: catalog.setLegacyRawEntries,
    setCatalogItems: catalog.setCatalogItems,
    setSelectedPackageId: catalog.setSelectedPackageId,
    setSuccessDialog,
  });

  const getCatalogPackageById = useCallback(
    (packageId: string) => catalog.catalogItems.find((item) => samePackageId(item.id, packageId)) || null,
    [catalog.catalogItems],
  );

  const draftState = useRegisterDraftState({
    packageForm,
    packageSender,
    currentTags: catalog.currentTags,
    userEditToken,
    selectedPackageId: catalog.selectedPackageId,
    loadedPackageId: catalog.loadedPackageId,
    isSourceLoading: catalog.isSourceLoading,
    isSubmitting: submitting,
    sourceAppliedSeq: catalog.sourceAppliedSeq,
    catalogItems: catalog.catalogItems,
    setSelectedPackageId: catalog.setSelectedPackageId,
    getCatalogPackageById,
    onSelectCatalogPackage: catalog.handleSelectPackage,
    onStartCatalogNewPackage: catalog.handleStartNewPackage,
    onBeforeApplyDraft: catalog.prepareDraftRestore,
    applyTagList: catalog.applyTagList,
    setPackageForm,
    setPackageSender,
    setDescriptionTab,
    setExpandedVersionKeys,
    setError,
  });

  const testState = useRegisterTestState({
    packageForm,
    selectedPackageId: catalog.selectedPackageId,
    activeDraftId: draftState.activeDraftId,
    catalogItems: catalog.catalogItems,
    flushDraftBeforeTest: draftState.flushAutoSaveNow,
    onTestPassed: draftState.markCurrentDraftTestPassed,
  });

  const batchSubmit = useRegisterBatchSubmit({
    catalogItems: catalog.catalogItems,
    legacyRawEntries: catalog.legacyRawEntries,
    setLegacyRawEntries: catalog.setLegacyRawEntries,
    setCatalogItems: catalog.setCatalogItems,
    submitPackage: submitHandlers.submitPackage,
    flushAutoSaveNow: draftState.flushAutoSaveNow,
    reloadDraftPackages: draftState.reloadDraftPackages,
    onDraftsSubmitted: draftState.handleDraftsSubmitted,
    setError,
    setSubmitting,
    setSuccessDialog,
  });

  useEffect(() => {
    document.body.classList.add('route-register');
    return () => {
      document.body.classList.remove('route-register');
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const settings = await getSettings();
        if (cancelled) return;
        const theme = settings?.theme || 'darkmode';
        setPreviewDarkMode(theme !== 'lightmode');
      } catch {
        // ignore theme load errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setExpandedVersionKeys((prev) => {
      const versionKeys = new Set(packageForm.versions.map((ver) => ver.key));
      const next = new Set<string>();
      let changed = false;
      prev.forEach((key) => {
        if (versionKeys.has(key)) {
          next.add(key);
        } else {
          changed = true;
        }
      });
      if (!changed && next.size === prev.size) return prev;
      return next;
    });
  }, [packageForm.versions]);

  useEffect(() => {
    packageFileImport.resetPackageFileImport();
    githubReleaseHelper.resetGitHubHelper();
  }, [catalog.selectedPackageId, githubReleaseHelper.resetGitHubHelper, packageFileImport.resetPackageFileImport]);

  // /register?draft=... や /register?package=... で遷移してきたときに対象パッケージへ直接移動する
  useEffect(() => {
    if (!requestedDraftId && !requestedPackageId) {
      handledRouteTargetRef.current = '';
      return;
    }
    const targetKey = requestedDraftId ? `draft:${requestedDraftId}` : `package:${requestedPackageId}`;
    if (handledRouteTargetRef.current === targetKey) {
      return;
    }

    if (requestedDraftId) {
      if (catalog.catalogLoadState !== 'loaded' && catalog.catalogLoadState !== 'error') {
        return;
      }
      handledRouteTargetRef.current = targetKey;
      const draft = getRegisterDraftById(requestedDraftId);
      setSearchParams({}, { replace: true });
      if (draft) {
        void draftState.reapplyDraftById(draft.draftId);
      } else {
        setError(t('errors.draftNotFound'));
        if (catalog.catalogItems[0]) {
          draftState.handleSelectPackage(catalog.catalogItems[0]);
        }
      }
      return;
    }

    if (catalog.catalogLoadState !== 'loaded') {
      return;
    }
    handledRouteTargetRef.current = targetKey;
    const targetItem = catalog.catalogItems.find((entry) => samePackageId(entry.id, requestedPackageId)) || null;
    setSearchParams({}, { replace: true });
    if (targetItem) {
      draftState.handleSelectPackage(targetItem);
    } else if (catalog.catalogItems[0]) {
      draftState.handleSelectPackage(catalog.catalogItems[0]);
    }
  }, [
    catalog.catalogItems,
    catalog.catalogLoadState,
    draftState.handleSelectPackage,
    draftState.reapplyDraftById,
    requestedDraftId,
    requestedPackageId,
    setSearchParams,
    t,
  ]);

  const closeSuccessDialog = useCallback(() => {
    setSuccessDialog({ open: false, message: '', url: '', packageName: '', packageAction: '' });
  }, []);

  const togglePreviewDarkMode = useCallback(() => {
    setPreviewDarkMode((prev) => !prev);
  }, []);

  const canOpenFullPreview = useMemo(() => {
    if (catalog.isSourceLoading || submitting) return false;
    if (draftState.activeDraftId.trim()) return true;
    const selectedId = catalog.selectedPackageId.trim();
    if (selectedId) {
      return catalog.isPackageInCatalogStore(selectedId);
    }
    return hasRegisterDraftInput({
      packageForm,
      tags: catalog.currentTags,
      packageSender,
    });
  }, [
    catalog.currentTags,
    catalog.isPackageInCatalogStore,
    catalog.isSourceLoading,
    catalog.selectedPackageId,
    draftState.activeDraftId,
    packageForm,
    packageSender,
    submitting,
  ]);

  const handleOpenFullPreview = useCallback(() => {
    if (catalog.isSourceLoading || submitting) return;
    setError('');
    try {
      const flushed = draftState.flushAutoSaveNow(false);
      const selectedId = catalog.selectedPackageId.trim();
      const existingActiveId = flushed?.draftId || draftState.activeDraftId.trim();
      const existingRecord = existingActiveId ? getRegisterDraftById(existingActiveId) : null;
      if (existingRecord && (isRegisterDraftPending(existingRecord) || !selectedId)) {
        navigate(buildPackageDraftPreviewHref(existingRecord.draftId, { source: 'register' }));
        return;
      }

      if (selectedId) {
        if (catalog.isPackageInCatalogStore(selectedId)) {
          navigate(buildPackageDetailHref(selectedId, '', 'register'));
        }
        return;
      }

      if (
        hasRegisterDraftInput({
          packageForm,
          tags: catalog.currentTags,
          packageSender,
        })
      ) {
        const saved = draftState.flushAutoSaveNow(true);
        if (saved?.draftId) {
          navigate(buildPackageDraftPreviewHref(saved.draftId, { source: 'register' }));
        }
      }
    } catch (err) {
      setError(getErrorMessage(err) || t('errors.draftSaveFailed'));
    }
  }, [
    catalog.currentTags,
    catalog.isPackageInCatalogStore,
    catalog.isSourceLoading,
    catalog.selectedPackageId,
    draftState.activeDraftId,
    draftState.flushAutoSaveNow,
    navigate,
    packageForm,
    packageSender,
    submitting,
    t,
  ]);

  const openJsonDialog = useCallback(() => {
    setJsonDialogError('');
    setJsonDialogOpen(true);
  }, []);

  const closeJsonDialog = useCallback(() => {
    setJsonDialogOpen(false);
    setJsonDialogError('');
  }, []);

  const handleSyncUninstallFromInstall = useCallback(() => {
    const copySteps = packageFormRef.current.installer.installSteps.filter(
      (step) => step.action === 'copy' && step.from.trim() && step.to.trim(),
    );
    if (!copySteps.length) {
      setError(t('errors.syncUninstallNoCopySteps'));
      return;
    }
    const { steps, warnings } = deriveUninstallStepsFromInstallSteps({
      installSteps: copySteps,
      analyzedZip: packageFileImport.analyzedZip,
      versions: packageFormRef.current.versions,
    });
    const generated: RegisterUninstallStep[] = steps.map((step) => ({
      key: generateKey(),
      ...step,
    }));
    if (generated.length > 0) {
      setError(warnings.join('\n'));
      formHandlers.replaceUninstallSteps(generated);
    } else if (warnings.length > 0) {
      setError(warnings.join('\n'));
    }
  }, [formHandlers, packageFileImport.analyzedZip, t]);

  const handleExportJson = useCallback(async () => {
    try {
      setError('');
      const result = buildLegacySubmitPayload({
        form: packageForm,
        tags: catalog.currentTags,
        existingRawEntries: catalog.legacyRawEntries,
      });
      const exportedText = `${JSON.stringify(result.entry, null, 2)}\n`;
      await navigator.clipboard.writeText(exportedText);
      setJsonExportCopied(true);
      if (jsonCopyTimerRef.current) clearTimeout(jsonCopyTimerRef.current);
      jsonCopyTimerRef.current = setTimeout(() => setJsonExportCopied(false), 2000);
    } catch (e) {
      setError(t('errors.jsonExportFailed', { detail: getErrorMessage(e) }));
    }
  }, [catalog.currentTags, catalog.legacyRawEntries, packageForm, t]);

  const applyLegacyJsonImport = useCallback(async () => {
    try {
      const { packages } = importLegacyCatalogJson({
        jsonText: jsonDialogText,
        currentForm: packageFormRef.current,
        existingLegacyEntries: catalog.legacyRawEntries,
        baseUrl: catalog.catalogBaseUrl || catalog.legacyBaseUrl,
      });
      if (packages.length === 0) {
        setJsonDialogError(t('page.jsonNoChanges'));
        return;
      }

      const currentDraftId = draftState.activeDraftId.trim();
      const currentFormId = packageFormRef.current.id.trim();
      const savedRecords = packages.map(({ packageForm: importedForm, tags }) => {
        const importedId = importedForm.id.trim();
        const reuseCurrentDraft =
          Boolean(currentDraftId) && (samePackageId(importedId, currentFormId) || (!importedId && !currentFormId));
        return saveRegisterDraft({
          packageForm: importedForm,
          tags,
          packageSender,
          draftId: reuseCurrentDraft ? currentDraftId : undefined,
        });
      });
      draftState.reloadDraftPackages();
      const selectedPackageId = String(catalog.selectedPackageId || '').trim();
      const matchedRecord =
        (selectedPackageId
          ? savedRecords.find((record) => samePackageId(record.packageId, selectedPackageId))
          : undefined) ||
        (currentDraftId ? savedRecords.find((record) => record.draftId === currentDraftId) : undefined) ||
        savedRecords[0];
      if (matchedRecord) {
        await draftState.reapplyDraftById(matchedRecord.draftId);
      }
      closeJsonDialog();
    } catch (e: unknown) {
      setJsonDialogError(getErrorMessage(e));
    }
  }, [
    catalog.catalogBaseUrl,
    catalog.legacyBaseUrl,
    catalog.legacyRawEntries,
    catalog.selectedPackageId,
    closeJsonDialog,
    draftState.activeDraftId,
    draftState.reapplyDraftById,
    draftState.reloadDraftPackages,
    jsonDialogText,
    packageSender,
    t,
  ]);

  const successPrimaryText = successDialog.packageName
    ? t('page.successPrimary', {
        action: successDialog.packageAction || t('common:submit.completeTitle'),
        name: successDialog.packageName,
      })
    : successDialog.message || t('common:submit.successDefault');
  const successSupportText = successDialog.packageName && successDialog.message ? successDialog.message : '';

  const handlePackageSenderChange = useCallback(
    (value: string) => {
      markUserEdit();
      setPackageSender(value);
    },
    [markUserEdit],
  );

  const canSubmitCurrent = useMemo(() => {
    const activeId = draftState.activeDraftId.trim();
    const currentId = draftState.draftPackageId.trim();
    const match =
      (activeId ? draftState.pendingDraftPackages.find((draft) => draft.draftId === activeId) : undefined) ||
      (currentId
        ? draftState.pendingDraftPackages.find((draft) => samePackageId(draft.packageId, currentId))
        : undefined);
    return Boolean(match?.packageId.trim() && match.readyForSubmit);
  }, [draftState.activeDraftId, draftState.draftPackageId, draftState.pendingDraftPackages]);

  const handleSubmitCurrent = useCallback(() => {
    void batchSubmit.handleSubmitCurrentDraft(draftState.draftPackageId, draftState.activeDraftId);
  }, [batchSubmit, draftState.activeDraftId, draftState.draftPackageId]);

  const handleAnalyzeDirectUrl = useCallback(() => {
    void packageFileImport.importPackageFromUrl({
      url: packageFormRef.current.installer.directUrl,
      sourceLabel: '直接URL',
    });
  }, [packageFileImport.importPackageFromUrl]);

  const handleAnalyzeGitHubMatchedAsset = useCallback(() => {
    const matched = githubReleaseHelper.matchedAssetDownload;
    if (!matched) return;
    void packageFileImport.importPackageFromUrl({
      url: matched.downloadUrl,
      versionHint: matched.tagName,
      releaseDateHint: matched.publishedAt,
      sourceLabel: matched.tagName ? `GitHub Release (${matched.tagName})` : 'GitHub Release',
    });
  }, [githubReleaseHelper.matchedAssetDownload, packageFileImport.importPackageFromUrl]);

  const sidebarProps = useMemo(
    () => ({
      packageSearch: catalog.packageSearch,
      catalogLoadState: catalog.catalogLoadState,
      filteredPackages: catalog.filteredPackages,
      targetAuthors: catalog.targetAuthors,
      showOtherPackages: catalog.showOtherPackages,
      targetPackages: catalog.targetPackages,
      otherPackages: catalog.otherPackages,
      draftPackages: draftState.pendingDraftPackages,
      selectedPackageId: catalog.selectedPackageId,
      activeDraftId: draftState.activeDraftId,
      submitting,
      onPackageSearchChange: catalog.handlePackageSearchChange,
      onSelectPackage: draftState.handleSelectPackage,
      onStartNewPackage: draftState.handleStartNewPackage,
      onOpenDraftPackage: draftState.handleOpenDraftPackage,
      onDeleteDraftPackage: draftState.handleDeleteDraftPackage,
    }),
    [
      catalog.packageSearch,
      catalog.catalogLoadState,
      catalog.filteredPackages,
      catalog.targetAuthors,
      catalog.showOtherPackages,
      catalog.targetPackages,
      catalog.otherPackages,
      draftState.pendingDraftPackages,
      catalog.selectedPackageId,
      draftState.activeDraftId,
      submitting,
      catalog.handlePackageSearchChange,
      draftState.handleSelectPackage,
      draftState.handleStartNewPackage,
      draftState.handleOpenDraftPackage,
      draftState.handleDeleteDraftPackage,
    ],
  );
  const metaProps = useMemo(
    () => ({
      packageForm,
      initialTags: catalog.initialTags,
      tagCandidates: catalog.tagCandidates,
      onUpdatePackageField: formHandlers.updatePackageField,
      onTagsChange: catalog.handleTagsChange,
    }),
    [
      packageForm,
      catalog.initialTags,
      catalog.tagCandidates,
      formHandlers.updatePackageField,
      catalog.handleTagsChange,
    ],
  );
  const descriptionProps = useMemo(
    () => ({
      packageForm,
      descriptionTab,
      descriptionLoading: description.descriptionLoading,
      descriptionPreviewHtml: description.descriptionPreviewHtml,
      isExternalDescription: description.isExternalDescription,
      hasExternalDescriptionUrl: description.hasExternalDescriptionUrl,
      isExternalDescriptionLoaded: description.isExternalDescriptionLoaded,
      externalDescriptionStatus: description.externalDescriptionStatus,
      onUpdatePackageField: formHandlers.updatePackageField,
      onSetDescriptionTab: setDescriptionTab,
    }),
    [
      packageForm,
      descriptionTab,
      description.descriptionLoading,
      description.descriptionPreviewHtml,
      description.isExternalDescription,
      description.hasExternalDescriptionUrl,
      description.isExternalDescriptionLoaded,
      description.externalDescriptionStatus,
      formHandlers.updatePackageField,
    ],
  );
  const relationsProps = useMemo(
    () => ({
      packageForm,
      onUpdatePackageField: formHandlers.updatePackageField,
    }),
    [packageForm, formHandlers.updatePackageField],
  );
  const licenseProps = useMemo(
    () => ({
      licenses: packageForm.licenses,
      onUpdateLicenseField: formHandlers.updateLicenseField,
      onToggleTemplate: formHandlers.toggleLicenseTemplate,
      onAddLicense: formHandlers.addLicense,
      onRemoveLicense: formHandlers.removeLicense,
      onUpdateCopyright: formHandlers.updateCopyright,
      onAddCopyright: formHandlers.addCopyright,
      onRemoveCopyright: formHandlers.removeCopyright,
    }),
    [
      packageForm.licenses,
      formHandlers.updateLicenseField,
      formHandlers.toggleLicenseTemplate,
      formHandlers.addLicense,
      formHandlers.removeLicense,
      formHandlers.updateCopyright,
      formHandlers.addCopyright,
      formHandlers.removeCopyright,
    ],
  );
  const imagesProps = useMemo(
    () => ({
      images: packageForm.images,
      packageId: packageForm.id,
      onThumbnailChange: imageHandlers.handleThumbnailChange,
      onRemoveThumbnail: imageHandlers.handleRemoveThumbnail,
      onAddInfoImages: imageHandlers.handleAddInfoImages,
      onRemoveInfoImage: imageHandlers.handleRemoveInfoImage,
    }),
    [
      packageForm.images,
      packageForm.id,
      imageHandlers.handleThumbnailChange,
      imageHandlers.handleRemoveThumbnail,
      imageHandlers.handleAddInfoImages,
      imageHandlers.handleRemoveInfoImage,
    ],
  );
  const installerProps = useMemo(
    () => ({
      installer: packageForm.installer,
      installListRef,
      uninstallListRef,
      addInstallStep: formHandlers.addInstallStep,
      addUninstallStep: formHandlers.addUninstallStep,
      removeInstallStep: formHandlers.removeInstallStep,
      removeUninstallStep: formHandlers.removeUninstallStep,
      startHandleDrag: dragHandlers.startHandleDrag,
      updateInstallStep: formHandlers.updateInstallStep,
      updateInstallerField: formHandlers.updateInstallerField,
      updateUninstallStep: formHandlers.updateUninstallStep,
      onSyncUninstallFromInstall: handleSyncUninstallFromInstall,
      hasExistingVersions: packageForm.versions.length > 0,
      packageFileName: packageFileImport.selectedPackageFileName,
      analyzedZip: packageFileImport.analyzedZip,
      packageFileError: packageFileImport.packageFileError,
      packageFileImporting: packageFileImport.packageFileImporting,
      appliedSummaryText: packageFileImport.appliedSummaryText,
      applyInstallStepsFlag: packageFileImport.applyInstallStepsFlag,
      onApplyInstallStepsFlagChange: packageFileImport.setApplyInstallStepsFlag,
      applyUninstallStepsFlag: packageFileImport.applyUninstallStepsFlag,
      onApplyUninstallStepsFlagChange: packageFileImport.setApplyUninstallStepsFlag,
      applyVersionFlag: packageFileImport.applyVersionFlag,
      onApplyVersionFlagChange: packageFileImport.setApplyVersionFlag,
      groupByFolder: packageFileImport.groupByFolder,
      onGroupByFolderChange: packageFileImport.setGroupByFolder,
      versionApplyMode: packageFileImport.versionApplyMode,
      onVersionApplyModeChange: packageFileImport.setVersionApplyMode,
      zipVersionName: packageFileImport.zipVersionName,
      onZipVersionNameChange: packageFileImport.setZipVersionName,
      onSelectPackageFile: packageFileImport.handleSelectPackageFile,
      onAnalyzeDirectUrl: handleAnalyzeDirectUrl,
      onToggleZipItemSelected: packageFileImport.toggleZipItemSelected,
      onToggleZipItemIncludeInVersion: packageFileImport.toggleZipItemIncludeInVersion,
      onUpdateZipItemTargetBase: packageFileImport.updateZipItemTargetBase,
      onUpdateZipItemRelativePath: packageFileImport.updateZipItemRelativePath,
      onApplyAnalyzedZip: packageFileImport.applyAnalyzedZipToForm,
      githubQuickUrlInput: githubReleaseHelper.quickUrlInput,
      githubQuickUrlStatus: githubReleaseHelper.quickUrlStatus,
      githubPackagePageRepoLabel: githubReleaseHelper.packagePageGitHubRepoLabel,
      githubReleasesLoading: githubReleaseHelper.releasesLoading,
      githubReleasesError: githubReleaseHelper.releasesError,
      githubFetchedResult: githubReleaseHelper.fetchedResult,
      githubSelectedAssetName: githubReleaseHelper.selectedAssetName,
      githubPatternEvaluation: githubReleaseHelper.patternEvaluation,
      githubMatchedAssetDownload: githubReleaseHelper.matchedAssetDownload,
      onGithubQuickUrlInputChange: githubReleaseHelper.setQuickUrlInput,
      onGithubApplyQuickUrl: githubReleaseHelper.handleApplyQuickUrl,
      onGithubApplyFromPackagePageUrl: githubReleaseHelper.handleApplyFromPackagePageUrl,
      onGithubFieldChange: githubReleaseHelper.handleGitHubFieldChange,
      onGithubFetchReleases: githubReleaseHelper.handleFetchReleases,
      onGithubSelectReleaseAsset: githubReleaseHelper.handleSelectReleaseAsset,
      onGithubAnalyzeMatchedAsset: handleAnalyzeGitHubMatchedAsset,
    }),
    [
      packageForm.installer,
      packageForm.versions.length,
      formHandlers.addInstallStep,
      formHandlers.addUninstallStep,
      formHandlers.removeInstallStep,
      formHandlers.removeUninstallStep,
      dragHandlers.startHandleDrag,
      formHandlers.updateInstallStep,
      formHandlers.updateInstallerField,
      formHandlers.updateUninstallStep,
      handleSyncUninstallFromInstall,
      handleAnalyzeDirectUrl,
      handleAnalyzeGitHubMatchedAsset,
      packageFileImport,
      githubReleaseHelper,
    ],
  );
  const versionsProps = useMemo(
    () => ({
      packageId: packageForm.id,
      versions: packageForm.versions,
      expandedVersionKeys,
      toggleVersionOpen: versionHandlers.toggleVersionOpen,
      removeVersion: versionHandlers.removeVersion,
      updateVersionField: versionHandlers.updateVersionField,
      addVersion: versionHandlers.addVersion,
      addVersionFile: versionHandlers.addVersionFile,
      removeVersionFile: versionHandlers.removeVersionFile,
      updateVersionFile: versionHandlers.updateVersionFile,
      chooseFileForHash: versionHandlers.chooseFileForHash,
      recalculateVersionHashes: versionHandlers.recalculateVersionHashes,
      openDatePicker: versionHandlers.openDatePicker,
      versionDateRefs,
    }),
    [
      packageForm.id,
      packageForm.versions,
      expandedVersionKeys,
      versionHandlers.toggleVersionOpen,
      versionHandlers.removeVersion,
      versionHandlers.updateVersionField,
      versionHandlers.addVersion,
      versionHandlers.addVersionFile,
      versionHandlers.removeVersionFile,
      versionHandlers.updateVersionFile,
      versionHandlers.chooseFileForHash,
      versionHandlers.recalculateVersionHashes,
      versionHandlers.openDatePicker,
    ],
  );
  const previewProps = useMemo(
    () => ({
      packageForm,
      currentTags: catalog.currentTags,
      previewDarkMode,
      canOpenFullPreview,
      onTogglePreviewDarkMode: togglePreviewDarkMode,
      onOpenFullPreview: handleOpenFullPreview,
    }),
    [
      packageForm,
      catalog.currentTags,
      previewDarkMode,
      canOpenFullPreview,
      togglePreviewDarkMode,
      handleOpenFullPreview,
    ],
  );
  const testsProps = useMemo(
    () => ({
      activeProfileLabel,
      testsRequired: testState.testsRequired,
      installerTestRunning: testState.installerTestRunning,
      installerTestValidation: testState.installerTestValidation,
      installerTestRatio: testState.installerTestRatio,
      installerTestPhase: testState.installerTestPhase,
      installerTestTone: testState.installerTestTone,
      installerTestLabel: testState.installerTestLabel,
      installerTestPercent: testState.installerTestPercent,
      installerTestDetectedVersion: testState.installerTestDetectedVersion,
      installerTestError: testState.installerTestError,
      installerTestOperations: testState.installerTestOperations,
      uninstallerTestRunning: testState.uninstallerTestRunning,
      uninstallerTestValidation: testState.uninstallerTestValidation,
      uninstallerTestRatio: testState.uninstallerTestRatio,
      uninstallerTestPhase: testState.uninstallerTestPhase,
      uninstallerTestTone: testState.uninstallerTestTone,
      uninstallerTestLabel: testState.uninstallerTestLabel,
      uninstallerTestPercent: testState.uninstallerTestPercent,
      uninstallerTestError: testState.uninstallerTestError,
      uninstallerTestOperations: testState.uninstallerTestOperations,
      onInstallerTest: testState.handleInstallerTest,
      onUninstallerTest: testState.handleUninstallerTest,
    }),
    [
      activeProfileLabel,
      testState.testsRequired,
      testState.installerTestRunning,
      testState.installerTestValidation,
      testState.installerTestRatio,
      testState.installerTestPhase,
      testState.installerTestTone,
      testState.installerTestLabel,
      testState.installerTestPercent,
      testState.installerTestDetectedVersion,
      testState.installerTestError,
      testState.installerTestOperations,
      testState.uninstallerTestRunning,
      testState.uninstallerTestValidation,
      testState.uninstallerTestRatio,
      testState.uninstallerTestPhase,
      testState.uninstallerTestTone,
      testState.uninstallerTestLabel,
      testState.uninstallerTestPercent,
      testState.uninstallerTestError,
      testState.uninstallerTestOperations,
      testState.handleInstallerTest,
      testState.handleUninstallerTest,
    ],
  );
  const submitBarProps = useMemo(
    () => ({
      catalogSourceLabel: catalog.catalogSourceId,
      submitTarget,
      packageGuideUrl,
      packageSender,
      submitting,
      pendingSubmitCount: draftState.pendingSubmitCount,
      blockedSubmitCount: draftState.blockedSubmitCount,
      canSubmitCurrent,
      jsonExportCopied,
      submittingLabel: batchSubmit.submitProgressText
        ? `${t('submitBar.submitting')} (${batchSubmit.submitProgressText})`
        : t('submitBar.submitting'),
      onOpenJsonImport: openJsonDialog,
      onExportJson: () => void handleExportJson(),
      onSubmitCurrent: handleSubmitCurrent,
      onPackageSenderChange: handlePackageSenderChange,
    }),
    [
      catalog.catalogSourceId,
      submitTarget,
      packageGuideUrl,
      packageSender,
      submitting,
      draftState.pendingSubmitCount,
      draftState.blockedSubmitCount,
      canSubmitCurrent,
      jsonExportCopied,
      batchSubmit.submitProgressText,
      openJsonDialog,
      handleExportJson,
      handleSubmitCurrent,
      handlePackageSenderChange,
      t,
    ],
  );

  return (
    <div className="mx-auto max-w-7xl px-0 py-6">
      <RegisterSuccessDialog
        dialog={successDialog}
        primaryText={successPrimaryText}
        supportText={successSupportText}
        onClose={closeSuccessDialog}
      />
      <RegisterJsonImportDialog
        open={jsonDialogOpen}
        value={jsonDialogText}
        error={jsonDialogError}
        onChange={setJsonDialogText}
        onClose={closeJsonDialog}
        onApply={applyLegacyJsonImport}
      />
      <RegisterFormLayout
        error={error}
        submitting={submitting}
        onSubmit={batchSubmit.handleSubmitAllDrafts}
        sidebar={sidebarProps}
        meta={metaProps}
        relations={relationsProps}
        description={descriptionProps}
        license={licenseProps}
        images={imagesProps}
        installer={installerProps}
        versions={versionsProps}
        preview={previewProps}
        tests={testsProps}
        submitBar={submitBarProps}
      />
    </div>
  );
}
