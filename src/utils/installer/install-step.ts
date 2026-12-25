import { i18n } from '@/i18n';
import { ipc } from '../invokeIpc';
import { assertNever } from '../errors';
import { logInfo } from '../logging';
import { executeDeleteAction, executeRunAction } from './actions';
import { downloadFileFromBoothUrl, downloadFileFromGoogleDrive, downloadFileFromUrl } from './download';
import {
  copyPattern,
  ensureAbsolutePath,
  ensurePathWithinAllowedRoots,
  expandMacros,
  extractSevenZipSfx,
  extractZip,
  fetchGitHubURL,
  getAllowedOperationRoots,
  runAuoSetup,
} from './runtime';
import { emitTestOperation } from './shape';
import { assertDownloadSourceAllowed } from './policy';
import type {
  DownloadProgress,
  InstallerAction,
  InstallerMacroContext,
  InstallerSource,
  StepOperationTarget,
  TestOperationKind,
} from './types';

type StepOperation = {
  kind: TestOperationKind;
  summary: string;
  fromPath: string;
  toPath: string;
  targetPath: string;
};

type ExecuteInstallStepParams = {
  itemId: string;
  installerSource: InstallerSource | undefined;
  step: InstallerAction;
  tmpDir: string;
  ctx: InstallerMacroContext;
  stepOperation: StepOperation;
  onOperation?: (operation: Record<string, unknown>) => void;
  reportDownloadProgress: (progress: DownloadProgress) => void;
  skipDownloadPolicy?: boolean;
  expectedVersion?: string;
  expectedSha256?: string;
};

export async function executeInstallStep(params: ExecuteInstallStepParams): Promise<void> {
  const {
    itemId,
    installerSource,
    step,
    tmpDir,
    ctx,
    stepOperation,
    onOperation,
    reportDownloadProgress,
    skipDownloadPolicy,
    expectedVersion,
    expectedSha256,
  } = params;
  const stepAction = step.action;
  switch (stepAction) {
    case 'download': {
      const src = installerSource;
      if (!src) throw new Error(i18n.t('common:errors.downloadSourceMissing'));
      // 登録テスト実行時以外は設定で未許可の配布元からのダウンロードを中断する
      if (!skipDownloadPolicy) {
        await assertDownloadSourceAllowed(src);
      }
      let sourceLabel = '';
      if (src.type === 'googleDrive') {
        const fileId = src.id;
        sourceLabel = `Google Drive fileId=${fileId}`;
        ctx.downloadPath = await downloadFileFromGoogleDrive(fileId, tmpDir, reportDownloadProgress, {
          skipPolicy: skipDownloadPolicy,
        });
        await logInfo(`[installer ${itemId}] downloading from Google Drive fileId=${fileId} to ${tmpDir}`);
      } else if (src.type === 'booth') {
        const boothUrl = src.url;
        sourceLabel = boothUrl;
        await logInfo(`[installer ${itemId}] downloading from BOOTH ${boothUrl} to ${tmpDir}`);
        ctx.downloadPath = await downloadFileFromBoothUrl(boothUrl, tmpDir, {
          onProgress: reportDownloadProgress,
          skipPolicy: skipDownloadPolicy,
        });
      } else {
        let url = '';
        if (src.type === 'githubRelease') {
          url = await fetchGitHubURL(src, { expectedVersion });
        }
        if (src.type === 'directUrl') {
          url = src.url;
        }
        if (!url) throw new Error(i18n.t('common:errors.downloadSourceMissing'));
        sourceLabel = url;
        await logInfo(`[installer ${itemId}] downloading from ${url} to ${tmpDir}`);
        ctx.downloadPath = await downloadFileFromUrl(url, tmpDir, {
          onProgress: reportDownloadProgress,
          skipPolicy: skipDownloadPolicy,
        });
      }
      if (expectedSha256) {
        if (!ctx.downloadPath) throw new Error('Download completed without a file path');
        const actualSha256 = (await ipc.calcSha256Hex({ path: ctx.downloadPath })).toLowerCase();
        if (actualSha256 !== expectedSha256.toLowerCase()) {
          throw new Error(
            `Download SHA-256 mismatch for ${itemId}: expected ${expectedSha256.toLowerCase()}, got ${actualSha256}`,
          );
        }
      }
      stepOperation.fromPath = sourceLabel;
      stepOperation.toPath = String(ctx.downloadPath || tmpDir || '');
      emitTestOperation(onOperation, {
        kind: stepOperation.kind,
        status: 'done',
        summary: stepOperation.summary,
        detail: '',
        fromPath: stepOperation.fromPath,
        toPath: stepOperation.toPath,
      });
      break;
    }
    case 'extract': {
      const allowedRoots = await getAllowedOperationRoots(ctx);
      const fromRel = await expandMacros(step.from || ctx.downloadPath, ctx);
      const toRel = await expandMacros(step.to || `{tmp}`, ctx);
      const from = ensurePathWithinAllowedRoots(
        ensureAbsolutePath(fromRel, `install.extract.from`),
        `install.extract.from`,
        allowedRoots,
      );
      const to = ensurePathWithinAllowedRoots(
        ensureAbsolutePath(toRel, `install.extract.to`),
        `install.extract.to`,
        allowedRoots,
      );
      stepOperation.fromPath = from;
      stepOperation.toPath = to;
      logInfo(`[installer ${itemId}] extracting from ${from} to ${to}`);
      await extractZip(from, to);
      emitTestOperation(onOperation, {
        kind: stepOperation.kind,
        status: 'done',
        summary: stepOperation.summary,
        detail: '',
        fromPath: stepOperation.fromPath,
        toPath: stepOperation.toPath,
      });
      break;
    }
    case 'extractSfx': {
      const allowedRoots = await getAllowedOperationRoots(ctx);
      const fromRel = await expandMacros(step.from || ctx.downloadPath, ctx);
      const toRel = await expandMacros(step.to || `{tmp}`, ctx);
      const from = ensurePathWithinAllowedRoots(
        ensureAbsolutePath(fromRel, `install.extractSfx.from`),
        `install.extractSfx.from`,
        allowedRoots,
      );
      const to = ensurePathWithinAllowedRoots(
        ensureAbsolutePath(toRel, `install.extractSfx.to`),
        `install.extractSfx.to`,
        allowedRoots,
      );
      stepOperation.fromPath = from;
      stepOperation.toPath = to;
      logInfo(`[installer ${itemId}] extracting SFX from ${from} to ${to}`);
      await extractSevenZipSfx(from, to);
      emitTestOperation(onOperation, {
        kind: 'extractSfx',
        status: 'done',
        summary: i18n.t('register:tests.extractSfxDone'),
        detail: '',
        fromPath: stepOperation.fromPath,
        toPath: stepOperation.toPath,
      });
      break;
    }
    case 'copy': {
      const allowedRoots = await getAllowedOperationRoots(ctx);
      const from = ensurePathWithinAllowedRoots(
        ensureAbsolutePath(await expandMacros(step.from, ctx), `install.copy.from`),
        `install.copy.from`,
        allowedRoots,
      );
      const to = ensurePathWithinAllowedRoots(
        ensureAbsolutePath(await expandMacros(step.to, ctx), `install.copy.to`),
        `install.copy.to`,
        allowedRoots,
      );
      stepOperation.fromPath = from;
      stepOperation.toPath = to;
      const count = await copyPattern(from, to);
      logInfo(`[installer ${itemId}] copy matched ${count} files (from=${from} to=${to})`);
      if (count === 0) {
        throw new Error(`copy matched 0 files (from=${from} to=${to})`);
      }
      emitTestOperation(onOperation, {
        kind: stepOperation.kind,
        status: 'done',
        summary: stepOperation.summary,
        detail: i18n.t('register:tests.matchedCount', { count }),
        fromPath: stepOperation.fromPath,
        toPath: stepOperation.toPath,
      });
      break;
    }
    case 'delete': {
      await executeDeleteAction({
        logPrefix: 'installer',
        itemId: itemId,
        pathValue: step.path,
        ctx,
        pathLabel: 'install.delete.path',
        stepOperation: stepOperation as StepOperationTarget,
        onOperation,
      });
      break;
    }
    case 'run': {
      await executeRunAction({
        step,
        ctx,
        pathLabel: 'install.run.path',
        stepOperation: stepOperation as StepOperationTarget,
        onOperation,
      });
      break;
    }
    case 'runAuoSetup': {
      const allowedRoots = await getAllowedOperationRoots(ctx);
      const pRaw = ensurePathWithinAllowedRoots(
        ensureAbsolutePath(await expandMacros(step.path, ctx), `install.runAuoSetup.path`),
        `install.runAuoSetup.path`,
        allowedRoots,
      );
      stepOperation.targetPath = pRaw;
      await runAuoSetup(pRaw, ctx.dirOverrides ? { overrideAviutl2Root: ctx.dirOverrides.appDir } : undefined);
      emitTestOperation(onOperation, {
        kind: 'run',
        status: 'done',
        summary: i18n.t('register:tests.runAuoSetupDone'),
        detail: '',
        targetPath: stepOperation.targetPath,
      });
      break;
    }
    default:
      assertNever(stepAction as never);
  }
}
