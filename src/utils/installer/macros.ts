import * as tauriPath from '@tauri-apps/api/path';
import * as tauriFs from '@tauri-apps/plugin-fs';
import { ipc } from '../invokeIpc';
import { safeSegment } from './path-helpers';
import type { InstallerMacroContext, InstallerMacroDirOverrides } from './types';

function createUniqueSuffix(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 12);
  }
  return `${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
}

export async function expandMacros(s: unknown, ctx: InstallerMacroContext): Promise<unknown> {
  if (typeof s !== 'string') return s;
  let appDir = '';
  let pluginsDir = '';
  let scriptsDir = '';
  let dataDir = '';
  if (ctx.dirOverrides) {
    appDir = ctx.dirOverrides.appDir;
    pluginsDir = ctx.dirOverrides.pluginsDir;
    scriptsDir = ctx.dirOverrides.scriptsDir;
    dataDir = ctx.dirOverrides.dataDir;
  } else {
    const rawDirs = await ipc.getAppDirs();
    const dirs = rawDirs && typeof rawDirs === 'object' ? (rawDirs as Record<string, unknown>) : {};
    appDir = typeof dirs.aviutl2_root === 'string' ? dirs.aviutl2_root : '';
    pluginsDir = typeof dirs.plugin_dir === 'string' ? dirs.plugin_dir : '';
    scriptsDir = typeof dirs.script_dir === 'string' ? dirs.script_dir : '';
    dataDir = typeof dirs.aviutl2_data === 'string' ? dirs.aviutl2_data : '';
  }
  return s
    .replaceAll('{tmp}', () => ctx.tmpDir)
    .replaceAll('{appDir}', () => appDir)
    .replaceAll('{pluginsDir}', () => pluginsDir)
    .replaceAll('{scriptsDir}', () => scriptsDir)
    .replaceAll('{dataDir}', () => dataDir)
    .replaceAll('{download}', () => ctx.downloadPath || '');
}

export interface RegisterTestSandbox {
  rootDir: string;
  dirs: InstallerMacroDirOverrides;
}

export async function createRegisterTestSandbox(profileId?: string): Promise<RegisterTestSandbox> {
  const base = 'register-test-sandbox';
  const profileSegment = safeSegment(profileId || 'default', 'default');
  const uniqueName = `session_${Date.now()}_${createUniqueSuffix()}`;
  const sub = `${base}/${profileSegment}/${uniqueName}`;
  await tauriFs.mkdir(`${sub}/app`, { baseDir: tauriFs.BaseDirectory.AppConfig, recursive: true });
  await tauriFs.mkdir(`${sub}/data/Plugin`, { baseDir: tauriFs.BaseDirectory.AppConfig, recursive: true });
  await tauriFs.mkdir(`${sub}/data/Script`, { baseDir: tauriFs.BaseDirectory.AppConfig, recursive: true });
  const basePath = await tauriPath.appConfigDir();
  const rootDir = await tauriPath.join(basePath, sub);
  const appDir = await tauriPath.join(rootDir, 'app');
  const dataDir = await tauriPath.join(rootDir, 'data');
  const pluginsDir = await tauriPath.join(dataDir, 'Plugin');
  const scriptsDir = await tauriPath.join(dataDir, 'Script');
  return {
    rootDir,
    dirs: { appDir, pluginsDir, scriptsDir, dataDir },
  };
}

export async function cleanupRegisterTestSandbox(rootDir: string): Promise<void> {
  const trimmed = String(rootDir || '').trim();
  if (!trimmed) return;
  try {
    if (await tauriFs.exists(trimmed)) {
      await tauriFs.remove(trimmed, { recursive: true });
    }
  } catch {
    // テストサンドボックス清掃失敗は致命扱いしない
  }
}

export async function ensureTmpDir(idVersion: string, profileId?: string): Promise<string> {
  const base = 'installer-tmp';
  const profileSegment = safeSegment(profileId || 'default', 'default');
  const itemSegment = safeSegment(idVersion || 'op', 'op');
  const uniqueName = `${itemSegment}_${Date.now()}_${createUniqueSuffix()}`;
  const sub = `${base}/${profileSegment}/${uniqueName}`;
  if (await tauriFs.exists(sub, { baseDir: tauriFs.BaseDirectory.AppConfig })) {
    await tauriFs.remove(sub, { baseDir: tauriFs.BaseDirectory.AppConfig, recursive: true });
  }
  await tauriFs.mkdir(sub, { baseDir: tauriFs.BaseDirectory.AppConfig, recursive: true });
  const basePath = await tauriPath.appConfigDir();
  const absPath = await tauriPath.join(basePath, sub);
  return absPath;
}

export async function expandRunArgs(args: string[], ctx: InstallerMacroContext): Promise<string[]> {
  return await Promise.all(args.map(async (arg) => String(await expandMacros(arg, ctx))));
}
