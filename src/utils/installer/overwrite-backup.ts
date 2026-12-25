import * as tauriPath from '@tauri-apps/api/path';
import * as tauriFs from '@tauri-apps/plugin-fs';
import { requireActiveProfileId } from '../aviutl2Profiles';
import { formatUnknownError } from '../errors';
import { ensureExtensionSettingsLoadedStrict, getBackupDirSync } from '../extensionSettings';
import { ipc } from '../invokeIpc';
import { bestEffortLogError } from '../logging';
import { normalizePathForCompare, safeSegment } from './path-helpers';
import { collectExistingFilesInPath } from './transaction';

export interface OverwriteBackupFile {
  originalPath: string;
  backupFile: string;
}

export interface OverwriteBackupManifest {
  profileId: string;
  packageId: string;
  packageName: string;
  fromVersion: string;
  toVersion: string;
  createdAt: string;
  backupDir: string;
  fromFiles: string[];
  toFiles: string[];
  addedCandidateFiles: string[];
  files: OverwriteBackupFile[];
  hasExternalInstaller?: boolean;
}

export interface OverwriteRestoreTransaction {
  restoredCount: number;
  preRestoreDir: string;
  commit: () => Promise<void>;
  rollback: () => Promise<void>;
}

const MANIFEST_FILE = 'manifest.json';
const MAX_OVERWRITE_BACKUPS_PER_PACKAGE = 3;

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || 'file';
}

async function writeTextFileAtomicAbs(filePath: string, content: string): Promise<void> {
  const tmpPath = `${filePath}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    await tauriFs.writeTextFile(tmpPath, content);
    await tauriFs.rename(tmpPath, filePath);
  } catch (error: unknown) {
    try {
      if (await tauriFs.exists(tmpPath)) {
        await tauriFs.remove(tmpPath);
      }
    } catch {}
    throw error;
  }
}

export async function resolveOverwriteBackupRootDir(): Promise<string> {
  await ensureExtensionSettingsLoadedStrict();
  const custom = getBackupDirSync().trim();
  if (custom) return custom;
  const dirs = await ipc.getAppDirs();
  const dataDir = typeof dirs?.aviutl2_data === 'string' ? dirs.aviutl2_data.trim() : '';
  if (!dataDir) throw new Error('AviUtl2 data directory is not configured');
  return await tauriPath.join(dataDir, '.backup');
}

function parseManifest(raw: string, backupDir: string): OverwriteBackupManifest | null {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.profileId !== 'string' || !parsed.profileId) return null;
    if (typeof parsed.packageId !== 'string' || typeof parsed.createdAt !== 'string') return null;
    if (!Array.isArray(parsed.files)) return null;
    if (!Array.isArray(parsed.addedCandidateFiles)) return null;
    const files = (parsed.files as unknown[]).filter(
      (file): file is OverwriteBackupFile =>
        Boolean(file) &&
        typeof file === 'object' &&
        typeof (file as OverwriteBackupFile).originalPath === 'string' &&
        typeof (file as OverwriteBackupFile).backupFile === 'string',
    );
    return {
      profileId: parsed.profileId,
      packageId: parsed.packageId,
      packageName: typeof parsed.packageName === 'string' ? parsed.packageName : parsed.packageId,
      fromVersion: typeof parsed.fromVersion === 'string' ? parsed.fromVersion : '',
      toVersion: typeof parsed.toVersion === 'string' ? parsed.toVersion : '',
      createdAt: parsed.createdAt,
      backupDir: typeof parsed.backupDir === 'string' && parsed.backupDir ? parsed.backupDir : backupDir,
      fromFiles: Array.isArray(parsed.fromFiles) ? parsed.fromFiles.filter((p: unknown) => typeof p === 'string') : [],
      toFiles: Array.isArray(parsed.toFiles) ? parsed.toFiles.filter((p: unknown) => typeof p === 'string') : [],
      addedCandidateFiles: parsed.addedCandidateFiles.filter((p: unknown) => typeof p === 'string'),
      files,
      ...(parsed.hasExternalInstaller === true ? { hasExternalInstaller: true } : {}),
    };
  } catch {
    return null;
  }
}

async function readManifest(backupDir: string): Promise<OverwriteBackupManifest | null> {
  try {
    const manifestPath = await tauriPath.join(backupDir, MANIFEST_FILE);
    if (!(await tauriFs.exists(manifestPath))) return null;
    return parseManifest(await tauriFs.readTextFile(manifestPath), backupDir);
  } catch {
    return null;
  }
}

export async function deleteOverwriteBackupDir(backupDir: string): Promise<void> {
  try {
    if (backupDir && (await tauriFs.exists(backupDir))) {
      await tauriFs.remove(backupDir, { recursive: true });
    }
  } catch (error: unknown) {
    await bestEffortLogError(`[overwrite-backup] cleanup failed (${backupDir}): ${formatUnknownError(error)}`);
  }
}

async function pruneOldOverwriteBackups(
  rootDir: string,
  profileId: string,
  packageId: string,
  keepBackupDir: string,
): Promise<void> {
  const packagePath = await tauriPath.join(rootDir, safeSegment(packageId));
  const keepKey = normalizePathForCompare(keepBackupDir);
  try {
    if (!(await tauriFs.exists(packagePath))) return;
    const entries = await tauriFs.readDir(packagePath);
    const items: Array<{ path: string; createdAt: number }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory) continue;
      const candidatePath = await tauriPath.join(packagePath, entry.name);
      const manifest = await readManifest(candidatePath);
      if (manifest && manifest.profileId === profileId) {
        items.push({ path: candidatePath, createdAt: Date.parse(manifest.createdAt) || 0 });
      }
    }
    items.sort((a, b) => b.createdAt - a.createdAt);
    for (const stale of items.slice(MAX_OVERWRITE_BACKUPS_PER_PACKAGE)) {
      if (normalizePathForCompare(stale.path) === keepKey) continue;
      try {
        await tauriFs.remove(stale.path, { recursive: true });
      } catch (error: unknown) {
        await bestEffortLogError(
          `[overwrite-backup ${packageId}] prune failed (${stale.path}): ${formatUnknownError(error)}`,
        );
      }
    }
  } catch (error: unknown) {
    await bestEffortLogError(`[overwrite-backup ${packageId}] prune scan failed: ${formatUnknownError(error)}`);
  }
}

async function removeOriginalsWithRollback(
  entries: readonly OverwriteBackupFile[],
  packageId: string,
  backupDir: string,
): Promise<{ preserved: boolean }> {
  const removed: OverwriteBackupFile[] = [];
  try {
    for (const entry of entries) {
      await tauriFs.remove(entry.originalPath);
      removed.push(entry);
    }
    return { preserved: false };
  } catch (removeError: unknown) {
    const failedRollbacks: string[] = [];
    for (const entry of removed) {
      try {
        const parentDir = await tauriPath.dirname(entry.originalPath);
        if (parentDir) await tauriFs.mkdir(parentDir, { recursive: true });
        await tauriFs.copyFile(entry.backupFile, entry.originalPath);
      } catch (rollbackError: unknown) {
        failedRollbacks.push(`${entry.originalPath}: ${formatUnknownError(rollbackError)}`);
        await bestEffortLogError(
          `[overwrite-backup ${packageId}] rollback after remove failure failed (${entry.originalPath}): ${formatUnknownError(rollbackError)}`,
        );
      }
    }
    if (failedRollbacks.length > 0) {
      const err = new Error(
        `Failed to remove original files and could not restore some files (${failedRollbacks.join(', ')}); backup preserved at: ${backupDir}`,
        { cause: removeError },
      );
      (err as Error & { preserveBackupDir?: boolean }).preserveBackupDir = true;
      throw err;
    }
    throw removeError;
  }
}

export async function createOverwriteBackup(params: {
  profileId?: string;
  packageId: string;
  packageName: string;
  fromVersion: string;
  toVersion: string;
  fromFiles: string[];
  toFiles: string[];
  removeOriginals?: boolean;
  hasExternalInstaller?: boolean;
}): Promise<OverwriteBackupManifest | null> {
  const packageId = String(params.packageId || '').trim();
  if (!packageId) return null;
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...params.fromFiles, ...params.toFiles]) {
    const path = String(raw || '').trim();
    if (!path) continue;
    const key = normalizePathForCompare(path);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(path);
  }
  if (candidates.length === 0) return null;

  let profileId = String(params.profileId || '').trim();
  if (!profileId) {
    profileId = await requireActiveProfileId();
  }

  const rootDir = await resolveOverwriteBackupRootDir();
  const stamp = `${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
  const dirName = `${stamp}_${safeSegment(params.fromVersion || 'unknown')}_${safeSegment(params.toVersion || 'latest')}`;
  const backupDir = await tauriPath.join(rootDir, safeSegment(packageId), dirName);
  const filesDir = await tauriPath.join(backupDir, 'files');

  const fromKeys = new Set(params.fromFiles.map(normalizePathForCompare));
  const files: OverwriteBackupFile[] = [];
  const addedCandidateFiles: string[] = [];
  const existingKeys = new Set<string>();
  let preserveBackupDir = false;

  try {
    await tauriFs.mkdir(filesDir, { recursive: true });
    // 元ファイルを消す前に全対象をコピーする (ディレクトリは配下ファイルへ展開する)
    for (const candidatePath of candidates) {
      const key = normalizePathForCompare(candidatePath);
      const exists = await tauriFs.exists(candidatePath);
      if (!exists) {
        if (!fromKeys.has(key)) {
          addedCandidateFiles.push(candidatePath);
        }
        continue;
      }
      const existingFiles = await collectExistingFilesInPath(candidatePath);
      for (const originalPath of existingFiles) {
        const fileKey = normalizePathForCompare(originalPath);
        if (existingKeys.has(fileKey)) continue;
        existingKeys.add(fileKey);
        const backupFile = await tauriPath.join(filesDir, `${files.length}_${safeSegment(baseName(originalPath))}`);
        await tauriFs.copyFile(originalPath, backupFile);
        files.push({ originalPath, backupFile });
      }
    }
    const filteredAdded = addedCandidateFiles.filter((p) => !existingKeys.has(normalizePathForCompare(p)));
    // 既存ファイルが 0 件でも新規追加候補があればマニフェストを保存する
    if (files.length === 0 && filteredAdded.length === 0) {
      await deleteOverwriteBackupDir(backupDir);
      return null;
    }

    // 元ファイル削除前に manifest.json を書き込み完了する
    const manifest: OverwriteBackupManifest = {
      profileId,
      packageId,
      packageName: String(params.packageName || packageId),
      fromVersion: String(params.fromVersion || ''),
      toVersion: String(params.toVersion || ''),
      createdAt: new Date().toISOString(),
      backupDir,
      fromFiles: params.fromFiles,
      toFiles: params.toFiles,
      addedCandidateFiles: filteredAdded,
      files,
      ...(params.hasExternalInstaller ? { hasExternalInstaller: true } : {}),
    };
    await writeTextFileAtomicAbs(await tauriPath.join(backupDir, MANIFEST_FILE), JSON.stringify(manifest, null, 2));

    // コピーと manifest 保存の確定後に元ファイルを削除する (外部インストーラー上書き時は残す)
    // 途中失敗時は即座に書き戻し1件でも失敗したら退避ディレクトリを保護する
    if (params.removeOriginals !== false && files.length > 0) {
      try {
        await removeOriginalsWithRollback(files, packageId, backupDir);
      } catch (removeError: unknown) {
        if ((removeError as Error & { preserveBackupDir?: boolean })?.preserveBackupDir) {
          preserveBackupDir = true;
        }
        throw removeError;
      }
    }
    await pruneOldOverwriteBackups(rootDir, profileId, packageId, backupDir);
    return manifest;
  } catch (error: unknown) {
    if (!preserveBackupDir) {
      await deleteOverwriteBackupDir(backupDir);
    }
    await bestEffortLogError(`[overwrite-backup ${packageId}] create failed: ${formatUnknownError(error)}`);
    throw error;
  }
}

/** 後続の copy/delete ステップで判明した実変更パスを既存の上書きバックアップへ追記して退避する */
export async function extendOverwriteBackup(
  manifest: OverwriteBackupManifest,
  extraTargetPaths: readonly string[],
  options?: { removeOriginals?: boolean },
): Promise<OverwriteBackupManifest> {
  if (!extraTargetPaths.length) return manifest;
  const knownKeys = new Set<string>([
    ...manifest.files.map((f) => normalizePathForCompare(f.originalPath)),
    ...manifest.addedCandidateFiles.map(normalizePathForCompare),
  ]);
  const filesDir = await tauriPath.join(manifest.backupDir, 'files');
  const nextFiles = [...manifest.files];
  const nextToFiles = [...manifest.toFiles];
  const nextAdded = [...manifest.addedCandidateFiles];
  const newlyBackedUp: OverwriteBackupFile[] = [];
  let changed = false;

  await tauriFs.mkdir(filesDir, { recursive: true });

  for (const raw of extraTargetPaths) {
    const candidatePath = String(raw || '').trim();
    if (!candidatePath) continue;
    const key = normalizePathForCompare(candidatePath);
    if (knownKeys.has(key)) continue;

    const exists = await tauriFs.exists(candidatePath);
    if (!exists) {
      knownKeys.add(key);
      nextToFiles.push(candidatePath);
      nextAdded.push(candidatePath);
      changed = true;
      continue;
    }
    const existingFiles = await collectExistingFilesInPath(candidatePath);
    for (const originalPath of existingFiles) {
      const fileKey = normalizePathForCompare(originalPath);
      if (knownKeys.has(fileKey)) continue;
      knownKeys.add(fileKey);
      nextToFiles.push(originalPath);
      changed = true;
      const index = nextFiles.length;
      const backupFile = await tauriPath.join(filesDir, `${index}_${safeSegment(baseName(originalPath))}`);
      await tauriFs.copyFile(originalPath, backupFile);
      const entry: OverwriteBackupFile = { originalPath, backupFile };
      nextFiles.push(entry);
      newlyBackedUp.push(entry);
    }
  }

  if (!changed) return manifest;

  const updated: OverwriteBackupManifest = {
    ...manifest,
    toFiles: nextToFiles,
    addedCandidateFiles: nextAdded,
    files: nextFiles,
  };
  await writeTextFileAtomicAbs(
    await tauriPath.join(manifest.backupDir, MANIFEST_FILE),
    JSON.stringify(updated, null, 2),
  );

  if (options?.removeOriginals === true && newlyBackedUp.length > 0) {
    await removeOriginalsWithRollback(newlyBackedUp, manifest.packageId, manifest.backupDir);
  }
  return updated;
}

export async function listOverwriteBackups(profileId: string): Promise<OverwriteBackupManifest[]> {
  let rootDir = '';
  try {
    rootDir = await resolveOverwriteBackupRootDir();
    if (!(await tauriFs.exists(rootDir))) return [];
  } catch {
    return [];
  }
  const manifests: OverwriteBackupManifest[] = [];
  try {
    const packageDirs = await tauriFs.readDir(rootDir);
    for (const packageDir of packageDirs) {
      if (!packageDir.isDirectory) continue;
      const packagePath = await tauriPath.join(rootDir, packageDir.name);
      let backupDirs: Awaited<ReturnType<typeof tauriFs.readDir>> = [];
      try {
        backupDirs = await tauriFs.readDir(packagePath);
      } catch {
        continue;
      }
      for (const backupDirEntry of backupDirs) {
        if (!backupDirEntry.isDirectory) continue;
        const backupPath = await tauriPath.join(packagePath, backupDirEntry.name);
        const manifest = await readManifest(backupPath);
        if (manifest && manifest.profileId === profileId) {
          manifests.push(manifest);
        }
      }
    }
  } catch (error: unknown) {
    await bestEffortLogError(`[overwrite-backup] list failed: ${formatUnknownError(error)}`);
    return manifests;
  }
  return manifests.toSorted((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}

/** 上書きバックアップ復元のトランザクションを開始する。commit まで復元前状態を保持し rollback で戻せるようにする */
export async function beginRestoreOverwriteBackup(
  manifest: OverwriteBackupManifest,
): Promise<OverwriteRestoreTransaction> {
  const hasBackedUpFiles = Array.isArray(manifest?.files) && manifest.files.length > 0;
  const hasAddedCandidates = Array.isArray(manifest?.addedCandidateFiles) && manifest.addedCandidateFiles.length > 0;
  if (!manifest || (!hasBackedUpFiles && !hasAddedCandidates)) {
    throw new Error('backup manifest is empty');
  }
  // 変更前に全バックアップファイルの存在を確認する
  for (const file of manifest.files) {
    if (!(await tauriFs.exists(file.backupFile))) {
      throw new Error(`backup file is missing: ${file.backupFile}`);
    }
  }

  const preRestoreDir = await tauriPath.join(
    manifest.backupDir,
    `_pre_restore_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
  );
  const preRestoreBackups: Array<{ originalPath: string; stashPath: string | null }> = [];
  let preRestoreCreated = false;
  let preRestorePreserved = false;

  const ensurePreRestoreDir = async (): Promise<void> => {
    if (preRestoreCreated) return;
    await tauriFs.mkdir(preRestoreDir, { recursive: true });
    preRestoreCreated = true;
  };

  const rollback = async (): Promise<void> => {
    const rollbackFailures: string[] = [];
    for (const entry of preRestoreBackups.toReversed()) {
      try {
        if (entry.stashPath) {
          const parentDir = await tauriPath.dirname(entry.originalPath);
          if (parentDir) await tauriFs.mkdir(parentDir, { recursive: true });
          // 通常ファイルは先に削除せず直接上書きし copyFile 失敗時に既存ファイルを消失させない
          await tauriFs.copyFile(entry.stashPath, entry.originalPath);
        } else if (await tauriFs.exists(entry.originalPath)) {
          await tauriFs.remove(entry.originalPath);
        }
      } catch (rollbackError: unknown) {
        preRestorePreserved = true;
        const msg = `${entry.originalPath}: ${formatUnknownError(rollbackError)}`;
        rollbackFailures.push(msg);
        await bestEffortLogError(`[overwrite-backup] rollback partial restore failed (${msg})`);
      }
    }
    if (rollbackFailures.length > 0) {
      // 巻き戻しに失敗した場合は一時退避を削除せず失敗パスと保存場所を返す
      throw new Error(
        `Failed to rollback partial restore (${rollbackFailures.join(', ')}); pre-restore backup preserved at: ${preRestoreDir}`,
      );
    }
    if (preRestoreCreated) {
      await deleteOverwriteBackupDir(preRestoreDir);
      preRestoreCreated = false;
    }
  };

  const commit = async (): Promise<void> => {
    if (preRestorePreserved) return;
    if (preRestoreCreated) {
      await deleteOverwriteBackupDir(preRestoreDir);
      preRestoreCreated = false;
    }
    await deleteOverwriteBackupDir(manifest.backupDir);
  };

  const backedUpKeys = new Set(manifest.files.map((f) => normalizePathForCompare(f.originalPath)));
  let restoredCount = 0;

  try {
    // 退避時に存在しなかった新規追加ファイルを一時退避してから削除する
    for (let index = 0; index < manifest.addedCandidateFiles.length; index += 1) {
      const path = manifest.addedCandidateFiles[index];
      const key = normalizePathForCompare(path);
      if (backedUpKeys.has(key)) continue;
      if (!(await tauriFs.exists(path))) continue;
      await ensurePreRestoreDir();
      const stashPath = await tauriPath.join(preRestoreDir, `added_${index}_${safeSegment(baseName(path))}`);
      await tauriFs.copyFile(path, stashPath);
      preRestoreBackups.push({ originalPath: path, stashPath });
      await tauriFs.remove(path, { recursive: false });
    }

    // 現行ファイルを一時退避してからバックアップファイルを復元する
    for (let index = 0; index < manifest.files.length; index += 1) {
      const file = manifest.files[index];
      const parentDir = await tauriPath.dirname(file.originalPath);
      if (parentDir) await tauriFs.mkdir(parentDir, { recursive: true });

      let stashPath: string | null = null;
      if (await tauriFs.exists(file.originalPath)) {
        await ensurePreRestoreDir();
        stashPath = await tauriPath.join(preRestoreDir, `file_${index}_${safeSegment(baseName(file.originalPath))}`);
        await tauriFs.copyFile(file.originalPath, stashPath);
      }
      preRestoreBackups.push({ originalPath: file.originalPath, stashPath });
      await tauriFs.copyFile(file.backupFile, file.originalPath);
      restoredCount += 1;
    }
  } catch (applyError: unknown) {
    let rollbackError: unknown = null;
    try {
      await rollback();
    } catch (err: unknown) {
      rollbackError = err;
    }
    if (rollbackError) {
      throw new Error(`${formatUnknownError(applyError)} (${formatUnknownError(rollbackError)})`, {
        cause: applyError,
      });
    }
    throw applyError;
  }

  return {
    restoredCount,
    preRestoreDir,
    commit,
    rollback,
  };
}

export async function restoreOverwriteBackup(
  manifest: OverwriteBackupManifest,
  options?: { keepBackupDir?: boolean },
): Promise<number> {
  const tx = await beginRestoreOverwriteBackup(manifest);
  if (options?.keepBackupDir) {
    await deleteOverwriteBackupDir(tx.preRestoreDir);
    return tx.restoredCount;
  }
  await tx.commit();
  return tx.restoredCount;
}
