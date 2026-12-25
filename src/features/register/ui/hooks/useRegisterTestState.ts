/**
 * インストール／削除テストの進行状態を管理する hook
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { useTranslation } from 'react-i18next';
import { getActiveProfileIdSync } from '@/utils/aviutl2Profiles';
import { getCatalogSourceGeneration } from '@/utils/catalogSource';
import { getDetectedVersion, isDetectedResult } from '@/utils/detectResult';
import { detectInstalledVersionsMap } from '@/utils/installed-map';
import { runInstallerForItem, runUninstallerForItem } from '@/utils/installer';
import {
  cleanupRegisterTestSandbox,
  createRegisterTestSandbox,
  expandMacros,
  type RegisterTestSandbox,
} from '@/utils/installer/macros';
import {
  buildInstallerTestItem,
  getInstallerVersionTestWarning,
  validateInstallerForTest,
  validateUninstallerForTest,
} from '../../model/form';
import { computeRegisterRelevantHash, resolveRegisterCatalogRelevantHash } from '../../model/registerTestRequirement';
import type { RegisterCatalogItem, RegisterPackageForm } from '../../model/types';
import type { InstallerTestItem, InstallerTestProgress, RegisterTestOperation } from '../types';

interface UseRegisterTestStateArgs {
  packageForm: RegisterPackageForm;
  selectedPackageId: string;
  activeDraftId: string;
  catalogItems: RegisterCatalogItem[];
  flushDraftBeforeTest?: (forceSave?: boolean) => void;
  onTestPassed?: (kind: 'installer' | 'uninstaller', testedHash: string) => void;
}

type RegisterTestOperationPayload = Omit<RegisterTestOperation, 'key'>;

function toOptionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text ? text : undefined;
}

function normalizeOperationKind(value: unknown): RegisterTestOperation['kind'] {
  switch (value) {
    case 'download':
    case 'extract':
    case 'extractSfx':
    case 'copy':
    case 'delete':
    case 'run':
    case 'error':
      return value;
    default:
      return 'error';
  }
}

function normalizeOperationStatus(
  value: unknown,
  kind: RegisterTestOperation['kind'],
): RegisterTestOperation['status'] {
  switch (value) {
    case 'done':
    case 'skip':
    case 'error':
      return value;
    default:
      return kind === 'error' ? 'error' : 'done';
  }
}

function normalizeOperation(
  value: Partial<RegisterTestOperationPayload> | null | undefined,
): RegisterTestOperationPayload {
  const kind = normalizeOperationKind(value?.kind);
  return {
    kind,
    status: normalizeOperationStatus(value?.status, kind),
    summary: typeof value?.summary === 'string' ? value.summary : '',
    detail: typeof value?.detail === 'string' ? value.detail : '',
    fromPath: toOptionalText(value?.fromPath),
    toPath: toOptionalText(value?.toPath),
    targetPath: toOptionalText(value?.targetPath),
  };
}

export default function useRegisterTestState({
  packageForm,
  selectedPackageId,
  activeDraftId,
  catalogItems,
  flushDraftBeforeTest,
  onTestPassed,
}: UseRegisterTestStateArgs) {
  const { t } = useTranslation(['register', 'common']);
  const [installerTestRunning, setInstallerTestRunning] = useState(false);
  const [installerTestProgress, setInstallerTestProgress] = useState<InstallerTestProgress | null>(null);
  const [installerTestError, setInstallerTestError] = useState('');
  const [installerTestDetectedVersion, setInstallerTestDetectedVersion] = useState('');
  const [installerTestOperations, setInstallerTestOperations] = useState<RegisterTestOperation[]>([]);
  const [uninstallerTestRunning, setUninstallerTestRunning] = useState(false);
  const [uninstallerTestError, setUninstallerTestError] = useState('');
  const [uninstallerTestDone, setUninstallerTestDone] = useState(false);
  const [uninstallerTestOperations, setUninstallerTestOperations] = useState<RegisterTestOperation[]>([]);
  const installerTestTokenRef = useRef(0);
  const uninstallerTestTokenRef = useRef(0);
  const testBusyRef = useRef(false);
  const installerOperationSeqRef = useRef(0);
  const uninstallerOperationSeqRef = useRef(0);
  const latestRelevantHashRef = useRef('');
  const sandboxRef = useRef<{ sandbox: RegisterTestSandbox; relevantHash: string } | null>(null);

  const disposeSandbox = useCallback(async () => {
    const active = sandboxRef.current;
    sandboxRef.current = null;
    if (active) {
      await cleanupRegisterTestSandbox(active.sandbox.rootDir);
    }
  }, []);

  useEffect(() => {
    return () => {
      const active = sandboxRef.current;
      sandboxRef.current = null;
      if (active) {
        void cleanupRegisterTestSandbox(active.sandbox.rootDir);
      }
    };
  }, []);

  const pushInstallerOperation = useCallback((operation: Partial<RegisterTestOperationPayload> | null | undefined) => {
    const normalized = normalizeOperation(operation);
    setInstallerTestOperations((prev) => [
      ...prev,
      {
        ...normalized,
        key: `installer-${installerOperationSeqRef.current++}`,
      },
    ]);
  }, []);

  const pushUninstallerOperation = useCallback(
    (operation: Partial<RegisterTestOperationPayload> | null | undefined) => {
      const normalized = normalizeOperation(operation);
      setUninstallerTestOperations((prev) => [
        ...prev,
        {
          ...normalized,
          key: `uninstall-${uninstallerOperationSeqRef.current++}`,
        },
      ]);
    },
    [],
  );

  const currentRelevantHash = useMemo(() => computeRegisterRelevantHash(packageForm), [packageForm]);
  latestRelevantHashRef.current = currentRelevantHash;

  const effectiveCatalogId = packageForm.id.trim() || selectedPackageId.trim();
  const catalogRelevantHash = useMemo(
    () => resolveRegisterCatalogRelevantHash(catalogItems, effectiveCatalogId),
    [catalogItems, effectiveCatalogId],
  );
  const testsRequired = useMemo(
    () => !catalogRelevantHash || catalogRelevantHash !== currentRelevantHash,
    [catalogRelevantHash, currentRelevantHash],
  );

  const installerTestValidation = useMemo(
    () => validateInstallerForTest(packageForm) || getInstallerVersionTestWarning(packageForm),
    [packageForm],
  );
  const installerTestRatio = installerTestProgress?.ratio ?? 0;
  const installerTestPercent = installerTestProgress?.percent ?? Math.round(installerTestRatio * 100);
  const installerTestLabel = installerTestProgress?.label ?? '';
  const installerTestPhase = installerTestProgress?.phase ?? 'idle';
  const installerTestTone =
    installerTestPhase === 'error'
      ? 'text-red-600 dark:text-red-400'
      : installerTestPhase === 'done'
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-blue-600 dark:text-blue-400';

  const uninstallerTestValidation = useMemo(() => validateUninstallerForTest(packageForm), [packageForm]);
  const uninstallerTestPhase = uninstallerTestError
    ? 'error'
    : uninstallerTestRunning
      ? 'running'
      : uninstallerTestDone
        ? 'done'
        : 'idle';
  const uninstallerTestTone =
    uninstallerTestPhase === 'error'
      ? 'text-red-600 dark:text-red-400'
      : uninstallerTestPhase === 'done'
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-blue-600 dark:text-blue-400';
  const uninstallerTestRatio = uninstallerTestPhase === 'done' ? 1 : uninstallerTestPhase === 'running' ? 0.4 : 0;
  const uninstallerTestPercent = Math.round(uninstallerTestRatio * 100);
  const uninstallerTestLabel =
    uninstallerTestPhase === 'running'
      ? t('register:tests.run')
      : uninstallerTestPhase === 'done'
        ? t('common:status.done')
        : '';

  useEffect(() => {
    // テスト実行中は token / busy をリセットしない
    if (testBusyRef.current) return;
    installerTestTokenRef.current += 1;
    uninstallerTestTokenRef.current += 1;
    installerOperationSeqRef.current = 0;
    uninstallerOperationSeqRef.current = 0;
    setInstallerTestRunning(false);
    setInstallerTestProgress(null);
    setInstallerTestError('');
    setInstallerTestDetectedVersion('');
    setInstallerTestOperations([]);
    setUninstallerTestRunning(false);
    setUninstallerTestError('');
    setUninstallerTestDone(false);
    setUninstallerTestOperations([]);
    if (sandboxRef.current && sandboxRef.current.relevantHash !== currentRelevantHash) {
      void disposeSandbox();
    }
  }, [activeDraftId, catalogRelevantHash, currentRelevantHash, disposeSandbox, selectedPackageId]);

  const expandTestItemVersionsForSandbox = useCallback(
    async (testItem: InstallerTestItem, sandbox: RegisterTestSandbox): Promise<InstallerTestItem> => {
      const versions = await Promise.all(
        (testItem.versions ?? []).map(async (entry) => ({
          ...entry,
          files: await Promise.all(
            (entry.files ?? []).map(async (file) => ({
              ...file,
              path: String(await expandMacros(file.path, { tmpDir: '', downloadPath: '', dirOverrides: sandbox.dirs })),
            })),
          ),
        })),
      );
      return { ...testItem, versions };
    },
    [],
  );

  const confirmExternalCommandIfNeeded = useCallback(
    async (steps: readonly { action: string }[]): Promise<boolean> => {
      const hasExternalCommand = steps.some((step) => step.action === 'run' || step.action === 'runAuoSetup');
      if (!hasExternalCommand) return true;
      return await tauriDialog.confirm(t('register:tests.confirmExternalCommandMessage'), {
        title: t('register:tests.confirmExternalCommandTitle'),
        kind: 'warning',
      });
    },
    [t],
  );

  const handleInstallerTest = useCallback(async () => {
    if (testBusyRef.current || installerTestRunning || uninstallerTestRunning) return;
    setInstallerTestError('');
    setInstallerTestDetectedVersion('');
    installerOperationSeqRef.current = 0;
    setInstallerTestOperations([]);
    if (installerTestValidation) {
      return;
    }
    const testedHash = computeRegisterRelevantHash(packageForm);
    const testItem: InstallerTestItem = buildInstallerTestItem(packageForm);
    testBusyRef.current = true;
    const token = installerTestTokenRef.current + 1;
    installerTestTokenRef.current = token;
    let started = false;
    let createdSandbox: RegisterTestSandbox | null = null;
    try {
      if (!(await confirmExternalCommandIfNeeded(testItem.installer?.installSteps ?? []))) {
        return;
      }
      started = true;
      const expectedProfileId = getActiveProfileIdSync().trim();
      const expectedCatalogGeneration = getCatalogSourceGeneration();
      try {
        flushDraftBeforeTest?.(true);
      } catch {
        // 一時保存の失敗でテストを止めない
      }
      setInstallerTestRunning(true);
      setInstallerTestProgress({ ratio: 0, percent: 0, label: t('common:status.preparing'), phase: 'init' });
      await disposeSandbox();
      createdSandbox = await createRegisterTestSandbox(expectedProfileId || 'default');
      sandboxRef.current = { sandbox: createdSandbox, relevantHash: testedHash };
      await runInstallerForItem(
        testItem,
        null,
        (progress: InstallerTestProgress) => {
          if (installerTestTokenRef.current !== token) return;
          setInstallerTestProgress(progress);
        },
        (operation: Partial<RegisterTestOperationPayload> | null | undefined) => {
          if (installerTestTokenRef.current !== token) return;
          pushInstallerOperation(operation);
        },
        {
          skipHistory: true,
          testMode: true,
          expectedProfileId: expectedProfileId || undefined,
          expectedCatalogGeneration,
          macroDirOverrides: createdSandbox.dirs,
        },
      );
      if (installerTestTokenRef.current !== token) return;
      let detectedVersion = '';
      let detectedSuccessfully = false;
      try {
        const expandedTestItem = await expandTestItemVersionsForSandbox(testItem, createdSandbox);
        const map = await detectInstalledVersionsMap([expandedTestItem], {
          bypassCache: true,
          expectedProfileId: expectedProfileId || undefined,
        });
        if (installerTestTokenRef.current !== token) return;
        const detectedResult = map[testItem.id];
        detectedVersion = getDetectedVersion(detectedResult);
        detectedSuccessfully = isDetectedResult(detectedResult);
      } catch {
        if (installerTestTokenRef.current !== token) return;
        detectedVersion = '';
        detectedSuccessfully = false;
      }
      if (installerTestTokenRef.current !== token) return;
      setInstallerTestDetectedVersion(detectedVersion);
      if (!detectedSuccessfully || !detectedVersion.trim()) {
        throw new Error(t('errors.installerDetectIncomplete'));
      }
      if (testItem.latestVersion && detectedVersion.trim() !== testItem.latestVersion.trim()) {
        throw new Error(
          t('register:errors.installerVersionMismatch', {
            detected: detectedVersion,
            expected: testItem.latestVersion,
          }),
        );
      }
      if (installerTestTokenRef.current === token) {
        onTestPassed?.('installer', testedHash);
      }
    } catch (err) {
      if (createdSandbox && sandboxRef.current?.sandbox.rootDir === createdSandbox.rootDir) {
        await disposeSandbox();
      }
      if (installerTestTokenRef.current !== token) return;
      const detail = err instanceof Error ? err.message : String(err) || t('common:errors.unknown');
      setInstallerTestError(t('register:errors.installerTestFailed', { detail }));
      if (started) {
        setInstallerTestProgress((prev) => ({
          ratio: prev?.ratio ?? 1,
          percent: prev?.percent ?? 100,
          label: t('register:errors.installerError'),
          phase: 'error',
        }));
      }
    } finally {
      if (installerTestTokenRef.current === token) {
        setInstallerTestRunning(false);
        testBusyRef.current = false;
      }
    }
  }, [
    confirmExternalCommandIfNeeded,
    disposeSandbox,
    expandTestItemVersionsForSandbox,
    flushDraftBeforeTest,
    installerTestRunning,
    installerTestValidation,
    onTestPassed,
    packageForm,
    pushInstallerOperation,
    t,
    uninstallerTestRunning,
  ]);

  const handleUninstallerTest = useCallback(async () => {
    if (testBusyRef.current || installerTestRunning || uninstallerTestRunning) return;
    setUninstallerTestError('');
    setUninstallerTestDone(false);
    uninstallerOperationSeqRef.current = 0;
    setUninstallerTestOperations([]);
    if (uninstallerTestValidation) {
      return;
    }
    const testedHash = computeRegisterRelevantHash(packageForm);
    const testItem: InstallerTestItem = buildInstallerTestItem(packageForm);
    testBusyRef.current = true;
    const token = uninstallerTestTokenRef.current + 1;
    uninstallerTestTokenRef.current = token;
    let hasNonSkipOperation = false;
    let ephemeralSandbox: RegisterTestSandbox | null = null;
    try {
      if (!(await confirmExternalCommandIfNeeded(testItem.installer?.uninstallSteps ?? []))) {
        return;
      }
      const expectedProfileId = getActiveProfileIdSync().trim();
      const expectedCatalogGeneration = getCatalogSourceGeneration();
      try {
        flushDraftBeforeTest?.(true);
      } catch {
        // 一時保存の失敗でテストを止めない
      }
      setUninstallerTestRunning(true);
      let targetSandbox = sandboxRef.current?.relevantHash === testedHash ? sandboxRef.current.sandbox : null;
      if (!targetSandbox) {
        ephemeralSandbox = await createRegisterTestSandbox(expectedProfileId || 'default');
        targetSandbox = ephemeralSandbox;
      }
      await runUninstallerForItem(
        testItem,
        null,
        (operation: Partial<RegisterTestOperationPayload> | null | undefined) => {
          if (uninstallerTestTokenRef.current !== token) return;
          const normalized = normalizeOperation(operation);
          if (normalized.status !== 'skip') {
            hasNonSkipOperation = true;
          }
          pushUninstallerOperation(normalized);
        },
        {
          skipHistory: true,
          testMode: true,
          expectedProfileId: expectedProfileId || undefined,
          expectedCatalogGeneration,
          macroDirOverrides: targetSandbox.dirs,
        },
      );
      if (!hasNonSkipOperation) {
        throw new Error(t('errors.uninstallerMissingTarget'));
      }
      // 隔離サンドボックスからバージョン定義ファイルも削除されたことを検証する
      const hasDetectableFiles =
        Array.isArray(testItem.versions) &&
        testItem.versions.some((entry) => Array.isArray(entry?.files) && entry.files.length > 0);
      if (hasDetectableFiles) {
        const expandedTestItem = await expandTestItemVersionsForSandbox(testItem, targetSandbox);
        const map = await detectInstalledVersionsMap([expandedTestItem], {
          bypassCache: true,
          expectedProfileId: expectedProfileId || undefined,
        });
        const remaining = map[testItem.id];
        if (remaining && remaining.kind !== 'missing') {
          throw new Error(t('register:errors.uninstallerFilesRemaining'));
        }
      }
      if (sandboxRef.current?.sandbox.rootDir === targetSandbox.rootDir) {
        await disposeSandbox();
      }
      if (uninstallerTestTokenRef.current === token) {
        setUninstallerTestDone(true);
        onTestPassed?.('uninstaller', testedHash);
      }
    } catch (err) {
      if (uninstallerTestTokenRef.current !== token) return;
      const detail = err instanceof Error ? err.message : String(err) || t('common:errors.unknown');
      setUninstallerTestError(t('register:errors.uninstallerTestFailed', { detail }));
    } finally {
      if (ephemeralSandbox) {
        await cleanupRegisterTestSandbox(ephemeralSandbox.rootDir);
      }
      if (uninstallerTestTokenRef.current === token) {
        setUninstallerTestRunning(false);
        testBusyRef.current = false;
      }
    }
  }, [
    confirmExternalCommandIfNeeded,
    disposeSandbox,
    expandTestItemVersionsForSandbox,
    flushDraftBeforeTest,
    installerTestRunning,
    onTestPassed,
    packageForm,
    pushUninstallerOperation,
    uninstallerTestRunning,
    t,
    uninstallerTestValidation,
  ]);

  return {
    testsRequired,
    installerTestRunning,
    installerTestValidation,
    installerTestRatio,
    installerTestPhase,
    installerTestTone,
    installerTestLabel,
    installerTestPercent,
    installerTestDetectedVersion,
    installerTestError,
    installerTestOperations,
    uninstallerTestRunning,
    uninstallerTestValidation,
    uninstallerTestRatio,
    uninstallerTestPhase,
    uninstallerTestTone,
    uninstallerTestLabel,
    uninstallerTestPercent,
    uninstallerTestError,
    uninstallerTestOperations,
    handleInstallerTest,
    handleUninstallerTest,
  };
}
