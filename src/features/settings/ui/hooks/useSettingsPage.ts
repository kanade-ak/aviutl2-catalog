import { type ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { useTranslation } from 'react-i18next';
import { changeUiLocale, getCurrentUiLocale, normalizeUiLocale } from '@/i18n';
import { DEFAULT_APP_THEME, updateAppSettings } from '@/utils/appSettings';
import {
  acquireProfileOperationSession,
  reloadAviutl2Profiles,
  useAviutl2ProfilesStore,
  type ProfileOperationSession,
} from '@/utils/aviutl2Profiles';
import { buildCatalogBootstrapPackages } from '@/utils/catalogBootstrapModel';
import { loadBootstrapCatalog } from '@/utils/catalogClient';
import { assertCatalogSourceGeneration, getCatalogSourceGeneration } from '@/utils/catalogSource';
import { useCatalog, useCatalogDispatch } from '@/utils/catalogStore';
import { ipc } from '@/utils/invokeIpc';
import { detectInstalledVersionsMap, loadInstalledMap, saveInstalledSnapshot } from '@/utils/installed-map';
import { refreshInstalledVersionsForActiveProfile } from '@/utils/installedSync';
import { logError } from '@/utils/logging';
import { resetPackageStateLocalState } from '@/utils/package-state';
import { usePortableDataDirCheck } from '@/utils/usePortableDataDirCheck';
import { applyTheme, toErrorMessage } from '../../model/helpers';
import type { SettingsFormState } from '../../model/types';
import useSettingsDataManagement from './useSettingsDataManagement';
import useSettingsInitialization from './useSettingsInitialization';
import useSidebarSettingsSection from './useSidebarSettingsSection';

async function logSettingsError(message: string, error: unknown): Promise<void> {
  try {
    await logError(`[settings] ${message}: ${toErrorMessage(error, 'unknown')}`);
  } catch {}
}

function normalizeSettingsFormForSave(form: SettingsFormState, aviutl2Root: string): SettingsFormState {
  return {
    ...form,
    aviutl2Root,
  };
}

export default function useSettingsPage() {
  const { t, i18n } = useTranslation('settings');
  const { items } = useCatalog();
  const dispatch = useCatalogDispatch();
  const { activeProfileId, profiles } = useAviutl2ProfilesStore();

  const [form, setForm] = useState<SettingsFormState>({
    aviutl2Root: '',
    isPortableMode: false,
    theme: DEFAULT_APP_THEME,
    locale: getCurrentUiLocale(i18n),
    packageStateOptOut: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [appVersion, setAppVersion] = useState('');
  const [initialized, setInitialized] = useState(false);
  const [initialPackageStateOptOut, setInitialPackageStateOptOut] = useState(false);
  const savedSnapshotRef = useRef('');
  const previousSavedFormRef = useRef<SettingsFormState | null>(null);
  const successTimerRef = useRef<number | null>(null);
  // 自動保存の直列化と世代管理で古い保存結果が新しい編集を上書きするのを防ぐ
  const formGenerationRef = useRef(0);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSaveCountRef = useRef(0);

  const updateUserForm = useCallback((updater: (prev: SettingsFormState) => SettingsFormState) => {
    formGenerationRef.current += 1;
    setForm(updater);
  }, []);

  useEffect(() => {
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  // サイドバー等からアクティブ環境が切り替わったときにフォームと基準スナップショットを同期する
  useEffect(() => {
    if (!initialized || !activeProfileId) return;
    const active = profiles.find((profile) => profile.id === activeProfileId);
    if (!active) return;
    setForm((prev) => {
      if (prev.aviutl2Root === active.aviutl2Root && prev.isPortableMode === Boolean(active.isPortableMode)) {
        return prev;
      }
      formGenerationRef.current += 1;
      const next: SettingsFormState = {
        ...prev,
        aviutl2Root: active.aviutl2Root,
        isPortableMode: Boolean(active.isPortableMode),
      };
      previousSavedFormRef.current = next;
      savedSnapshotRef.current = JSON.stringify(next);
      return next;
    });
  }, [activeProfileId, initialized, profiles]);

  useSettingsInitialization({
    setForm,
    setInitialPackageStateOptOut,
    setAppVersion,
    setError,
    setInitialized,
  });

  const { syncBusy, syncStatus, onExport, onImport } = useSettingsDataManagement({
    catalogItems: items,
    dispatch,
    setError,
  });

  const sidebarSection = useSidebarSettingsSection({
    setError: useCallback((message: string) => setError(message), []),
  });

  const onAviutl2RootChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const { value } = event.target;
      updateUserForm((prev) => ({ ...prev, aviutl2Root: value }));
    },
    [updateUserForm],
  );

  const onPortableToggle = useCallback(
    (next: boolean) => {
      updateUserForm((prev) => ({ ...prev, isPortableMode: Boolean(next) }));
    },
    [updateUserForm],
  );

  const onLocaleChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const { value } = event.target;
      updateUserForm((prev) => ({ ...prev, locale: normalizeUiLocale(value) }));
    },
    [updateUserForm],
  );

  const onPackageStateEnabledToggle = useCallback(
    (nextEnabled: boolean) => {
      updateUserForm((prev) => ({ ...prev, packageStateOptOut: !nextEnabled }));
    },
    [updateUserForm],
  );

  const onToggleTheme = useCallback(() => {
    updateUserForm((prev) => {
      const nextTheme = prev.theme === 'lightmode' ? 'darkmode' : 'lightmode';
      applyTheme(nextTheme);
      return { ...prev, theme: nextTheme };
    });
  }, [updateUserForm]);

  const onPickAviutl2Root = useCallback(async () => {
    try {
      const selected = await tauriDialog.open({
        directory: true,
        multiple: false,
        title: t('app.aviutl2Root.dialogTitle'),
      });
      const pathValue = Array.isArray(selected) ? selected[0] : selected;
      if (typeof pathValue !== 'string' || !pathValue.trim()) return;
      const detectedPortable = await ipc.hasAviutl2PortableDataDir({ root: pathValue }).catch(() => false);
      updateUserForm((prev) => ({
        ...prev,
        aviutl2Root: pathValue,
        isPortableMode: detectedPortable ? true : prev.isPortableMode,
      }));
    } catch {
      setError(t('errors.directoryPickFailed'));
    }
  }, [t, updateUserForm]);

  const reloadCatalog = useCallback(async () => {
    const catalogGeneration = getCatalogSourceGeneration();
    let session: ProfileOperationSession | null = null;
    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });
    try {
      session = await acquireProfileOperationSession(undefined, catalogGeneration);
      const expectedProfileId = session.profileId;
      const catalog = await loadBootstrapCatalog({
        requestedLocale: i18n.resolvedLanguage || i18n.language,
        timeoutMs: 10000,
      });
      assertCatalogSourceGeneration(catalogGeneration);
      const catalogItems = buildCatalogBootstrapPackages(catalog);
      const detected = await detectInstalledVersionsMap(
        catalogItems,
        expectedProfileId ? { expectedProfileId } : undefined,
      );
      const existingMap = await loadInstalledMap(expectedProfileId ? { expectedProfileId } : undefined);
      const snapshot = await saveInstalledSnapshot(
        detected,
        existingMap,
        expectedProfileId ? { expectedProfileId } : undefined,
      );
      assertCatalogSourceGeneration(catalogGeneration);
      dispatch({ type: 'SET_ITEMS', payload: catalogItems });
      dispatch({ type: 'SET_DETECTED_MAP', payload: detected });
      dispatch({ type: 'SET_INSTALLED_MAP', payload: snapshot });
    } catch (reloadError) {
      dispatch({ type: 'SET_ERROR', payload: toErrorMessage(reloadError, t('errors.catalogReloadFailed')) });
      throw reloadError;
    } finally {
      try {
        if (session) await session.release();
      } finally {
        dispatch({ type: 'SET_LOADING', payload: false });
      }
    }
  }, [dispatch, i18n.language, i18n.resolvedLanguage, t]);

  const refreshInstalledVersions = useCallback(
    async (catalogItems = items) => {
      await refreshInstalledVersionsForActiveProfile(catalogItems, dispatch);
    },
    [dispatch, items],
  );

  const persistForm = useCallback(async (nextForm: SettingsFormState) => {
    await updateAppSettings({
      aviutl2Root: nextForm.aviutl2Root,
      isPortableMode: nextForm.isPortableMode,
      theme: nextForm.theme,
      locale: nextForm.locale,
      packageStateOptOut: nextForm.packageStateOptOut,
    });
  }, []);

  const executeSave = useCallback(
    async (targetForm: SettingsFormState, targetGeneration: number) => {
      if (formGenerationRef.current !== targetGeneration) return;
      pendingSaveCountRef.current += 1;
      setSaving(true);
      setError('');
      setSuccess('');
      try {
        const resolved = await ipc.resolveAviutl2Root({ raw: String(targetForm.aviutl2Root || '') });
        // 解決待ちの間に新しい編集が発生していたら古い世代の保存を破棄する
        if (formGenerationRef.current !== targetGeneration) return;
        const aviutl2Root = String(resolved || '').trim();
        if (!aviutl2Root) throw new Error(t('errors.aviutl2Required'));
        const nextForm = normalizeSettingsFormForSave(targetForm, aviutl2Root);
        await persistForm(nextForm);
        await reloadAviutl2Profiles();

        const previousForm = previousSavedFormRef.current;
        const localeChanged = previousForm !== null && previousForm.locale !== nextForm.locale;
        const installLocationChanged =
          previousForm !== null &&
          (previousForm.aviutl2Root !== nextForm.aviutl2Root ||
            previousForm.isPortableMode !== nextForm.isPortableMode);

        if (localeChanged) {
          try {
            await changeUiLocale(nextForm.locale);
          } catch (languageError) {
            setError(t('errors.languageApplyFailed'));
            await logSettingsError('changeLanguage failed', languageError);
          }
        }

        applyTheme(nextForm.theme);
        const nextOptOut = Boolean(nextForm.packageStateOptOut);
        if (!initialPackageStateOptOut && nextOptOut) {
          await resetPackageStateLocalState();
        }
        setInitialPackageStateOptOut(nextOptOut);

        if (localeChanged) {
          try {
            await reloadCatalog();
          } catch (refreshError) {
            if (formGenerationRef.current === targetGeneration) {
              setError(toErrorMessage(refreshError, t('errors.catalogReloadFailed')));
            }
            await logSettingsError('reload catalog failed', refreshError);
            throw refreshError;
          }
        } else if (installLocationChanged) {
          try {
            await refreshInstalledVersions();
          } catch (refreshError) {
            await logSettingsError('refresh installed versions failed', refreshError);
          }
        }

        previousSavedFormRef.current = nextForm;
        savedSnapshotRef.current = JSON.stringify(nextForm);

        // 保存中に後続の編集が起きていた場合は setForm で古い値へ戻さない
        if (formGenerationRef.current === targetGeneration) {
          if (JSON.stringify(targetForm) !== savedSnapshotRef.current) {
            setForm(nextForm);
          }
          setSuccess(i18n.getFixedT(nextForm.locale, 'settings')('messages.autoSaveSuccess'));
          if (successTimerRef.current !== null) {
            window.clearTimeout(successTimerRef.current);
          }
          successTimerRef.current = window.setTimeout(() => {
            setSuccess('');
            successTimerRef.current = null;
          }, 3000);
        }
      } catch (saveError) {
        if (formGenerationRef.current === targetGeneration) {
          setError(toErrorMessage(saveError, t('errors.saveFailed')));
        }
        await logSettingsError('save failed', saveError);
      } finally {
        pendingSaveCountRef.current = Math.max(0, pendingSaveCountRef.current - 1);
        if (pendingSaveCountRef.current === 0) {
          setSaving(false);
        }
      }
    },
    [dispatch, i18n, initialPackageStateOptOut, persistForm, refreshInstalledVersions, reloadCatalog, t],
  );

  const enqueueSaveForm = useCallback(
    (targetForm: SettingsFormState, targetGeneration: number) => {
      saveChainRef.current = saveChainRef.current
        .catch(() => undefined)
        .then(() => executeSave(targetForm, targetGeneration));
    },
    [executeSave],
  );

  useEffect(() => {
    if (!initialized) return;

    const snapshot = JSON.stringify(form);
    if (!savedSnapshotRef.current) {
      savedSnapshotRef.current = snapshot;
      previousSavedFormRef.current = form;
      return;
    }
    if (snapshot === savedSnapshotRef.current) return;

    const capturedForm = form;
    const capturedGeneration = formGenerationRef.current;
    const timer = window.setTimeout(() => {
      enqueueSaveForm(capturedForm, capturedGeneration);
    }, 600);

    return () => window.clearTimeout(timer);
  }, [enqueueSaveForm, form, initialized]);

  const packageStateEnabled = !form.packageStateOptOut;
  const hasPortableDataDir = usePortableDataDirCheck(form.aviutl2Root);
  const portableModeMismatch = hasPortableDataDir && !form.isPortableMode;

  return {
    form,
    saving,
    error,
    success,
    appVersion,
    syncBusy,
    syncStatus,
    packageStateEnabled,
    portableModeMismatch,
    onAviutl2RootChange,
    onLocaleChange,
    onPortableToggle,
    onPackageStateEnabledToggle,
    onToggleTheme,
    onPickAviutl2Root,
    onExport,
    onImport,
    sidebarSection,
  };
}
