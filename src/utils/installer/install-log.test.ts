import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendInstallLogEntry,
  getInstallLogRetentionCutoffMs,
  INSTALL_LOG_RETENTION_DAYS,
  loadInstallLog,
  pruneInstallLogEntries,
  type InstallLogEntry,
} from './install-log';

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppConfig: 1 },
  exists: vi.fn(async (path: string) => mocks.files.has(path)),
  readTextFile: vi.fn(async (path: string) => {
    const content = mocks.files.get(path);
    if (content === undefined) throw new Error(`missing ${path}`);
    return content;
  }),
  writeTextFile: vi.fn(async (path: string, content: string) => {
    mocks.files.set(path, content);
  }),
  rename: vi.fn(async (from: string, to: string) => {
    const content = mocks.files.get(from);
    if (content === undefined) throw new Error(`missing ${from}`);
    mocks.files.set(to, content);
    mocks.files.delete(from);
  }),
  remove: vi.fn(async (path: string) => {
    mocks.files.delete(path);
  }),
}));

vi.mock('../aviutl2Profiles', () => ({
  ensureAviutl2ProfilesLoaded: vi.fn(async () => undefined),
  getActiveProfileIdSync: () => 'default',
  requireActiveProfileId: vi.fn(async () => 'default'),
}));

vi.mock('../logging', () => ({
  bestEffortLogError: vi.fn(async () => undefined),
}));

function makeEntry(id: string, localYear: number, localMonth: number, localDay: number, hour = 12): InstallLogEntry {
  return {
    id,
    packageId: `pkg.${id}`,
    packageName: `Pkg ${id}`,
    action: 'install',
    fromVersion: '',
    toVersion: '1.0.0',
    status: 'success',
    timestamp: new Date(localYear, localMonth - 1, localDay, hour, 0, 0).toISOString(),
  };
}

beforeEach(() => {
  mocks.files.clear();
});

describe('install-log 10-day retention', () => {
  it('computes the local start-of-day cutoff covering 10 calendar days including today', () => {
    expect(INSTALL_LOG_RETENTION_DAYS).toBe(10);
    const now = new Date(2026, 11, 25, 15, 30, 0);
    const cutoff = new Date(getInstallLogRetentionCutoffMs(now));
    expect(cutoff.getFullYear()).toBe(2026);
    expect(cutoff.getMonth()).toBe(11);
    expect(cutoff.getDate()).toBe(16);
    expect(cutoff.getHours()).toBe(0);
    expect(cutoff.getMinutes()).toBe(0);
    expect(cutoff.getSeconds()).toBe(0);
  });

  it('prunes entries older than 10 days from the bottom (oldest dates) and drops them day by day', () => {
    const day25 = makeEntry('d25', 2026, 12, 25, 10);
    const day20 = makeEntry('d20', 2026, 12, 20, 10);
    const day16Early = makeEntry('d16', 2026, 12, 16, 0);
    const day15Late: InstallLogEntry = {
      ...makeEntry('d15', 2026, 12, 15, 23),
      timestamp: new Date(2026, 11, 15, 23, 59, 59, 999).toISOString(),
    };
    const day10 = makeEntry('d10', 2026, 12, 10, 12);
    const invalidTs: InstallLogEntry = { ...makeEntry('bad', 2026, 12, 25), timestamp: 'not-a-date' };

    const onDec25 = pruneInstallLogEntries(
      [day10, day16Early, day25, day15Late, day20, invalidTs],
      new Date(2026, 11, 25, 18, 0, 0),
    );
    expect(onDec25.map((e) => e.id)).toEqual(['d25', 'd20', 'd16']);

    const onDec26 = pruneInstallLogEntries(onDec25, new Date(2026, 11, 26, 0, 1, 0));
    expect(onDec26.map((e) => e.id)).toEqual(['d25', 'd20']);
  });

  it('keeps expired entries that still reference an overwrite backupDir so backups are never orphaned', () => {
    const oldWithBackup: InstallLogEntry = {
      ...makeEntry('old-backup', 2026, 12, 1, 10),
      action: 'update',
      backupMode: true,
      backupDir: 'C:\\AviUtl2\\data\\.backup\\pkg.old\\20261201',
    };
    const oldPlain = makeEntry('old-plain', 2026, 12, 1, 9);
    const recent = makeEntry('recent', 2026, 12, 25, 10);

    const pruned = pruneInstallLogEntries([oldPlain, oldWithBackup, recent], new Date(2026, 11, 25, 18, 0, 0));
    expect(pruned.map((e) => e.id)).toEqual(['recent', 'old-backup']);
  });

  it('prunes expired entries on loadInstallLog and appendInstallLogEntry and persists the cleaned log', async () => {
    const now = new Date();
    const recent = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2, 10, 0, 0).toISOString();
    const expired = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 12, 10, 0, 0).toISOString();

    mocks.files.set(
      'install-log-default.json',
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: 'recent-1',
            packageId: 'pkg.recent',
            packageName: 'Recent',
            action: 'install',
            fromVersion: '',
            toVersion: '1.0.0',
            status: 'success',
            timestamp: recent,
          },
          {
            id: 'expired-1',
            packageId: 'pkg.old',
            packageName: 'Old',
            action: 'install',
            fromVersion: '',
            toVersion: '0.9.0',
            status: 'success',
            timestamp: expired,
          },
        ],
      }),
    );

    const loaded = await loadInstallLog('default');
    expect(loaded.map((e) => e.id)).toEqual(['recent-1']);

    const appended = await appendInstallLogEntry(
      {
        packageId: 'pkg.new',
        packageName: 'New',
        action: 'update',
        fromVersion: '1.0.0',
        toVersion: '1.1.0',
        status: 'success',
      },
      'default',
    );
    expect(appended.map((e) => e.packageId)).toEqual(['pkg.new', 'pkg.recent']);
    const saved = JSON.parse(mocks.files.get('install-log-default.json') || '{}') as { entries: InstallLogEntry[] };
    expect(saved.entries.map((e) => e.packageId)).toEqual(['pkg.new', 'pkg.recent']);
  });
});
