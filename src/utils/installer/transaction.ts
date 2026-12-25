import * as tauriPath from '@tauri-apps/api/path';
import * as tauriFs from '@tauri-apps/plugin-fs';
import { formatUnknownError } from '../errors';
import { bestEffortLogError } from '../logging';
import { copyPattern, deletePath } from './fs-ops';
import { normalizePathForCompare, safeSegment } from './path-helpers';

const RECOVERY_STASH_ROOT = 'recovery-stashes';

function createUniqueStamp(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(16).slice(2, 10);
  return `${Date.now()}_${randomPart}`;
}

function baseName(path: string): string {
  const parts = String(path || '')
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/);
  return parts[parts.length - 1] || 'item';
}

export async function isDirectoryPath(absPath: string): Promise<boolean> {
  try {
    await tauriFs.readDir(absPath);
    return true;
  } catch {
    return false;
  }
}

/** copy_item_js と同じ規則で fromPath を toDir へコピーした際の全コピー先ファイル絶対パスを事前に列挙する */
export async function collectCopyDestinationFiles(fromPath: string, toDir: string): Promise<string[]> {
  const src = String(fromPath || '').trim();
  const dst = String(toDir || '').trim();
  if (!src || !dst) return [];
  if (!(await tauriFs.exists(src))) return [];

  if (!(await isDirectoryPath(src))) {
    const fileName = baseName(src);
    return fileName ? [await tauriPath.join(dst, fileName)] : [];
  }

  const results: string[] = [];
  const walk = async (currentSrc: string, currentDst: string): Promise<void> => {
    const entries = await tauriFs.readDir(currentSrc);
    for (const entry of entries) {
      const name = String(entry?.name || '').trim();
      if (!name) continue;
      const childSrc = await tauriPath.join(currentSrc, name);
      const childDst = await tauriPath.join(currentDst, name);
      const isDir = entry.isDirectory === true || (await isDirectoryPath(childSrc));
      if (isDir) {
        await walk(childSrc, childDst);
      } else {
        results.push(childDst);
      }
    }
  };

  await walk(src, dst);
  return results;
}

/** 指定パス配下の実在ファイル絶対パスを再帰列挙する。ディレクトリへの copyFile 失敗を防ぐため */
export async function collectExistingFilesInPath(absPath: string): Promise<string[]> {
  const target = String(absPath || '').trim();
  if (!target || !(await tauriFs.exists(target))) return [];
  if (!(await isDirectoryPath(target))) return [target];
  const results: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await tauriFs.readDir(dir);
    for (const entry of entries) {
      const name = String(entry?.name || '').trim();
      if (!name) continue;
      const child = await tauriPath.join(dir, name);
      const isDir = entry.isDirectory === true || (await isDirectoryPath(child));
      if (isDir) {
        await walk(child);
      } else {
        results.push(child);
      }
    }
  };
  await walk(target);
  return results;
}

/** installer-tmp 外の永続リカバリ領域に操作固有の退避ディレクトリを作成する。一時清掃では削除されない */
export async function createRecoveryStashDir(
  profileId: string,
  packageId: string,
  kind: string,
  baseDirOverride?: string,
): Promise<string> {
  const basePath = baseDirOverride?.trim() || (await tauriPath.appConfigDir());
  const dir = await tauriPath.join(
    basePath,
    RECOVERY_STASH_ROOT,
    safeSegment(profileId || 'default', 'default'),
    safeSegment(packageId || 'package', 'package'),
    `${safeSegment(kind || 'op', 'op')}_${createUniqueStamp()}`,
  );
  return dir;
}

export interface TransactionEntry {
  originalPath: string;
  existed: boolean;
  isDirectory: boolean;
  stashPath: string | null;
}

export interface TransactionRollbackResult {
  ok: boolean;
  failures: string[];
  stashDir: string;
  preservedStash: boolean;
}

/** パッケージ操作 (新規インストール/更新/削除/ロールバック) のファイル変更を元の状態へ巻き戻せるよう管理する */
export class PackageFileTransaction {
  readonly stashDir: string;
  private readonly entries: TransactionEntry[] = [];
  private readonly trackedKeys = new Set<string>();
  private stashCreated = false;
  private preserved = false;

  constructor(stashDir: string) {
    this.stashDir = stashDir;
  }

  get trackedCount(): number {
    return this.entries.length;
  }

  get isStashPreserved(): boolean {
    return this.preserved;
  }

  private async ensureStashDir(): Promise<void> {
    if (this.stashCreated) return;
    await tauriFs.mkdir(this.stashDir, { recursive: true });
    this.stashCreated = true;
  }

  /** 書き込み/上書き/削除前に現在状態を記録して退避する。記録済みパスは初回スナップショットを保持する */
  async stagePath(absPath: string): Promise<TransactionEntry | null> {
    const target = String(absPath || '').trim();
    if (!target) return null;
    const key = normalizePathForCompare(target);
    if (this.trackedKeys.has(key)) return null;

    const exists = await tauriFs.exists(target);
    if (!exists) {
      const entry: TransactionEntry = {
        originalPath: target,
        existed: false,
        isDirectory: false,
        stashPath: null,
      };
      this.trackedKeys.add(key);
      this.entries.push(entry);
      return entry;
    }

    await this.ensureStashDir();
    const isDir = await isDirectoryPath(target);
    const idx = this.entries.length;
    const stashPath = await tauriPath.join(this.stashDir, `${idx}_${safeSegment(baseName(target))}`);
    if (isDir) {
      await tauriFs.mkdir(stashPath, { recursive: true });
      await copyPattern(target, stashPath);
    } else {
      await tauriFs.copyFile(target, stashPath);
    }

    const entry: TransactionEntry = {
      originalPath: target,
      existed: true,
      isDirectory: isDir,
      stashPath,
    };
    this.trackedKeys.add(key);
    this.entries.push(entry);
    return entry;
  }

  async stagePaths(paths: readonly string[]): Promise<void> {
    for (const p of paths) {
      await this.stagePath(p);
    }
  }

  async rollback(logTag: string): Promise<TransactionRollbackResult> {
    const failures: string[] = [];
    for (const entry of this.entries.toReversed()) {
      try {
        if (entry.existed && entry.stashPath) {
          if (entry.isDirectory) {
            if (await tauriFs.exists(entry.originalPath)) {
              await tauriFs.remove(entry.originalPath, { recursive: true });
            }
            await tauriFs.mkdir(entry.originalPath, { recursive: true });
            await copyPattern(entry.stashPath, entry.originalPath);
          } else {
            const parentDir = await tauriPath.dirname(entry.originalPath);
            if (parentDir) {
              await tauriFs.mkdir(parentDir, { recursive: true });
            }
            // 通常ファイルは先に削除せず直接上書きし copyFile 失敗時に元ファイルを消失させない
            if ((await tauriFs.exists(entry.originalPath)) && (await isDirectoryPath(entry.originalPath))) {
              await tauriFs.remove(entry.originalPath, { recursive: true });
            }
            await tauriFs.copyFile(entry.stashPath, entry.originalPath);
          }
        } else if (!entry.existed) {
          if (await tauriFs.exists(entry.originalPath)) {
            await deletePath(entry.originalPath);
          }
        }
      } catch (error: unknown) {
        this.preserved = true;
        const msg = `${entry.originalPath}: ${formatUnknownError(error)}`;
        failures.push(msg);
        await bestEffortLogError(`[${logTag}] rollback failed (${msg})`);
      }
    }

    if (failures.length > 0) {
      this.preserved = true;
      return {
        ok: false,
        failures,
        stashDir: this.stashDir,
        preservedStash: this.stashCreated,
      };
    }

    await this.cleanup();
    return {
      ok: true,
      failures: [],
      stashDir: this.stashDir,
      preservedStash: false,
    };
  }

  async commit(): Promise<void> {
    if (this.preserved) return;
    await this.cleanup();
  }

  async cleanup(): Promise<void> {
    if (!this.stashCreated || this.preserved) return;
    try {
      if (await tauriFs.exists(this.stashDir)) {
        await tauriFs.remove(this.stashDir, { recursive: true });
      }
      this.stashCreated = false;
    } catch (error: unknown) {
      await bestEffortLogError(`[transaction] cleanup stash failed (${this.stashDir}): ${formatUnknownError(error)}`);
    }
  }
}
