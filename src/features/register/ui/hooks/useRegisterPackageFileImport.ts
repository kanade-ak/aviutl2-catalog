/** ZIP / .au2pkg.zip / 単体ファイル (.aui2 / .auf2 / .dll / .anm2 等) をローカル選択や URL / GitHub Release から解析し手順/バージョン/xxh128 を一括生成する hook */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { ipc, type InspectedPackageFile } from '@/utils/invokeIpc';
import { basename, generateKey, getErrorMessage } from '../../model/helpers';
import {
  analyzeZipPackageEntries,
  buildInstallStepsFromZipItems,
  buildUninstallStepsFromZipItems,
  buildVersionFilesFromZipItems,
  composeRelativeInstallPath,
  getArchiveFileName,
  resolveZipItemDestination,
  type AnalyzedZipPackage,
  type ZipImportTargetBase,
} from '../../model/zipPackageImport';
import type { RegisterInstallStep, RegisterUninstallStep, RegisterVersionFile } from '../../model/types';

export type ZipVersionApplyMode = 'add' | 'updateLatest';

export interface ImportPackageFromUrlArgs {
  url: string;
  versionHint?: string;
  releaseDateHint?: string;
  sourceLabel?: string;
}

interface UseRegisterPackageFileImportArgs {
  hasExistingVersions: boolean;
  replaceInstallSteps: (steps: RegisterInstallStep[]) => void;
  replaceUninstallSteps: (steps: RegisterUninstallStep[]) => void;
  applyZipVersionFiles: (args: {
    mode: ZipVersionApplyMode;
    versionName: string;
    releaseDate?: string;
    files: Array<Omit<RegisterVersionFile, 'key'>>;
  }) => void;
}

const TAURI_MODULE_ERROR_RE = /cannot find module|failed to fetch dynamically imported module|__TAURI_INTERNALS__/i;

const PACKAGE_PICKER_EXTENSIONS = [
  'zip',
  'aui2',
  'auf2',
  'auo2',
  'aux2',
  'mod2',
  'auc2',
  'dll',
  'anm2',
  'obj2',
  'cam2',
  'scn2',
  'tra2',
  'lua',
  'aul2',
  'object',
  'effect',
  'alias',
  'palette',
  'auf',
  'aui',
  'auo',
  'auc',
  'anm',
  'obj',
  'cam',
  'scn',
  'tra',
  'aul',
];

function toFriendlyErrorMessage(error: unknown, unavailableMessage: string, fallbackMessage: string): string {
  const rawMessage = getErrorMessage(error);
  if (TAURI_MODULE_ERROR_RE.test(rawMessage)) {
    return unavailableMessage;
  }
  return rawMessage || fallbackMessage;
}

export default function useRegisterPackageFileImport({
  hasExistingVersions,
  replaceInstallSteps,
  replaceUninstallSteps,
  applyZipVersionFiles,
}: UseRegisterPackageFileImportArgs) {
  const { t } = useTranslation('register');
  const [selectedPackageFileName, setSelectedPackageFileName] = useState('');
  const [analyzedZip, setAnalyzedZip] = useState<AnalyzedZipPackage | null>(null);
  const [packageFileError, setPackageFileError] = useState('');
  const [packageFileImporting, setPackageFileImporting] = useState(false);
  const [appliedSummaryText, setAppliedSummaryText] = useState('');

  const [applyInstallStepsFlag, setApplyInstallStepsFlag] = useState(true);
  const [applyUninstallStepsFlag, setApplyUninstallStepsFlag] = useState(true);
  const [applyVersionFlag, setApplyVersionFlag] = useState(true);
  const [groupByFolder, setGroupByFolder] = useState(true);
  const [versionApplyMode, setVersionApplyMode] = useState<ZipVersionApplyMode>('add');
  const [zipVersionName, setZipVersionName] = useState('');
  const [zipReleaseDate, setZipReleaseDate] = useState('');
  const importSeqRef = useRef(0);

  useEffect(() => {
    if (!hasExistingVersions && versionApplyMode === 'updateLatest') {
      setVersionApplyMode('add');
    }
  }, [hasExistingVersions, versionApplyMode]);

  const applyInspectedPackage = useCallback(
    (
      inspected: InspectedPackageFile,
      meta: {
        fallbackName?: string;
        sourceUrl?: string;
        versionHint?: string;
        releaseDateHint?: string;
        sourceLabel?: string;
      } = {},
    ) => {
      if (!inspected.entries.length) {
        throw new Error(t('errors.packageFileEmpty'));
      }
      const fileName = inspected.fileName || meta.fallbackName || inspected.entries[0]?.path || 'download.bin';
      const analyzed = analyzeZipPackageEntries(inspected.entries, fileName, {
        isArchive: inspected.isArchive,
        sourceUrl: meta.sourceUrl,
        versionHint: meta.versionHint,
        releaseDateHint: meta.releaseDateHint,
        sourceLabel: meta.sourceLabel,
      });
      if (!analyzed.items.length) {
        throw new Error(t('errors.packageFileNoCopyTargets'));
      }
      setSelectedPackageFileName(fileName);
      setAnalyzedZip(analyzed);
      setZipVersionName(analyzed.suggestedVersion);
      setZipReleaseDate(analyzed.suggestedReleaseDate);
      setVersionApplyMode('add');
      setApplyInstallStepsFlag(true);
      setApplyUninstallStepsFlag(true);
      setApplyVersionFlag(true);
      const selectedCount = analyzed.items.filter((item) => item.selected).length;
      setGroupByFolder(analyzed.isArchive && selectedCount >= 5);
    },
    [t],
  );

  const importPackageFileFromPath = useCallback(
    async (selectedPath: string) => {
      const normalizedPath = String(selectedPath || '').trim();
      if (!normalizedPath) return;

      const seq = importSeqRef.current + 1;
      importSeqRef.current = seq;
      setPackageFileImporting(true);
      setPackageFileError('');
      setAppliedSummaryText('');
      try {
        const inspected = await ipc.inspectPackageFile({ filePath: normalizedPath });
        if (importSeqRef.current !== seq) return;
        applyInspectedPackage(inspected, {
          fallbackName: basename(normalizedPath),
          sourceLabel: t('errors.packageFileSourceLocal'),
        });
      } catch (error) {
        if (importSeqRef.current !== seq) return;
        setPackageFileError(
          toFriendlyErrorMessage(error, t('errors.packageFileUnavailable'), t('errors.packageFileParseFailed')),
        );
      } finally {
        if (importSeqRef.current === seq) {
          setPackageFileImporting(false);
        }
      }
    },
    [applyInspectedPackage, t],
  );

  const importPackageFromUrl = useCallback(
    async ({ url, versionHint, releaseDateHint, sourceLabel }: ImportPackageFromUrlArgs) => {
      const trimmedUrl = String(url || '').trim();
      if (!trimmedUrl) {
        setPackageFileError(t('errors.packageFileUrlRequired'));
        return;
      }
      if (!/^https:\/\//i.test(trimmedUrl)) {
        setPackageFileError(t('errors.packageFileUrlHttps'));
        return;
      }

      const seq = importSeqRef.current + 1;
      importSeqRef.current = seq;
      setPackageFileImporting(true);
      setPackageFileError('');
      setAppliedSummaryText('');
      try {
        const inspected = await ipc.inspectPackageUrl({ url: trimmedUrl });
        if (importSeqRef.current !== seq) return;
        applyInspectedPackage(inspected, {
          sourceUrl: trimmedUrl,
          versionHint,
          releaseDateHint,
          sourceLabel: sourceLabel || t('errors.packageFileSourceDirectUrl'),
        });
      } catch (error) {
        if (importSeqRef.current !== seq) return;
        setPackageFileError(
          toFriendlyErrorMessage(error, t('errors.packageFileUnavailable'), t('errors.packageFileParseFailed')),
        );
      } finally {
        if (importSeqRef.current === seq) {
          setPackageFileImporting(false);
        }
      }
    },
    [applyInspectedPackage, t],
  );

  const handleSelectPackageFile = useCallback(async () => {
    try {
      const selection = await tauriDialog.open({
        multiple: false,
        title: t('errors.packageFilePickerTitle'),
        filters: [
          { name: t('errors.packageFilePickerFilter'), extensions: PACKAGE_PICKER_EXTENSIONS },
          { name: t('errors.packageFilePickerAllFiles'), extensions: ['*'] },
        ],
      });
      const selectedPath = Array.isArray(selection) ? selection[0] : selection;
      if (!selectedPath || typeof selectedPath !== 'string') return;
      await importPackageFileFromPath(selectedPath);
    } catch (error) {
      setPackageFileError(
        toFriendlyErrorMessage(error, t('errors.packageFileUnavailable'), t('errors.packageFileParseFailed')),
      );
    }
  }, [importPackageFileFromPath, t]);

  const toggleZipItemSelected = useCallback((key: string, selected: boolean) => {
    setAnalyzedZip((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) =>
          item.key === key ? { ...item, selected, includeInVersion: selected ? item.includeInVersion : false } : item,
        ),
      };
    });
  }, []);

  const toggleZipItemIncludeInVersion = useCallback((key: string, includeInVersion: boolean) => {
    setAnalyzedZip((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) =>
          item.key === key ? { ...item, includeInVersion, selected: includeInVersion ? true : item.selected } : item,
        ),
      };
    });
  }, []);

  const updateZipItemTargetBase = useCallback((key: string, targetBase: ZipImportTargetBase) => {
    setAnalyzedZip((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) => (item.key === key ? { ...item, targetBase } : item)),
      };
    });
  }, []);

  const updateZipItemRelativePath = useCallback((key: string, subdir: string) => {
    setAnalyzedZip((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) => {
          if (item.key !== key) return item;
          const fileName = getArchiveFileName(item.archivePath);
          return {
            ...item,
            relativeInstallPath: fileName ? composeRelativeInstallPath(subdir, fileName) : subdir,
          };
        }),
      };
    });
  }, []);

  const applyAnalyzedZipToForm = useCallback(() => {
    if (!analyzedZip) return;
    const selectedItems = analyzedZip.items.filter((item) => item.selected);
    if (!selectedItems.length) {
      setPackageFileError(t('errors.packageFileSelectAtLeastOne'));
      return;
    }
    if (selectedItems.some((item) => !resolveZipItemDestination(item).fullInstalledPath)) {
      setPackageFileError(t('validation.unsafePath'));
      return;
    }
    setPackageFileError('');
    const appliedParts: string[] = [];

    if (applyInstallStepsFlag) {
      const steps = buildInstallStepsFromZipItems(analyzedZip.items, {
        groupByFolder: analyzedZip.isArchive && groupByFolder,
        isArchive: analyzedZip.isArchive,
      }).map((step) => ({
        key: generateKey(),
        ...step,
      }));
      replaceInstallSteps(steps);
      appliedParts.push(t('errors.packageFileAppliedInstallSteps', { count: steps.length }));
    }
    if (applyUninstallStepsFlag) {
      const steps = buildUninstallStepsFromZipItems(analyzedZip.items).map((step) => ({
        key: generateKey(),
        ...step,
      }));
      replaceUninstallSteps(steps);
      appliedParts.push(t('errors.packageFileAppliedUninstallSteps', { count: steps.length }));
    }
    if (applyVersionFlag) {
      const versionFiles = buildVersionFilesFromZipItems(analyzedZip.items);
      if (versionFiles.length > 0) {
        applyZipVersionFiles({
          mode: versionApplyMode,
          versionName: zipVersionName,
          releaseDate: zipReleaseDate || undefined,
          files: versionFiles,
        });
        appliedParts.push(t('errors.packageFileAppliedVersionFiles', { count: versionFiles.length }));
      }
    }
    setAppliedSummaryText(
      appliedParts.length
        ? t('errors.packageFileAppliedSummary', { parts: appliedParts.join(' / ') })
        : t('errors.packageFileAppliedNone'),
    );
  }, [
    analyzedZip,
    applyInstallStepsFlag,
    applyUninstallStepsFlag,
    applyVersionFlag,
    applyZipVersionFiles,
    groupByFolder,
    replaceInstallSteps,
    replaceUninstallSteps,
    t,
    versionApplyMode,
    zipReleaseDate,
    zipVersionName,
  ]);

  const resetPackageFileImport = useCallback(() => {
    importSeqRef.current += 1;
    setSelectedPackageFileName('');
    setAnalyzedZip(null);
    setPackageFileError('');
    setPackageFileImporting(false);
    setAppliedSummaryText('');
    setZipVersionName('');
    setZipReleaseDate('');
  }, []);

  return {
    selectedPackageFileName,
    analyzedZip,
    packageFileError,
    packageFileImporting,
    appliedSummaryText,
    applyInstallStepsFlag,
    setApplyInstallStepsFlag,
    applyUninstallStepsFlag,
    setApplyUninstallStepsFlag,
    applyVersionFlag,
    setApplyVersionFlag,
    groupByFolder,
    setGroupByFolder,
    versionApplyMode,
    setVersionApplyMode,
    zipVersionName,
    setZipVersionName,
    handleSelectPackageFile,
    importPackageFromUrl,
    toggleZipItemSelected,
    toggleZipItemIncludeInVersion,
    updateZipItemTargetBase,
    updateZipItemRelativePath,
    applyAnalyzedZipToForm,
    resetPackageFileImport,
  };
}
