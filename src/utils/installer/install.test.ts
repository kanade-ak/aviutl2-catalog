import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runInstallerForItem } from './install';
import type { InstallerRunnableItem } from './types';

const mocks = vi.hoisted(() => ({
  stash: vi.fn(),
  release: vi.fn(),
  backupMode: vi.fn(() => false),
  createVersionBackup: vi.fn(),
  exists: vi.fn(async () => false),
  getAppDirs: vi.fn(async () => ({
    aviutl2_root: 'C:\\AviUtl2',
    aviutl2_data: 'C:\\AviUtl2\\data',
    plugin_dir: 'C:\\AviUtl2\\data\\Plugin',
    script_dir: 'C:\\AviUtl2\\data\\Script',
  })),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppConfig: 1 },
  exists: mocks.exists,
  readTextFile: vi.fn(async () => '[]'),
  writeTextFile: vi.fn(async () => undefined),
  mkdir: vi.fn(async () => undefined),
}));
vi.mock('../invokeIpc', () => ({
  ipc: {
    getAppDirs: mocks.getAppDirs,
    getInstalledMapCmd: vi.fn(async () => ({ 'author.package': '1.0.0' })),
    logCmd: vi.fn(async () => undefined),
  },
}));
vi.mock('./operation-lock', () => ({
  withPackageOperationLock: (task: () => Promise<void>) => task(),
}));
vi.mock('../aviutl2Profiles', () => ({
  acquireProfileOperationSession: vi.fn(async () => ({
    profileId: 'default',
    generation: 0,
    catalogGeneration: 0,
    token: 'token',
    release: mocks.release,
  })),
  assertActiveProfileMatches: vi.fn(),
}));
vi.mock('../extensionSettings', () => ({
  ensureExtensionSettingsLoadedStrict: vi.fn(),
  getBackupModeSync: mocks.backupMode,
}));
vi.mock('./backup', () => ({
  createVersionBackup: mocks.createVersionBackup,
  expandVersionFilePaths: vi.fn(async (files: Array<{ path: string }>) =>
    files.map((f) => f.path.replace('{pluginsDir}', 'C:\\AviUtl2\\data\\Plugin')),
  ),
}));
vi.mock('./runtime', () => ({
  ensureAviutlClosed: vi.fn(),
  ensureTmpDir: vi.fn(async () => 'C:\\Temp\\aviutl2'),
  deletePath: vi.fn(),
  ensureAbsolutePath: vi.fn((p: string) => p),
  ensurePathWithinAllowedRoots: vi.fn((p: string) => p),
  getAllowedOperationRoots: vi.fn(async () => ['C:\\AviUtl2', 'C:\\AviUtl2\\data\\Plugin', 'C:\\Temp\\aviutl2']),
  expandMacros: vi.fn(async (p: string) => p.replace('{pluginsDir}', 'C:\\AviUtl2\\data\\Plugin')),
}));
vi.mock('./transaction', () => ({
  createRecoveryStashDir: mocks.stash,
  PackageFileTransaction: vi.fn(function PackageFileTransactionMock() {
    return {
      recordPath: vi.fn(async () => undefined),
      rollback: vi.fn(async () => ({ ok: true, errors: [] })),
      cleanup: vi.fn(async () => undefined),
    };
  }),
}));

function item(latestVersion: string): InstallerRunnableItem {
  return {
    id: 'author.package',
    name: 'Package',
    latestVersion,
    installer: {
      source: { type: 'directUrl', url: 'https://example.com/package.zip' },
      installSteps: [],
      uninstallSteps: [],
    },
  };
}

beforeEach(() => {
  mocks.stash.mockReset();
  mocks.release.mockReset();
  mocks.backupMode.mockReset();
  mocks.backupMode.mockReturnValue(false);
  mocks.createVersionBackup.mockReset();
  mocks.exists.mockReset();
  mocks.exists.mockResolvedValue(false);
});

describe('runInstallerForItem version, lock, and backup guards', () => {
  it('rejects an empty latestVersion before creating a recovery stash without leaking a lock', async () => {
    await expect(runInstallerForItem(item(''), null, undefined, undefined, { testMode: true })).rejects.toThrow(
      'latestVersion is empty',
    );
    expect(mocks.stash).not.toHaveBeenCalled();
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it('rejects a missing matching version entry before creating a recovery stash without leaking a lock', async () => {
    await expect(runInstallerForItem(item('1.0.0'), null, undefined, undefined, { testMode: true })).rejects.toThrow(
      'catalog version entry is missing',
    );
    expect(mocks.stash).not.toHaveBeenCalled();
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it('always releases the acquired operation session if recovery stash creation fails (LOCK-01)', async () => {
    mocks.stash.mockRejectedValueOnce(new Error('stash failed'));
    const runnable: InstallerRunnableItem = {
      ...item('1.0.0'),
      versions: [
        {
          version: '1.0.0',
          files: [{ path: '{pluginsDir}/test.auf2', xxh128: '0'.repeat(32) }],
        },
      ],
    };
    await expect(runInstallerForItem(runnable, null, undefined, undefined, { testMode: true })).rejects.toThrow(
      'stash failed',
    );
    expect(mocks.release).toHaveBeenCalledTimes(1);
  });

  it('aborts an update when backupMode is enabled and version backup fails (BACKUP-01)', async () => {
    mocks.backupMode.mockReturnValue(true);
    mocks.stash.mockResolvedValueOnce('C:\\Temp\\stash');
    mocks.exists.mockResolvedValue(true);
    mocks.createVersionBackup.mockRejectedValueOnce(new Error('disk full'));
    const runnable: InstallerRunnableItem = {
      ...item('2.0.0'),
      installedVersion: '1.0.0',
      versions: [
        {
          version: '1.0.0',
          files: [{ path: '{pluginsDir}/test.auf2', xxh128: '0'.repeat(32) }],
        },
        {
          version: '2.0.0',
          files: [{ path: '{pluginsDir}/test.auf2', xxh128: '1'.repeat(32) }],
        },
      ],
    };
    await expect(runInstallerForItem(runnable, null)).rejects.toThrow('disk full');
    expect(mocks.release).toHaveBeenCalledTimes(1);
  });

  it('allows updating away from an ambiguous older version into a unique latest version (D01)', async () => {
    mocks.backupMode.mockReturnValue(true);
    mocks.stash.mockResolvedValueOnce('C:\\Temp\\stash');
    mocks.exists.mockResolvedValue(true);
    mocks.createVersionBackup.mockRejectedValueOnce(new Error('reached backup stage'));
    const runnable: InstallerRunnableItem = {
      ...item('2.0.0'),
      installedVersion: '1.0.0',
      versions: [
        { version: '1.0.0', files: [{ path: '{pluginsDir}/legacy-a.auf2', xxh128: '0'.repeat(32) }] },
        { version: '1.0.0', files: [{ path: '{pluginsDir}/legacy-b.auf2', xxh128: '1'.repeat(32) }] },
        { version: '2.0.0', files: [{ path: '{pluginsDir}/current.auf2', xxh128: '2'.repeat(32) }] },
      ],
    };
    await expect(runInstallerForItem(runnable, null)).rejects.toThrow('reached backup stage');
    expect(mocks.createVersionBackup).toHaveBeenCalledWith(
      expect.objectContaining({
        version: '1.0.0',
        files: [
          { path: '{pluginsDir}/legacy-a.auf2', xxh128: '0'.repeat(32) },
          { path: '{pluginsDir}/legacy-b.auf2', xxh128: '1'.repeat(32) },
        ],
      }),
    );
    expect(mocks.release).toHaveBeenCalledTimes(1);
  });
});
