import { useCallback, useEffect, useRef, useState } from 'react';
import * as tauriCore from '@tauri-apps/api/core';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import * as tauriProcess from '@tauri-apps/plugin-process';
import * as tauriUpdater from '@tauri-apps/plugin-updater';
import { useTranslation } from 'react-i18next';
import { logError } from '@/utils/logging';

export interface UseUpdatePromptOptions {
  autoCheck?: boolean;
  /** 自動/手動確認の単一実行を検証するテスト用。 */
  autoCheckInDevelopment?: boolean;
}

export interface UpdatePromptInstallable {
  downloadAndInstall: () => Promise<void>;
}

interface UpdateCheckResult extends UpdatePromptInstallable {
  available?: boolean;
  version?: string;
  body?: string;
  notes?: string;
  pubDate?: string;
  publishDate?: string;
  publishedAt?: string;
  releaseDate?: string;
  date?: string;
}

export interface UpdatePromptInfo {
  update: UpdatePromptInstallable;
  version: string;
  notes: string;
  publishedOn: string;
}

export type AppUpdateCheckStatus = 'idle' | 'checking' | 'upToDate' | 'error';

export interface UseUpdatePromptResult {
  updateInfo: UpdatePromptInfo | null;
  updateBusy: boolean;
  updateError: string;
  checkStatus: AppUpdateCheckStatus;
  checkError: string;
  checkNow: () => Promise<void>;
  dismissUpdate: () => void;
  confirmUpdate: () => Promise<void>;
}

type UpdateDialogTranslationKey =
  | 'updateDialog.appliedMessage'
  | 'updateDialog.checkFailed'
  | 'updateDialog.eyebrow'
  | 'updateDialog.unsupported'
  | 'updateDialog.failed';
type UpdateDialogTranslator = (key: UpdateDialogTranslationKey) => string;

function toErrorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? 'unknown');
}

function toCleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function resolvePublishedOn(update: UpdateCheckResult | null | undefined): string {
  if (!update || typeof update !== 'object') return '';
  const candidates = [update.pubDate, update.publishDate, update.publishedAt, update.releaseDate, update.date];
  return candidates.map(toCleanString).find(Boolean) || '';
}

async function notifyUpdateApplied(t: UpdateDialogTranslator): Promise<void> {
  try {
    await tauriProcess.relaunch();
  } catch {
    try {
      await tauriDialog.message(t('updateDialog.appliedMessage'), {
        title: t('updateDialog.eyebrow'),
        kind: 'info',
      });
    } catch {}
  }
}

export function useUpdatePrompt(options: UseUpdatePromptOptions = {}): UseUpdatePromptResult {
  const { autoCheck = true, autoCheckInDevelopment = false } = options;
  const { t } = useTranslation('common');
  const [updateInfo, setUpdateInfo] = useState<UpdatePromptInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState('');
  const [checkStatus, setCheckStatus] = useState<AppUpdateCheckStatus>('idle');
  const [checkError, setCheckError] = useState('');
  const mountedRef = useRef(true);
  const checkPromiseRef = useRef<Promise<void> | null>(null);
  const manualCheckRequestedRef = useRef(false);
  const updateBusyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runCheck = useCallback(
    (manual: boolean): Promise<void> => {
      if (updateBusyRef.current) return Promise.resolve();
      if (manual) manualCheckRequestedRef.current = true;
      if (checkPromiseRef.current) return checkPromiseRef.current;

      if (mountedRef.current) {
        setCheckStatus('checking');
        setCheckError('');
      }
      const promise = (async () => {
        try {
          if (!tauriCore.isTauri()) throw new Error('Tauri Updater is unavailable in a web-only environment');
          const update = await tauriUpdater.check();
          if (!mountedRef.current) return;
          const showManualResult = manualCheckRequestedRef.current;
          setCheckError('');
          if (update) {
            setUpdateInfo({
              update,
              version: toCleanString(update.version),
              notes: toCleanString(update.body),
              publishedOn: resolvePublishedOn(update),
            });
            setUpdateError('');
            setCheckStatus('idle');
          } else {
            setUpdateInfo(null);
            setCheckStatus(showManualResult ? 'upToDate' : 'idle');
          }
        } catch (error) {
          await logError(`[updater] check failed: ${toErrorText(error)}`);
          if (!mountedRef.current) return;
          const showManualResult = manualCheckRequestedRef.current;
          setCheckStatus(showManualResult ? 'error' : 'idle');
          setCheckError(
            showManualResult ? t(!tauriCore.isTauri() ? 'updateDialog.unsupported' : 'updateDialog.checkFailed') : '',
          );
        } finally {
          checkPromiseRef.current = null;
          manualCheckRequestedRef.current = false;
        }
      })();
      checkPromiseRef.current = promise;
      return promise;
    },
    [t],
  );

  const checkNow = useCallback(() => runCheck(true), [runCheck]);

  useEffect(() => {
    if (!autoCheck || (import.meta.env.DEV && !autoCheckInDevelopment)) return;
    void runCheck(false);
  }, [autoCheck, autoCheckInDevelopment, runCheck]);

  const dismissUpdate = useCallback(() => {
    if (updateBusyRef.current) return;
    setUpdateInfo(null);
    setUpdateError('');
    setCheckStatus('idle');
    setCheckError('');
  }, []);

  const confirmUpdate = useCallback(async () => {
    if (!updateInfo?.update || updateBusyRef.current) return;
    updateBusyRef.current = true;
    if (mountedRef.current) {
      setUpdateBusy(true);
      setUpdateError('');
    }
    try {
      await updateInfo.update.downloadAndInstall();
      await notifyUpdateApplied(t);
      if (mountedRef.current) setUpdateInfo(null);
    } catch (error) {
      if (mountedRef.current) setUpdateError(t('updateDialog.failed'));
      await logError(`[updater] download/install failed: ${toErrorText(error)}`);
    } finally {
      updateBusyRef.current = false;
      if (mountedRef.current) setUpdateBusy(false);
    }
  }, [t, updateInfo]);

  return {
    updateInfo,
    updateBusy,
    updateError,
    checkStatus,
    checkError,
    checkNow,
    dismissUpdate,
    confirmUpdate,
  };
}
