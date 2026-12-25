import * as tauriPath from '@tauri-apps/api/path';
import * as tauriFs from '@tauri-apps/plugin-fs';
import { ensureAviutl2ProfilesLoaded, getActiveProfileIdSync, requireActiveProfileId } from '../aviutl2Profiles';
import { formatUnknownError } from '../errors';
import { bestEffortLogError } from '../logging';
import { expandMacros } from './macros';
import { normalizePathForCompare, safeSegment } from './path-helpers';
import { createRecoveryStashDir, PackageFileTransaction } from './transaction';
import type { InstallerMacroDirOverrides } from './types';

const BACKUP_ROOT = 'backups';
const MAX_BACKUPS_PER_PACKAGE = 2;
const APP_CONFIG = tauriFs.BaseDirectory.AppConfig;

export interface VersionFileRef {
  path: string;
  xxh128?: string;
}

export interface VersionBackupFile {
  originalPath: string;
  backupFile: string;
}

export interface VersionBackupManifest {
  profileId: string;
  packageId: string;
  packageName: string;
  version: string;
  createdAt: string;
  files: VersionBackupFile[];
}

async function resolveProfileId(explicit?: string, strict: boolean = true): Promise<string> {
  const trimmed = String(explicit || '').trim();
  if (trimmed) return safeSegment(trimmed, 'default');
  if (strict) {
    return safeSegment(await requireActiveProfileId(), 'default');
  }
  await ensureAviutl2ProfilesLoaded();
  return safeSegment(getActiveProfileIdSync() || 'default', 'default');
}

async function writeTextFileAtomicAppConfig(relPath: string, content: string): Promise<void> {
  const tmpRelPath = `${relPath}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    await tauriFs.writeTextFile(tmpRelPath, content, { baseDir: APP_CONFIG });
    await tauriFs.rename(tmpRelPath, relPath, {
      oldPathBaseDir: APP_CONFIG,
      newPathBaseDir: APP_CONFIG,
    });
  } catch (error: unknown) {
    try {
      if (await tauriFs.exists(tmpRelPath, { baseDir: APP_CONFIG })) {
        await tauriFs.remove(tmpRelPath, { baseDir: APP_CONFIG });
      }
    } catch {}
    throw error;
  }
}

function backupDirRel(profileId: string, packageId: string): string {
  return `${BACKUP_ROOT}/${safeSegment(profileId, 'default')}/${safeSegment(packageId)}`;
}

function backupVersionDirRel(profileId: string, packageId: string, version: string): string {
  return `${backupDirRel(profileId, packageId)}/${safeSegment(version)}`;
}

function manifestRelPath(profileId: string, packageId: string, version: string): string {
  return `${backupVersionDirRel(profileId, packageId, version)}/manifest.json`;
}

export async function expandVersionFilePaths(
  files: VersionFileRef[],
  dirOverrides?: InstallerMacroDirOverrides,
): Promise<string[]> {
  const out: string[] = [];
  for (const file of files || []) {
    const raw = String(file?.path || '').trim();
    if (!raw) continue;
    try {
      const expanded = String(
        await expandMacros(raw, {
          tmpDir: '',
          downloadPath: '',
          ...(dirOverrides ? { dirOverrides } : {}),
        }),
      ).trim();
      if (expanded) out.push(expanded);
    } catch (error) {
      await bestEffortLogError(`[backup] expand macro failed (${raw}): ${formatUnknownError(error)}`);
    }
  }
  return out;
}

async function readManifestByRel(relPath: string): Promise<VersionBackupManifest | null> {
  try {
    const has = await tauriFs.exists(relPath, { baseDir: APP_CONFIG });
    if (!has) return null;
    const raw = await tauriFs.readTextFile(relPath, { baseDir: APP_CONFIG });
    const parsed = JSON.parse(raw || '{}');
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.files)) return null;
    if (typeof parsed.profileId !== 'string' || !parsed.profileId) return null;
    if (typeof parsed.packageId !== 'string' || typeof parsed.version !== 'string') return null;
    return parsed as VersionBackupManifest;
  } catch {
    return null;
  }
}

async function cleanupDirRel(dirRel: string): Promise<void> {
  try {
    if (await tauriFs.exists(dirRel, { baseDir: APP_CONFIG })) {
      await tauriFs.remove(dirRel, { baseDir: APP_CONFIG, recursive: true });
    }
  } catch {}
}

async function pruneOldBackups(
  profileId: string,
  packageId: string,
  protectedVersions: readonly string[] = [],
): Promise<void> {
  const dirRel = backupDirRel(profileId, packageId);
  const protectedSet = new Set(protectedVersions.map((v) => String(v || '').trim()).filter(Boolean));
  try {
    const entries = await tauriFs.readDir(dirRel, { baseDir: APP_CONFIG });
    const items: Array<{ name: string; version: string; createdAt: number }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory) continue;
      const manifest = await readManifestByRel(`${dirRel}/${entry.name}/manifest.json`);
      if (manifest && manifest.profileId === profileId) {
        items.push({ name: entry.name, version: manifest.version, createdAt: Date.parse(manifest.createdAt) || 0 });
      }
    }
    items.sort((a, b) => b.createdAt - a.createdAt);
    for (const stale of items.slice(MAX_BACKUPS_PER_PACKAGE)) {
      if (protectedSet.has(stale.version)) continue;
      try {
        await tauriFs.remove(`${dirRel}/${stale.name}`, { baseDir: APP_CONFIG, recursive: true });
      } catch (error) {
        await bestEffortLogError(`[backup] prune failed (${stale.name}): ${formatUnknownError(error)}`);
      }
    }
  } catch {}
}

export async function createVersionBackup(params: {
  profileId?: string;
  packageId: string;
  packageName?: string;
  version: string;
  files: VersionFileRef[];
  expandedPaths?: string[];
  protectedVersions?: string[];
}): Promise<VersionBackupManifest | null> {
  const packageId = String(params.packageId || '').trim();
  const version = String(params.version || '').trim();
  if (!packageId || !version) return null;
  const profileId = await resolveProfileId(params.profileId, true);
  const versionDirRel = backupVersionDirRel(profileId, packageId, version);

  const paths = params.expandedPaths ?? (await expandVersionFilePaths(params.files));
  const expectedPathKeys = new Set(paths.map(normalizePathForCompare));

  // 同一バックアップは現在プロファイルのパス一致と実在を検証してから再利用する
  const existing = await readManifestByRel(manifestRelPath(profileId, packageId, version));
  if (existing && existing.profileId === profileId && existing.files.length > 0) {
    const pathsStillMatch =
      expectedPathKeys.size === 0 ||
      existing.files.every((entry) => expectedPathKeys.has(normalizePathForCompare(entry.originalPath)));
    if (!pathsStillMatch) {
      await cleanupDirRel(versionDirRel);
    } else {
      try {
        await verifyVersionBackupFiles(existing);
        return existing;
      } catch (verifyError: unknown) {
        await bestEffortLogError(
          `[backup] existing backup invalid (${packageId}@${version}), recreating: ${formatUnknownError(verifyError)}`,
        );
        await cleanupDirRel(versionDirRel);
      }
    }
  }

  if (paths.length === 0) return null;

  const filesDirRel = `${versionDirRel}/files`;
  const backupFiles: VersionBackupFile[] = [];
  let copyFailed = false;
  let firstCopyError = '';

  for (let index = 0; index < paths.length; index += 1) {
    const originalPath = paths[index];
    try {
      const exists = await tauriFs.exists(originalPath);
      if (!exists) continue;
      await tauriFs.mkdir(filesDirRel, { baseDir: APP_CONFIG, recursive: true });
      const baseName = originalPath.split(/[\\/]/).pop() || 'file';
      const backupFile = `${filesDirRel}/${index}_${safeSegment(baseName)}`;
      await tauriFs.copyFile(originalPath, backupFile, { toPathBaseDir: APP_CONFIG });
      backupFiles.push({ originalPath, backupFile });
    } catch (error) {
      copyFailed = true;
      const msg = formatUnknownError(error);
      if (!firstCopyError) firstCopyError = `${originalPath}: ${msg}`;
      await bestEffortLogError(`[backup] copy failed (${originalPath}): ${msg}`);
    }
  }

  // 部分欠損はロールバック時に壊れるため破棄する
  if (copyFailed) {
    await cleanupDirRel(versionDirRel);
    throw new Error(`Failed to back up version ${packageId}@${version}: ${firstCopyError || 'copy failed'}`);
  }
  if (backupFiles.length === 0) {
    await cleanupDirRel(versionDirRel);
    return null;
  }

  const manifest: VersionBackupManifest = {
    profileId,
    packageId,
    packageName: String(params.packageName || packageId),
    version,
    createdAt: new Date().toISOString(),
    files: backupFiles,
  };
  try {
    await tauriFs.mkdir(versionDirRel, { baseDir: APP_CONFIG, recursive: true });
    await writeTextFileAtomicAppConfig(
      manifestRelPath(profileId, packageId, version),
      JSON.stringify(manifest, null, 2),
    );
  } catch (error) {
    await cleanupDirRel(versionDirRel);
    const msg = formatUnknownError(error);
    await bestEffortLogError(`[backup] manifest write failed (${packageId}@${version}): ${msg}`);
    throw new Error(`Failed to save backup manifest for ${packageId}@${version}: ${msg}`, { cause: error });
  }
  await pruneOldBackups(profileId, packageId, params.protectedVersions);
  return manifest;
}

export async function listVersionBackups(
  packageId: string,
  explicitProfileId?: string,
): Promise<VersionBackupManifest[]> {
  const id = String(packageId || '').trim();
  if (!id) return [];
  const profileId = await resolveProfileId(explicitProfileId, false);
  const dirRel = backupDirRel(profileId, id);
  try {
    const has = await tauriFs.exists(dirRel, { baseDir: APP_CONFIG });
    if (!has) return [];
    const entries = await tauriFs.readDir(dirRel, { baseDir: APP_CONFIG });
    const manifests: VersionBackupManifest[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory) continue;
      const manifest = await readManifestByRel(`${dirRel}/${entry.name}/manifest.json`);
      if (manifest && manifest.profileId === profileId) manifests.push(manifest);
    }
    return manifests.toSorted((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  } catch {
    return [];
  }
}

export async function getVersionBackup(
  packageId: string,
  version: string,
  explicitProfileId?: string,
): Promise<VersionBackupManifest | null> {
  const id = String(packageId || '').trim();
  const ver = String(version || '').trim();
  if (!id || !ver) return null;
  const profileId = await resolveProfileId(explicitProfileId, false);
  const manifest = await readManifestByRel(manifestRelPath(profileId, id, ver));
  return manifest && manifest.profileId === profileId ? manifest : null;
}

export async function verifyVersionBackupFiles(manifest: VersionBackupManifest): Promise<void> {
  if (!manifest || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('backup manifest is empty');
  }
  for (const file of manifest.files) {
    const exists = await tauriFs.exists(file.backupFile, { baseDir: APP_CONFIG });
    if (!exists) {
      throw new Error(`backup file is missing: ${file.backupFile}`);
    }
  }
}

export async function restoreVersionBackup(manifest: VersionBackupManifest): Promise<number> {
  await verifyVersionBackupFiles(manifest);
  const stashDir = await createRecoveryStashDir(manifest.profileId, manifest.packageId, 'version_restore');
  const tx = new PackageFileTransaction(stashDir);

  let restored = 0;
  try {
    for (const file of manifest.files) {
      await tx.stagePath(file.originalPath);
    }
    for (const file of manifest.files) {
      const parentDir = await tauriPath.dirname(file.originalPath);
      if (parentDir) {
        await tauriFs.mkdir(parentDir, { recursive: true });
      }
      await tauriFs.copyFile(file.backupFile, file.originalPath, { fromPathBaseDir: APP_CONFIG });
      restored += 1;
    }
    await tx.commit();
    return restored;
  } catch (copyError: unknown) {
    const rollbackResult = await tx.rollback(`backup ${manifest.packageId}`);
    if (!rollbackResult.ok) {
      throw new Error(
        `Version restore failed (${formatUnknownError(copyError)}) and could not rollback (${rollbackResult.failures.join(', ')}); recovery stash preserved at: ${rollbackResult.stashDir}`,
        { cause: copyError },
      );
    }
    throw copyError;
  }
}

export async function deleteVersionBackups(packageId: string, explicitProfileId?: string): Promise<void> {
  const id = String(packageId || '').trim();
  if (!id) return;
  const profileId = await resolveProfileId(explicitProfileId, true);
  try {
    const dirRel = backupDirRel(profileId, id);
    const has = await tauriFs.exists(dirRel, { baseDir: APP_CONFIG });
    if (!has) return;
    await tauriFs.remove(dirRel, { baseDir: APP_CONFIG, recursive: true });
  } catch (error) {
    await bestEffortLogError(`[backup] delete failed (${id}): ${formatUnknownError(error)}`);
  }
}
