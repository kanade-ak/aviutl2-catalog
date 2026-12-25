import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runPackageInstallAction } from './package-actions';
import type { InstallerRunnableItem } from './types';

const mocks = vi.hoisted(() => ({
  loadInstallCatalog: vi.fn(),
  runInstallerForItem: vi.fn(),
  release: vi.fn(),
}));

vi.mock('../catalogClient', () => ({
  loadInstallCatalog: mocks.loadInstallCatalog,
}));
vi.mock('./install', () => ({
  runInstallerForItem: mocks.runInstallerForItem,
}));
vi.mock('../catalogSource', () => ({
  assertCatalogSourceGeneration: vi.fn(),
  getCatalogSourceGeneration: vi.fn(() => 1),
}));
vi.mock('../aviutl2Profiles', () => ({
  acquireProfileOperationSession: vi.fn(async () => ({
    profileId: 'default',
    generation: 0,
    catalogGeneration: 1,
    token: 'tok',
    release: mocks.release,
  })),
  assertActiveProfileMatches: vi.fn(),
}));
vi.mock('../installed-map', () => ({
  detectInstalledVersionsMap: vi.fn(async () => ({})),
  loadInstalledMap: vi.fn(async () => ({})),
}));

beforeEach(() => {
  mocks.loadInstallCatalog.mockReset();
  mocks.runInstallerForItem.mockReset();
  mocks.release.mockReset();
});

describe('runPackageInstallAction dependency cancellation (DEP-01)', () => {
  it('returns "cancelled" and skips installation when dependency confirmation is declined', async () => {
    mocks.loadInstallCatalog.mockResolvedValue({
      install: {
        schemaVersion: 1,
        packages: {
          'author.main': {
            relations: { requires: ['author.dep'] },
            installation: {
              source: { type: 'directUrl', url: 'https://example.com/main.zip' },
              installSteps: [],
              uninstallSteps: [],
            },
          },
          'author.dep': {
            installation: {
              source: { type: 'directUrl', url: 'https://example.com/dep.zip' },
              installSteps: [],
              uninstallSteps: [],
            },
          },
        },
      },
      source: { sourceId: 'official' },
      cacheSource: 'remote',
      fetchedAt: '2026-01-01T00:00:00Z',
      baseUrls: { install: 'https://example.com/' },
    });

    const mainPkg: InstallerRunnableItem = {
      id: 'author.main',
      name: 'Main',
      latestVersion: '1.0.0',
      versions: [],
      relations: { requires: ['author.dep'] },
      installer: {
        source: { type: 'directUrl', url: 'https://example.com/main.zip' },
        installSteps: [],
        uninstallSteps: [],
      },
    };
    const depPkg: InstallerRunnableItem = {
      id: 'author.dep',
      name: 'Dep',
      latestVersion: '1.0.0',
      versions: [],
      installer: {
        source: { type: 'directUrl', url: 'https://example.com/dep.zip' },
        installSteps: [],
        uninstallSteps: [],
      },
    };

    const result = await runPackageInstallAction(mainPkg, vi.fn(), undefined, 'missing', {
      catalogItems: [mainPkg, depPkg],
      onConfirmDependencies: async () => false,
    });

    expect(result).toBe('cancelled');
    expect(mocks.runInstallerForItem).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledTimes(1);
  });
});
