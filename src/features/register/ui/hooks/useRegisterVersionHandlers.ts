/**
 * バージョン編集関連のハンドラー群を提供する hook
 */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { ipc } from '@/utils/invokeIpc';
import { computeHashFromFile, createEmptyVersion, createEmptyVersionFile } from '../../model/form';
import { basename, generateKey } from '../../model/helpers';
import type { RegisterPackageForm, RegisterVersionFile } from '../../model/types';
import type { RefCell } from '../types';

interface UseRegisterVersionHandlersArgs {
  packageForm: RegisterPackageForm;
  setPackageForm: React.Dispatch<React.SetStateAction<RegisterPackageForm>>;
  setExpandedVersionKeys: React.Dispatch<React.SetStateAction<Set<string>>>;
  versionDateRefs: RefCell<Map<string, HTMLInputElement>>;
  setError: React.Dispatch<React.SetStateAction<string>>;
  onUserEdit?: () => void;
}

const TAURI_MODULE_ERROR_RE = /cannot find module|failed to fetch dynamically imported module|__TAURI_INTERNALS__/i;

export default function useRegisterVersionHandlers({
  packageForm,
  setPackageForm,
  setExpandedVersionKeys,
  versionDateRefs,
  setError,
  onUserEdit,
}: UseRegisterVersionHandlersArgs) {
  const { t } = useTranslation('register');
  const notifyUserEdit = useCallback(() => {
    onUserEdit?.();
  }, [onUserEdit]);

  const toggleVersionOpen = useCallback(
    (key: string, open: boolean) => {
      setExpandedVersionKeys((prev) => {
        const next = new Set(prev);
        if (open) {
          if (next.has(key)) return prev;
          next.add(key);
        } else {
          if (!next.has(key)) return prev;
          next.delete(key);
        }
        return next;
      });
    },
    [setExpandedVersionKeys],
  );

  const addVersion = useCallback(() => {
    notifyUserEdit();
    const newVersionKey = generateKey();
    setPackageForm((prev) => {
      const lastVer = prev.versions[prev.versions.length - 1];
      const base = { ...createEmptyVersion(), key: newVersionKey };
      const files =
        lastVer && Array.isArray(lastVer.files) && lastVer.files.length > 0
          ? lastVer.files.map((f) => ({
              ...createEmptyVersionFile(),
              path: f.path || '',
            }))
          : [createEmptyVersionFile()];
      return { ...prev, versions: [...prev.versions, { ...base, files }] };
    });
    setExpandedVersionKeys((prev) => {
      const next = new Set(prev);
      next.add(newVersionKey);
      return next;
    });
  }, [notifyUserEdit, setExpandedVersionKeys, setPackageForm]);

  const applyZipVersionFiles = useCallback(
    (args: {
      mode: 'add' | 'updateLatest';
      versionName: string;
      releaseDate?: string;
      files: Array<Omit<RegisterVersionFile, 'key'>>;
    }) => {
      if (args.files.length === 0) return;
      notifyUserEdit();
      const keyedFiles: RegisterVersionFile[] = args.files.map((f) => ({
        key: generateKey(),
        path: f.path,
        xxh128: f.xxh128.toLowerCase(),
        fileName: f.fileName,
      }));
      const normalizedReleaseDate =
        typeof args.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.releaseDate.trim())
          ? args.releaseDate.trim()
          : '';
      const canUpdateLatest = args.mode === 'updateLatest' && packageForm.versions.length > 0;
      const createdVersion = canUpdateLatest ? null : createEmptyVersion();
      const openKey = canUpdateLatest
        ? packageForm.versions[packageForm.versions.length - 1].key
        : (createdVersion?.key ?? '');

      setPackageForm((prev) => {
        if (args.mode === 'updateLatest' && prev.versions.length > 0) {
          const lastIndex = prev.versions.length - 1;
          const nextVersions = prev.versions.map((ver, idx) =>
            idx === lastIndex
              ? {
                  ...ver,
                  version: args.versionName.trim() || ver.version,
                  releaseDate: normalizedReleaseDate || ver.releaseDate,
                  files: keyedFiles,
                }
              : ver,
          );
          return { ...prev, versions: nextVersions };
        }
        const created = createdVersion ?? createEmptyVersion();
        return {
          ...prev,
          versions: [
            ...prev.versions,
            {
              ...created,
              version: args.versionName.trim(),
              releaseDate: normalizedReleaseDate || created.releaseDate,
              files: keyedFiles,
            },
          ],
        };
      });
      if (openKey) {
        setExpandedVersionKeys((prev) => {
          const next = new Set(prev);
          next.add(openKey);
          return next;
        });
      }
    },
    [notifyUserEdit, packageForm.versions, setExpandedVersionKeys, setPackageForm],
  );

  const updateVersionField = useCallback(
    (key: string, field: string, value: string) => {
      notifyUserEdit();
      setPackageForm((prev) => ({
        ...prev,
        versions: prev.versions.map((ver) => (ver.key === key ? { ...ver, [field]: value } : ver)),
      }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const removeVersion = useCallback(
    (key: string) => {
      notifyUserEdit();
      setPackageForm((prev) => ({ ...prev, versions: prev.versions.filter((ver) => ver.key !== key) }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const addVersionFile = useCallback(
    (versionKey: string) => {
      notifyUserEdit();
      setPackageForm((prev) => ({
        ...prev,
        versions: prev.versions.map((ver) =>
          ver.key === versionKey ? { ...ver, files: [...ver.files, createEmptyVersionFile()] } : ver,
        ),
      }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const updateVersionFile = useCallback(
    (versionKey: string, fileKey: string, field: string, value: string) => {
      notifyUserEdit();
      const nextValue = field === 'xxh128' ? value.trim().toLowerCase() : value;
      setPackageForm((prev) => ({
        ...prev,
        versions: prev.versions.map((ver) =>
          ver.key === versionKey
            ? {
                ...ver,
                files: ver.files.map((file) => (file.key === fileKey ? { ...file, [field]: nextValue } : file)),
              }
            : ver,
        ),
      }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const removeVersionFile = useCallback(
    (versionKey: string, fileKey: string) => {
      notifyUserEdit();
      setPackageForm((prev) => ({
        ...prev,
        versions: prev.versions.map((ver) =>
          ver.key === versionKey ? { ...ver, files: ver.files.filter((file) => file.key !== fileKey) } : ver,
        ),
      }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const chooseFileForHash = useCallback(
    async (versionKey: string, fileKey: string) => {
      try {
        setError('');
        const selection = await tauriDialog.open({
          multiple: false,
          title: t('errors.versionHashPickTitle'),
        });
        const selectedPath = Array.isArray(selection) ? selection[0] : selection;
        if (!selectedPath || typeof selectedPath !== 'string') return;
        const xxh128 = await computeHashFromFile(selectedPath);
        updateVersionFile(versionKey, fileKey, 'xxh128', xxh128);
        updateVersionFile(versionKey, fileKey, 'fileName', basename(selectedPath));
      } catch (err) {
        console.error(err);
        const rawMessage = err instanceof Error ? err.message : t('errors.versionHashFailed');
        const friendly =
          typeof rawMessage === 'string' && TAURI_MODULE_ERROR_RE.test(rawMessage)
            ? t('errors.versionHashUnavailable')
            : rawMessage;
        setError(friendly);
      }
    },
    [setError, t, updateVersionFile],
  );

  // 登録済みの保存先パス ({pluginsDir}/... 等) の実ファイルから xxh128 を一括再計算する
  const recalculateVersionHashes = useCallback(
    async (versionKey: string) => {
      const targetVersion = packageForm.versions.find((ver) => ver.key === versionKey);
      if (!targetVersion || targetVersion.files.length === 0) return;
      const paths = targetVersion.files.map((f) => f.path.trim()).filter(Boolean);
      if (paths.length === 0) return;
      try {
        setError('');
        const hashes = await ipc.hashMacroPaths({ paths });
        let updatedCount = 0;
        const missingPaths: string[] = [];
        for (const file of targetVersion.files) {
          const rawPath = file.path.trim();
          if (!rawPath) continue;
          const foundHash = hashes[rawPath];
          if (typeof foundHash === 'string' && foundHash) {
            updatedCount += 1;
          } else {
            missingPaths.push(rawPath);
          }
        }
        if (updatedCount > 0) {
          notifyUserEdit();
          setPackageForm((prev) => ({
            ...prev,
            versions: prev.versions.map((ver) => {
              if (ver.key !== versionKey) return ver;
              return {
                ...ver,
                files: ver.files.map((file) => {
                  const rawPath = file.path.trim();
                  const foundHash = rawPath ? hashes[rawPath] : null;
                  if (typeof foundHash === 'string' && foundHash) {
                    return { ...file, xxh128: foundHash.toLowerCase(), fileName: basename(rawPath) };
                  }
                  return file;
                }),
              };
            }),
          }));
        }
        if (updatedCount === 0 && missingPaths.length > 0) {
          setError(t('errors.versionHashRecalcNotFound', { paths: missingPaths.slice(0, 3).join(', ') }));
        } else if (missingPaths.length > 0) {
          setError(
            t('errors.versionHashRecalcPartial', {
              count: updatedCount,
              paths: missingPaths.slice(0, 3).join(', '),
            }),
          );
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        setError(t('errors.versionHashRecalcFailed', { detail }));
      }
    },
    [notifyUserEdit, packageForm.versions, setError, setPackageForm, t],
  );

  const openDatePicker = useCallback(
    (key: string) => {
      const input = versionDateRefs.current.get(key);
      if (!input) return;
      const previousScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
      try {
        input.focus({ preventScroll: true });
      } catch {
        input.focus();
      }
      if (input.showPicker) {
        try {
          input.showPicker();
        } catch {
          input.click();
        }
      } else {
        input.click();
      }
      if (typeof window !== 'undefined') {
        window.scrollTo(0, previousScrollY);
      }
    },
    [versionDateRefs],
  );

  return {
    toggleVersionOpen,
    addVersion,
    applyZipVersionFiles,
    updateVersionField,
    removeVersion,
    addVersionFile,
    updateVersionFile,
    removeVersionFile,
    chooseFileForHash,
    recalculateVersionHashes,
    openDatePicker,
  };
}
