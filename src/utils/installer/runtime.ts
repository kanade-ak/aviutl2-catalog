import { formatUnknownError } from '../errors';
import { ipc } from '../invokeIpc';
import { logError } from '../logging';

export async function runInstallerExecutable(
  exeAbsPath: string,
  args: string[] = [],
  elevate: boolean = false,
  options?: { overrideLangDir?: string; skipManifest?: boolean },
): Promise<void> {
  await ipc.runInstallerExecutable({
    exePath: exeAbsPath,
    args,
    elevate,
    ...(options?.overrideLangDir ? { overrideLangDir: options.overrideLangDir } : {}),
    ...(options?.skipManifest ? { skipManifest: true } : {}),
  });
}

export async function runAuoSetup(exeAbsPath: string, options?: { overrideAviutl2Root?: string }): Promise<void> {
  try {
    const exitCode = await ipc.runAuoSetup({
      exePath: exeAbsPath,
      ...(options?.overrideAviutl2Root ? { overrideAviutl2Root: options.overrideAviutl2Root } : {}),
    });
    if (typeof exitCode === 'number' && exitCode !== 0) {
      throw new Error(`runAuoSetup exited with code ${exitCode}`);
    }
  } catch (e: unknown) {
    await logError(`[runAuoSetup] failed exe=${exeAbsPath}: ${formatUnknownError(e)}`);
    throw e;
  }
}

export {
  ensureAbsolutePath,
  ensurePathWithinAllowedRoots,
  getAllowedOperationRoots,
  hasUnsafePathSegments,
  deletePath,
  extractZip,
  extractSevenZipSfx,
  copyPattern,
} from './fs-ops';
export { fetchGitHubURL } from './github';
export {
  expandMacros,
  ensureTmpDir,
  expandRunArgs,
  createRegisterTestSandbox,
  cleanupRegisterTestSandbox,
} from './macros';
export { ensureAviutlClosed } from './process';
