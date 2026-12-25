import { useCallback, useEffect, useState } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { useTranslation } from 'react-i18next';
import {
  acquireProfileOperationSession,
  useAviutl2ProfilesStore,
  type ProfileOperationSession,
} from '@/utils/aviutl2Profiles';
import {
  loadBootstrapCatalog,
  prepareCatalog,
  resolveGithubCommitSha,
  type CatalogBootstrapLoadResult,
} from '@/utils/catalogClient';
import { buildCatalogBootstrapPackages, type CatalogBootstrapPackage } from '@/utils/catalogBootstrapModel';
import {
  getConfiguredCatalogSource,
  markCatalogSourceApplied,
  resolveCatalogSource,
  resolveCatalogSourceDraft,
  toCatalogSourceDraft,
  withCatalogSourceCommit,
  type CatalogSourceDraft,
  type ResolvedCatalogSource,
} from '@/utils/catalogSource';
import { useCatalogDispatch } from '@/utils/catalogStore';
import type { DetectResultMap } from '@/utils/detectResult';
import { detectInstalledVersionsMap, loadInstalledMap, saveInstalledSnapshot } from '@/utils/installed-map';
import { updateAppSettings } from '@/utils/appSettings';
import { logError } from '@/utils/logging';
import { toErrorMessage } from '../../model/helpers';

export interface StagedCatalogSource {
  requestSourceId: string;
  publish: () => Promise<void>;
  source: ResolvedCatalogSource;
  result: CatalogBootstrapLoadResult;
  items: CatalogBootstrapPackage[];
  profileId: string;
}

export interface CatalogSourceSettingsController {
  currentSource: ResolvedCatalogSource | null;
  draft: CatalogSourceDraft;
  catalogInfo: CatalogBootstrapLoadResult | null;
  staged: StagedCatalogSource | null;
  busy: boolean;
  disabled: boolean;
  error: string;
  status: string;
  updateDraft: (patch: Partial<CatalogSourceDraft>) => void;
  onTest: () => Promise<void>;
  onApply: () => Promise<void>;
  onUseOfficial: () => Promise<void>;
  onPickLocalIndex: () => Promise<void>;
}

async function stageCatalogSource(
  source: ResolvedCatalogSource,
  session: ProfileOperationSession,
  setupError: (ids: string) => string,
): Promise<StagedCatalogSource> {
  const pinnedSource =
    source.kind === 'github' ? withCatalogSourceCommit(source, await resolveGithubCommitSha(source, 10000)) : source;
  const { result, missingSetupIds, publish } = await prepareCatalog(pinnedSource, 'validate');
  if (missingSetupIds.length) throw new Error(setupError(missingSetupIds.join(', ')));
  const items = buildCatalogBootstrapPackages(result);
  await detectInstalledVersionsMap(items, { expectedProfileId: session.profileId });
  await loadInstalledMap({ expectedProfileId: session.profileId });
  return {
    requestSourceId: source.sourceId,
    publish,
    source: pinnedSource,
    result,
    items,
    profileId: session.profileId,
  };
}

export default function useCatalogSourceSettings(): CatalogSourceSettingsController {
  const { t } = useTranslation('settings');
  const dispatch = useCatalogDispatch();
  const { operationCount } = useAviutl2ProfilesStore();
  const [currentSource, setCurrentSource] = useState<ResolvedCatalogSource | null>(null);
  const [draft, setDraft] = useState<CatalogSourceDraft>({
    kind: 'official',
    repository: 'Neosku/aviutl2-catalog-data',
    ref: 'main',
    localIndexPath: '',
  });
  const [catalogInfo, setCatalogInfo] = useState<CatalogBootstrapLoadResult | null>(null);
  const [staged, setStaged] = useState<StagedCatalogSource | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let source: ResolvedCatalogSource;
      try {
        source = await getConfiguredCatalogSource();
        if (cancelled) return;
        setCurrentSource(source);
        setDraft(toCatalogSourceDraft(source));
      } catch (sourceError) {
        if (!cancelled) setError(toErrorMessage(sourceError, t('catalogSource.errors.loadFailed')));
        return;
      }
      try {
        const result = await loadBootstrapCatalog({ source, timeoutMs: 10000 });
        if (cancelled) return;
        setCatalogInfo(result);
      } catch (loadError) {
        if (!cancelled) setError(toErrorMessage(loadError, t('catalogSource.errors.loadFailed')));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [t]);

  const updateDraft = useCallback((patch: Partial<CatalogSourceDraft>) => {
    setDraft((previous) => ({ ...previous, ...patch }));
    setStaged(null);
    setError('');
    setStatus('');
  }, []);

  const runStaging = useCallback(
    async (source: ResolvedCatalogSource): Promise<StagedCatalogSource> => {
      const session = await acquireProfileOperationSession();
      try {
        return await stageCatalogSource(source, session, (ids) => t('catalogSource.errors.setupMissing', { ids }));
      } finally {
        await session.release();
      }
    },
    [t],
  );

  const onTest = useCallback(async () => {
    if (busy || operationCount > 0) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const source = resolveCatalogSourceDraft(draft);
      const nextStaged = await runStaging(source);
      setStaged(nextStaged);
      setStatus(t('catalogSource.status.validated', { count: nextStaged.items.length }));
    } catch (testError) {
      setStaged(null);
      setError(toErrorMessage(testError, t('catalogSource.errors.validationFailed')));
    } finally {
      setBusy(false);
    }
  }, [busy, draft, operationCount, runStaging, t]);

  const applySource = useCallback(
    async (source: ResolvedCatalogSource) => {
      if (busy || operationCount > 0) return;
      if (source.kind === 'github' && source.sourceId !== currentSource?.sourceId) {
        const trusted = await tauriDialog.confirm(
          t('catalogSource.trust.message', { source: `${source.repository}@${source.ref}` }),
          { title: t('catalogSource.trust.title'), kind: 'warning' },
        );
        if (!trusted) return;
      }

      setBusy(true);
      setError('');
      setStatus('');
      let session: ProfileOperationSession | null = null;
      let settingsSaved = false;
      let previousInstalledMap: Record<string, string> = {};
      let stagedForApply: StagedCatalogSource | null = null;
      let detectedForApply: DetectResultMap | null = null;
      const publish = async (
        next: StagedCatalogSource,
        detected: DetectResultMap,
        installedMap: Record<string, string>,
      ) => {
        const persisted = next.publish();
        markCatalogSourceApplied(next.source.sourceId);
        dispatch({ type: 'SET_ITEMS', payload: next.items });
        dispatch({
          type: 'SET_CATALOG_INFO',
          payload: {
            source: next.source,
            cacheSource: next.result.cacheSource,
            fetchedAt: next.result.fetchedAt,
          },
        });
        dispatch({ type: 'SET_DETECTED_MAP', payload: detected });
        dispatch({ type: 'SET_INSTALLED_MAP', payload: installedMap });
        dispatch({ type: 'SET_ERROR', payload: null });
        setCurrentSource(next.source);
        setDraft(toCatalogSourceDraft(next.source));
        setCatalogInfo(next.result);
        setStaged(null);
        await persisted;
      };
      try {
        const nextStaged = staged?.requestSourceId === source.sourceId ? staged : await runStaging(source);
        stagedForApply = nextStaged;
        source = nextStaged.source;
        session = await acquireProfileOperationSession();
        if (nextStaged.profileId !== session.profileId) {
          throw new Error(t('catalogSource.errors.revalidate'));
        }
        const detected = await detectInstalledVersionsMap(nextStaged.items, {
          expectedProfileId: session.profileId,
        });
        detectedForApply = detected;
        previousInstalledMap = await loadInstalledMap({ expectedProfileId: session.profileId });
        await updateAppSettings({
          catalogSourceKind: source.kind,
          catalogRepository: source.repository,
          catalogRef: source.ref,
          catalogLocalIndexPath: source.localIndexPath,
          catalogCommitSha: source.commitSha,
          operationLockToken: session.token,
        });
        settingsSaved = true;

        const installedMap = await saveInstalledSnapshot(detected, previousInstalledMap, {
          expectedProfileId: session.profileId,
        });
        await publish(nextStaged, detected, installedMap);
        setStatus(t('catalogSource.status.applied', { count: nextStaged.items.length }));
      } catch (applyError) {
        if (settingsSaved && session && currentSource) {
          try {
            await updateAppSettings({
              catalogSourceKind: currentSource.kind,
              catalogRepository: currentSource.repository,
              catalogRef: currentSource.ref,
              catalogLocalIndexPath: currentSource.localIndexPath,
              catalogCommitSha: currentSource.commitSha,
              operationLockToken: session.token,
            });
          } catch (rollbackError) {
            await logError(`[catalog-source] settings rollback failed: ${toErrorMessage(rollbackError, 'unknown')}`);
            if (stagedForApply && detectedForApply) {
              await publish(stagedForApply, detectedForApply, previousInstalledMap);
              setError(t('catalogSource.errors.rollbackFailed'));
              return;
            }
          }
        } else if (settingsSaved && stagedForApply && detectedForApply) {
          await publish(stagedForApply, detectedForApply, previousInstalledMap);
        }
        setError(toErrorMessage(applyError, t('catalogSource.errors.applyFailed')));
        await logError(`[catalog-source] apply failed: ${toErrorMessage(applyError, 'unknown')}`);
      } finally {
        try {
          if (session) await session.release();
        } finally {
          setBusy(false);
        }
      }
    },
    [busy, currentSource, dispatch, operationCount, runStaging, staged, t],
  );

  const onApply = useCallback(async () => {
    try {
      await applySource(resolveCatalogSourceDraft(draft));
    } catch (sourceError) {
      setError(toErrorMessage(sourceError, t('catalogSource.errors.applyFailed')));
    }
  }, [applySource, draft, t]);

  const onUseOfficial = useCallback(async () => {
    try {
      await applySource(resolveCatalogSource({ catalog_source_kind: 'official' }));
    } catch (sourceError) {
      setError(toErrorMessage(sourceError, t('catalogSource.errors.applyFailed')));
    }
  }, [applySource, t]);

  const onPickLocalIndex = useCallback(async () => {
    try {
      const selected = await tauriDialog.open({
        directory: false,
        multiple: false,
        title: t('catalogSource.local.dialogTitle'),
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path === 'string' && path.trim()) updateDraft({ localIndexPath: path });
    } catch (pickError) {
      setError(toErrorMessage(pickError, t('errors.filePickFailed')));
    }
  }, [t, updateDraft]);

  return {
    currentSource,
    draft,
    catalogInfo,
    staged,
    busy,
    disabled: busy || operationCount > 0,
    error,
    status,
    updateDraft,
    onTest,
    onApply,
    onUseOfficial,
    onPickLocalIndex,
  };
}
