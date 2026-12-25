import { useCallback, useRef } from 'react';
import type { Dispatch } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addAviutl2Profile,
  getActiveProfileIdSync,
  getProfileGeneration,
  removeAviutl2Profile,
  switchAviutl2Profile,
  updateAviutl2Profile,
  useAviutl2ProfilesStore,
} from '@/utils/aviutl2Profiles';
import type { CatalogAction, CatalogStorePackage } from '@/utils/catalogStore';
import { detectInstalledVersionsMap, loadInstalledMap, saveInstalledSnapshot } from '@/utils/installed-map';
import type { Aviutl2Profile, Aviutl2ProfilesPayload } from '@/utils/invokeIpc';
import { logError } from '@/utils/logging';
import { toErrorMessage } from '../../model/helpers';

export interface Aviutl2ProfileInput {
  name: string;
  aviutl2Root: string;
  isPortableMode: boolean;
}

interface UseAviutl2ProfilesParams {
  items: CatalogStorePackage[];
  dispatch: Dispatch<CatalogAction>;
  onActiveProfileChanged: (profile: Aviutl2Profile) => void;
  onError: (message: string) => void;
  onSuccess: (message: string) => void;
}

export default function useAviutl2Profiles({
  items,
  dispatch,
  onActiveProfileChanged,
  onError,
  onSuccess,
}: UseAviutl2ProfilesParams) {
  const { t } = useTranslation('settings');
  const { profiles, activeProfileId, loaded, busy, operationCount } = useAviutl2ProfilesStore();
  const detectSeqRef = useRef(0);
  const isBusy = busy || operationCount > 0;

  const refreshDetection = useCallback(
    async (targetProfileId?: string) => {
      const seq = ++detectSeqRef.current;
      const expectedProfileId = String(targetProfileId || getActiveProfileIdSync() || '').trim();
      const expectedGeneration = getProfileGeneration();
      const isCurrent = () => detectSeqRef.current === seq && getProfileGeneration() === expectedGeneration;

      try {
        const nextInstalledMap = await loadInstalledMap(expectedProfileId ? { expectedProfileId } : undefined);
        if (!isCurrent()) return;
        dispatch({ type: 'SET_INSTALLED_MAP', payload: nextInstalledMap });
        if (items.length === 0) return;

        const detected = await detectInstalledVersionsMap(items, expectedProfileId ? { expectedProfileId } : undefined);
        if (!isCurrent()) return;
        dispatch({ type: 'SET_DETECTED_MAP', payload: detected });
        try {
          const snapshot = await saveInstalledSnapshot(
            detected,
            nextInstalledMap,
            expectedProfileId ? { expectedProfileId } : undefined,
          );
          if (!isCurrent()) return;
          dispatch({ type: 'SET_INSTALLED_MAP', payload: snapshot });
        } catch (snapshotError) {
          await logError(`[settings] saveInstalledSnapshot failed: ${toErrorMessage(snapshotError, 'unknown')}`);
        }
      } catch (detectError) {
        // installed map 破損/読込エラーは握りつぶさずエラー表示する
        const message = toErrorMessage(detectError, 'unknown');
        await logError(`[settings] detect after profile change failed: ${message}`);
        if (isCurrent()) {
          onError(message);
        }
      }
    },
    [dispatch, items, onError],
  );

  const runAction = useCallback(
    async (
      action: () => Promise<Aviutl2ProfilesPayload>,
      successMessage: string,
      syncActiveProfile: boolean,
    ): Promise<boolean> => {
      if (isBusy) return false;
      onError('');
      try {
        const payload = await action();
        if (syncActiveProfile) {
          const active = payload.profiles.find((profile) => profile.id === payload.activeProfileId);
          if (active) onActiveProfileChanged(active);
          await refreshDetection(payload.activeProfileId);
        }
        onSuccess(successMessage);
        return true;
      } catch (error) {
        onError(toErrorMessage(error, t('errors.saveFailed')));
        return false;
      }
    },
    [isBusy, onActiveProfileChanged, onError, onSuccess, refreshDetection, t],
  );

  const switchProfile = useCallback(
    (id: string): Promise<boolean> => {
      if (!id || id === activeProfileId || isBusy) return Promise.resolve(false);
      const name = profiles.find((profile) => profile.id === id)?.name || '';
      return runAction(() => switchAviutl2Profile(id), t('environments.messages.switched', { name }), true);
    },
    [activeProfileId, isBusy, profiles, runAction, t],
  );

  const addProfile = useCallback(
    (input: Aviutl2ProfileInput) => runAction(() => addAviutl2Profile(input), t('environments.messages.added'), false),
    [runAction, t],
  );

  const updateProfile = useCallback(
    (id: string, input: Aviutl2ProfileInput) => {
      const isActive = id === activeProfileId;
      return runAction(() => updateAviutl2Profile(id, input), t('environments.messages.updated'), isActive);
    },
    [activeProfileId, runAction, t],
  );

  const removeProfile = useCallback(
    (id: string) => runAction(() => removeAviutl2Profile(id), t('environments.messages.removed'), false),
    [runAction, t],
  );

  return {
    profiles,
    activeProfileId,
    loaded,
    busy: isBusy,
    switchProfile,
    addProfile,
    updateProfile,
    removeProfile,
  };
}
