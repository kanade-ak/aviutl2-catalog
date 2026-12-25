import * as tauriFs from '@tauri-apps/plugin-fs';
import { ensureAviutl2ProfilesLoaded, getActiveProfileIdSync, requireActiveProfileId } from '../aviutl2Profiles';
import { bestEffortLogError } from '../logging';
import { formatUnknownError } from '../errors';
import { safeSegment } from './path-helpers';

const MAX_ENTRIES = 500;
export const INSTALL_LOG_RETENTION_DAYS = 10;
const APP_CONFIG = tauriFs.BaseDirectory.AppConfig;

/** 当日を含む直近 retentionDays 日分のローカル 00:00 を返す */
export function getInstallLogRetentionCutoffMs(
  now: Date = new Date(),
  retentionDays: number = INSTALL_LOG_RETENTION_DAYS,
): number {
  const safeDays = Math.max(1, Math.floor(retentionDays));
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  cutoff.setDate(cutoff.getDate() - (safeDays - 1));
  return cutoff.getTime();
}

/** 履歴を新しい順に並べ保持期間外を除外する。backupDir を持つ履歴は復元手段を失わないよう保持する */
export function pruneInstallLogEntries(
  entries: readonly InstallLogEntry[],
  now: Date = new Date(),
  retentionDays: number = INSTALL_LOG_RETENTION_DAYS,
): InstallLogEntry[] {
  const cutoffMs = getInstallLogRetentionCutoffMs(now, retentionDays);
  return entries
    .filter((entry) => {
      const ts = Date.parse(entry.timestamp);
      if (!Number.isFinite(ts)) return false;
      if (typeof entry.backupDir === 'string' && entry.backupDir.trim().length > 0) {
        return true;
      }
      return ts >= cutoffMs;
    })
    .toSorted((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
    .slice(0, MAX_ENTRIES);
}

export type InstallLogAction = 'install' | 'update' | 'rollback' | 'uninstall' | 'launch';
export type InstallLogStatus = 'success' | 'failed';

export interface InstallLogEntry {
  id: string;
  packageId: string;
  packageName: string;
  action: InstallLogAction;
  fromVersion: string;
  toVersion: string;
  status: InstallLogStatus;
  error?: string;
  timestamp: string;
  backupMode?: boolean;
  // バックアップモード ON の更新で作成した退避先 (.backup 配下の絶対パス)
  backupDir?: string;
  // AviUtl2 起動ログの環境名
  environmentName?: string;
}

export type InstallLogEntryInput = Omit<InstallLogEntry, 'id' | 'timestamp'> & { timestamp?: string };

let mutationQueue: Promise<unknown> = Promise.resolve();
const warningListeners = new Set<(message: string) => void>();

export function subscribeInstallLogWarnings(listener: (message: string) => void): () => void {
  warningListeners.add(listener);
  return () => {
    warningListeners.delete(listener);
  };
}

export function notifyInstallLogWarning(message: string): void {
  const text = String(message || '').trim();
  if (!text) return;
  warningListeners.forEach((listener) => {
    try {
      listener(text);
    } catch {}
  });
}

function logFileNameForProfile(profileId: string): string {
  return `install-log-${safeSegment(profileId, 'default')}.json`;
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

function parseEntries(raw: string): InstallLogEntry[] {
  const parsed = JSON.parse(raw || '{}');
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) {
    throw new Error('install log root shape is invalid');
  }
  return parsed.entries.filter(
    (entry: unknown): entry is InstallLogEntry =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      typeof (entry as InstallLogEntry).packageId === 'string' &&
      typeof (entry as InstallLogEntry).action === 'string',
  );
}

async function quarantineCorruptLogFile(fileName: string, reason: unknown): Promise<void> {
  const backupName = `${fileName}.corrupt-${Date.now()}.bak`;
  try {
    await tauriFs.rename(fileName, backupName, {
      oldPathBaseDir: APP_CONFIG,
      newPathBaseDir: APP_CONFIG,
    });
    await bestEffortLogError(
      `[install-log] corrupt log quarantined (${fileName} -> ${backupName}): ${formatUnknownError(reason)}`,
    );
  } catch (renameError: unknown) {
    await bestEffortLogError(
      `[install-log] corrupt log detected (${fileName}), quarantine failed: ${formatUnknownError(renameError)} (cause: ${formatUnknownError(reason)})`,
    );
  }
}

async function readLogFile(
  fileName: string,
  options: { quarantineOnCorrupt?: boolean; throwOnReadError?: boolean } = {},
): Promise<InstallLogEntry[] | null> {
  const { quarantineOnCorrupt = false, throwOnReadError = false } = options;
  try {
    const has = await tauriFs.exists(fileName, { baseDir: APP_CONFIG });
    if (!has) return null;
    const raw = await tauriFs.readTextFile(fileName, { baseDir: APP_CONFIG });
    try {
      return parseEntries(raw);
    } catch (parseError: unknown) {
      if (quarantineOnCorrupt) {
        await quarantineCorruptLogFile(fileName, parseError);
      } else {
        await bestEffortLogError(`[install-log] parse failed (${fileName}): ${formatUnknownError(parseError)}`);
      }
      return null;
    }
  } catch (readError: unknown) {
    await bestEffortLogError(`[install-log] read failed (${fileName}): ${formatUnknownError(readError)}`);
    if (throwOnReadError) {
      throw readError;
    }
    return null;
  }
}

async function writeLogFile(fileName: string, entries: InstallLogEntry[]): Promise<void> {
  const tmpName = `.${fileName}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  const content = JSON.stringify({ version: 1, entries }, null, 2);
  try {
    await tauriFs.writeTextFile(tmpName, content, { baseDir: APP_CONFIG });
    await tauriFs.rename(tmpName, fileName, {
      oldPathBaseDir: APP_CONFIG,
      newPathBaseDir: APP_CONFIG,
    });
  } catch (error: unknown) {
    try {
      if (await tauriFs.exists(tmpName, { baseDir: APP_CONFIG })) {
        await tauriFs.remove(tmpName, { baseDir: APP_CONFIG });
      }
    } catch {}
    throw error;
  }
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const queued = mutationQueue.catch(() => undefined).then(task);
  mutationQueue = queued.catch(() => undefined);
  return queued;
}

export async function loadInstallLog(explicitProfileId?: string): Promise<InstallLogEntry[]> {
  try {
    const profileId = await resolveProfileId(explicitProfileId, false);
    const fileName = logFileNameForProfile(profileId);
    const entries = await readLogFile(fileName, { quarantineOnCorrupt: false, throwOnReadError: false });
    if (!entries) return [];
    const pruned = pruneInstallLogEntries(entries);
    if (pruned.length < entries.length) {
      // 保持期間を過ぎた履歴はディスクからも自動削除する
      void enqueue(async () => {
        try {
          const latest = await readLogFile(fileName, { quarantineOnCorrupt: false, throwOnReadError: true });
          if (!latest) return;
          const next = pruneInstallLogEntries(latest);
          if (next.length < latest.length) {
            await writeLogFile(fileName, next);
          }
        } catch (pruneError: unknown) {
          await bestEffortLogError(`[install-log] prune write failed: ${formatUnknownError(pruneError)}`);
        }
      });
    }
    return pruned;
  } catch (error) {
    await bestEffortLogError(`[install-log] load failed: ${formatUnknownError(error)}`);
    return [];
  }
}

export async function appendInstallLogEntry(
  input: InstallLogEntryInput,
  explicitProfileId?: string,
): Promise<InstallLogEntry[]> {
  const profileId = await resolveProfileId(explicitProfileId, true);
  const entry: InstallLogEntry = {
    id: `log-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    packageId: input.packageId,
    packageName: input.packageName || input.packageId,
    action: input.action,
    fromVersion: input.fromVersion || '',
    toVersion: input.toVersion || '',
    status: input.status,
    error: input.error,
    timestamp: input.timestamp || new Date().toISOString(),
    backupMode: input.backupMode,
    backupDir: input.backupDir,
    environmentName: input.environmentName,
  };
  return await enqueue(async () => {
    const fileName = logFileNameForProfile(profileId);
    const existing = (await readLogFile(fileName, { quarantineOnCorrupt: true, throwOnReadError: true })) ?? [];
    const next = pruneInstallLogEntries([entry, ...existing]);
    try {
      await writeLogFile(fileName, next);
    } catch (error) {
      await bestEffortLogError(`[install-log] write failed: ${formatUnknownError(error)}`);
      throw error;
    }
    return next;
  });
}

export async function clearInstallLog(explicitProfileId?: string): Promise<void> {
  const profileId = await resolveProfileId(explicitProfileId, true);
  await enqueue(async () => {
    try {
      await writeLogFile(logFileNameForProfile(profileId), []);
    } catch (error) {
      await bestEffortLogError(`[install-log] clear failed: ${formatUnknownError(error)}`);
      throw error;
    }
  });
}
