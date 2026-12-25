import * as tauriPath from '@tauri-apps/api/path';
import { i18n } from '@/i18n';
import { MISSING_DETECT_RESULT, type DetectResult } from '../detectResult';
import { formatUnknownError } from '../errors';
import { detectInstalledVersionsMap } from '../installed-map';
import { logInfo } from '../logging';
import {
  deletePath,
  ensureAbsolutePath,
  ensurePathWithinAllowedRoots,
  expandMacros,
  expandRunArgs,
  getAllowedOperationRoots,
  runInstallerExecutable,
} from './runtime';
import { emitTestOperation } from './shape';
import type {
  CatalogDispatchFn,
  InstallerAction,
  InstallerMacroContext,
  InstallerRunnableItem,
  StepOperationTarget,
} from './types';

export async function syncDetectedVersionWithDispatch(
  item: InstallerRunnableItem,
  dispatch: CatalogDispatchFn,
  options?: { bypassCache?: boolean; expectedProfileId?: string },
): Promise<DetectResult> {
  const map = await detectInstalledVersionsMap([item], options);
  const result = map[item.id] ?? MISSING_DETECT_RESULT;
  if (dispatch) {
    dispatch({ type: 'SET_DETECTED_ONE', payload: { id: item.id, result } });
  }
  return result;
}

export async function executeDeleteAction(params: {
  logPrefix: 'installer' | 'uninstall';
  itemId: string;
  pathValue: string;
  ctx: InstallerMacroContext;
  pathLabel: string;
  stepOperation: StepOperationTarget;
  onOperation?: (operation: Record<string, unknown>) => void;
}): Promise<void> {
  const { logPrefix, itemId, pathValue, ctx, pathLabel, stepOperation, onOperation } = params;
  const expandedPath = await expandMacros(pathValue, ctx);
  try {
    const allowedRoots = await getAllowedOperationRoots(ctx);
    const abs = ensurePathWithinAllowedRoots(ensureAbsolutePath(expandedPath, pathLabel), pathLabel, allowedRoots, {
      requireStrictDescendant: true,
    });
    stepOperation.targetPath = abs;
    const prunableRoots = ctx.dirOverrides ? [ctx.dirOverrides.pluginsDir, ctx.dirOverrides.scriptsDir] : undefined;
    const ok = await deletePath(abs, prunableRoots ? { prunableRoots } : undefined);
    if (ok) {
      await logInfo(`[${logPrefix} ${itemId}] delete ok path="${expandedPath}"`);
      emitTestOperation(onOperation, {
        kind: stepOperation.kind,
        status: 'done',
        summary: stepOperation.summary,
        detail: '',
        targetPath: stepOperation.targetPath,
      });
      return;
    }
    await logInfo(`[${logPrefix} ${itemId}] delete skip (not found) path="${expandedPath}"`);
    emitTestOperation(onOperation, {
      kind: stepOperation.kind,
      status: 'skip',
      summary: i18n.t('register:tests.deleteSkipped'),
      detail: i18n.t('register:tests.deleteSkippedDetail'),
      targetPath: stepOperation.targetPath,
    });
  } catch (e: unknown) {
    throw new Error(`delete failed path=${expandedPath}: ${formatUnknownError(e)}`, { cause: e });
  }
}

export async function executeRunAction(params: {
  step: Extract<InstallerAction, { action: 'run' }>;
  ctx: InstallerMacroContext;
  pathLabel: string;
  stepOperation: StepOperationTarget;
  onOperation?: (operation: Record<string, unknown>) => void;
}): Promise<void> {
  const { step, ctx, pathLabel, stepOperation, onOperation } = params;
  const allowedRoots = await getAllowedOperationRoots(ctx);
  const executablePath = ensurePathWithinAllowedRoots(
    ensureAbsolutePath(await expandMacros(step.path, ctx), pathLabel),
    pathLabel,
    allowedRoots,
  );
  stepOperation.targetPath = executablePath;
  const expandedArgs = await expandRunArgs(step.args ?? [], ctx);
  const runOptions = ctx.dirOverrides
    ? {
        overrideLangDir: await tauriPath.join(ctx.dirOverrides.dataDir, 'Language'),
        skipManifest: true,
      }
    : undefined;
  await runInstallerExecutable(executablePath, expandedArgs, ctx.dirOverrides ? false : !!step.elevate, runOptions);
  emitTestOperation(onOperation, {
    kind: stepOperation.kind,
    status: 'done',
    summary: stepOperation.summary,
    detail: '',
    targetPath: stepOperation.targetPath,
  });
}
