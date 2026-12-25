import * as tauriPath from '@tauri-apps/api/path';
import * as tauriFs from '@tauri-apps/plugin-fs';
import { normalizeLocalPathSegments } from '../catalog-schema/utils/pathUtils';
import { formatUnknownError } from '../errors';
import { ipc } from '../invokeIpc';
import { bestEffortLogError } from '../logging';
import type { InstallerMacroContext } from './types';

function isAbsPath(p: unknown): boolean {
  return /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(String(p || ''));
}

export function hasUnsafePathSegments(p: unknown): boolean {
  const s = String(p || '');
  if (s.includes('\0')) return true;
  const segments = s.replaceAll('\\', '/').split('/');
  return segments.some((segment) => segment === '..');
}

export function ensureAbsolutePath(p: unknown, label: string): string {
  const s = String(p || '');
  if (!isAbsPath(s)) {
    throw new Error(`${label} must be an absolute path: ${s}`);
  }
  if (hasUnsafePathSegments(s)) {
    throw new Error(`${label} must not contain parent traversal ('..') or NUL characters: ${s}`);
  }
  return s;
}

function normalizePathForCompare(path: string): string {
  const canonical = normalizeLocalPathSegments(path);
  const replaced = canonical.replaceAll('\\', '/');
  const trimmed = replaced.replace(/\/+$/, '');
  return (trimmed || replaced).toLowerCase();
}

export async function getAllowedOperationRoots(ctx?: InstallerMacroContext): Promise<string[]> {
  const candidates: string[] = [];
  if (ctx?.tmpDir) candidates.push(ctx.tmpDir);
  if (ctx?.dirOverrides) {
    candidates.push(
      ctx.dirOverrides.appDir,
      ctx.dirOverrides.dataDir,
      ctx.dirOverrides.pluginsDir,
      ctx.dirOverrides.scriptsDir,
    );
  } else {
    try {
      const dirs = await ipc.getAppDirs();
      if (dirs && typeof dirs === 'object') {
        for (const candidate of [dirs.aviutl2_root, dirs.aviutl2_data, dirs.plugin_dir, dirs.script_dir]) {
          if (typeof candidate === 'string' && candidate.trim()) {
            candidates.push(candidate.trim());
          }
        }
      }
    } catch {
      // getAppDirs 未モックの単体テスト等では利用可能なルートのみ使用する
    }
  }
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const raw of candidates) {
    const trimmed = String(raw || '').trim();
    if (!trimmed || !isAbsPath(trimmed)) continue;
    const key = normalizePathForCompare(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    roots.push(trimmed);
  }
  return roots;
}

export function ensurePathWithinAllowedRoots(
  absPath: string,
  label: string,
  allowedRoots: readonly string[],
  options?: { requireStrictDescendant?: boolean },
): string {
  const checked = ensureAbsolutePath(absPath, label);
  const normalizedTarget = normalizePathForCompare(checked);
  const normalizedRoots = allowedRoots.map(normalizePathForCompare).filter(Boolean);
  if (normalizedRoots.length === 0) {
    throw new Error(`${label} cannot be validated because no allowed AviUtl2 directories are available: ${checked}`);
  }
  const requireStrict = options?.requireStrictDescendant === true;
  if (requireStrict && normalizedRoots.some((normalizedRoot) => normalizedTarget === normalizedRoot)) {
    throw new Error(`${label} cannot target an allowed AviUtl2 root directory directly: ${checked}`);
  }
  const within = normalizedRoots.some((normalizedRoot) => {
    if (!requireStrict && normalizedTarget === normalizedRoot) return true;
    return normalizedTarget.startsWith(`${normalizedRoot}/`) && normalizedTarget.length > normalizedRoot.length + 1;
  });
  if (!within) {
    throw new Error(`${label} resolves outside allowed AviUtl2 directories: ${checked}`);
  }
  return checked;
}

async function getPrunableParentRoots(overrideRoots?: readonly string[]): Promise<string[]> {
  if (overrideRoots && overrideRoots.length > 0) {
    return overrideRoots
      .map((candidate) => String(candidate || '').trim())
      .filter(Boolean)
      .map(normalizePathForCompare);
  }
  const dirs = await ipc.getAppDirs();
  const roots: string[] = [];
  // Language/Preset/Alias 等の標準フォルダを誤削除しないようプラグイン/スクリプト配下のみ対象にする
  const candidates = [dirs?.plugin_dir, dirs?.script_dir];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      roots.push(normalizePathForCompare(candidate.trim()));
    }
  }
  return roots;
}

function isStrictDescendantOfAny(dirPath: string, roots: readonly string[]): boolean {
  const normalized = normalizePathForCompare(dirPath);
  return roots.some((root) => normalized.startsWith(`${root}/`) && normalized.length > root.length + 1);
}

async function isFilesystemRoot(dirPath: string): Promise<boolean> {
  const parentDir = await tauriPath.dirname(dirPath);
  return normalizePathForCompare(parentDir) === normalizePathForCompare(dirPath);
}

async function removeEmptyParentDirsIfNeeded(absPath: string, overrideRoots?: readonly string[]): Promise<void> {
  const prunableRoots = await getPrunableParentRoots(overrideRoots);
  if (prunableRoots.length === 0) return;

  let current = await tauriPath.dirname(absPath);
  for (let depth = 0; depth < 16; depth += 1) {
    if (!current || (await isFilesystemRoot(current))) return;
    if (!isStrictDescendantOfAny(current, prunableRoots)) return;
    const entries = await tauriFs.readDir(current);
    if (entries.length !== 0) return;
    await tauriFs.remove(current);
    const nextParent = await tauriPath.dirname(current);
    if (!nextParent || normalizePathForCompare(nextParent) === normalizePathForCompare(current)) {
      return;
    }
    current = nextParent;
  }
}

export async function deletePath(absPath: string, options?: { prunableRoots?: readonly string[] }): Promise<boolean> {
  const checked = ensureAbsolutePath(absPath, 'deletePath');
  const hasPath = await tauriFs.exists(checked);
  if (!hasPath) {
    return false;
  }
  await tauriFs.remove(checked, { recursive: true });
  try {
    await removeEmptyParentDirsIfNeeded(checked, options?.prunableRoots);
  } catch (e: unknown) {
    await bestEffortLogError(`[deletePath] remove empty parent failed path="${checked}": ${formatUnknownError(e)}`);
  }
  return true;
}

export async function extractZip(zipPath: string, destPath: string): Promise<void> {
  try {
    await ipc.extractZip({ zipPath, destPath });
    return;
  } catch (e: unknown) {
    await bestEffortLogError(`[extractZip] failed: ${formatUnknownError(e)}`);
    throw e;
  }
}

export async function extractSevenZipSfx(sfxPath: string, destPath: string): Promise<void> {
  try {
    await ipc.extract7zSfx({ sfxPath, destPath });
    return;
  } catch (e: unknown) {
    await bestEffortLogError(`[extractSevenZipSfx] failed: ${formatUnknownError(e)}`);
    throw e;
  }
}

export async function copyPattern(fromPattern: string, toDirRel: string): Promise<number> {
  if (/[*?]/.test(fromPattern) || /[*?]/.test(toDirRel)) {
    throw new Error('copy paths must not contain wildcard characters ("*" or "?")');
  }
  const result = await ipc.copyItemJs({ srcStr: fromPattern, dstStr: toDirRel });
  return typeof result === 'number' ? result : Number(result) || 0;
}
