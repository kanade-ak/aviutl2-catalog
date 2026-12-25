// @vitest-environment jsdom
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogAction } from '@/utils/catalogStore';
import type { CatalogBootstrapLoadResult } from '@/utils/catalogClient';
import { resolveCatalogSourceDraft } from '@/utils/catalogSource';

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getConfiguredCatalogSource: vi.fn(),
  loadBootstrapCatalog: vi.fn(),
  requireActiveProfileId: vi.fn(),
  loadInstalledMap: vi.fn(),
  detectInstalledVersionsMap: vi.fn(),
  saveInstalledSnapshot: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('@/i18n', () => ({
  i18n: {
    language: 'ja',
    resolvedLanguage: 'ja',
    t: (key: string) => key,
  },
}));
vi.mock('./window', () => ({ getWindowMode: () => 'main' }));
vi.mock('@/features/niconi-commons/model/export', () => ({
  exportNiconiCommonsIdsFromDetectedMap: vi.fn(async () => undefined),
}));
vi.mock('@/utils/aviutl2Profiles', () => ({
  getActiveProfileIdSync: () => 'default',
  getProfileGeneration: () => 0,
  requireActiveProfileId: mocks.requireActiveProfileId,
  subscribeProfileSwitch: () => () => undefined,
}));
vi.mock('@/utils/catalogClient', () => ({
  loadBootstrapCatalog: mocks.loadBootstrapCatalog,
}));
vi.mock('@/utils/catalogSource', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/catalogSource')>();
  return {
    ...actual,
    getConfiguredCatalogSource: mocks.getConfiguredCatalogSource,
  };
});
vi.mock('@/utils/customShortcuts', () => ({ ensureCustomShortcutsLoaded: vi.fn(async () => undefined) }));
vi.mock('@/utils/sidebarOrder', () => ({ ensureSidebarOrderLoaded: vi.fn(async () => undefined) }));
vi.mock('@/utils/sidebarShortcutOverrides', () => ({
  ensureSidebarShortcutOverridesLoaded: vi.fn(async () => undefined),
}));
vi.mock('@/utils/extensionSettings', () => ({ ensureExtensionSettingsLoaded: vi.fn(async () => undefined) }));
vi.mock('@/utils/sidebarVisibility', () => ({ ensureSidebarVisibilityLoaded: vi.fn(async () => undefined) }));
vi.mock('@/utils/installed-map', () => ({
  detectInstalledVersionsMap: mocks.detectInstalledVersionsMap,
  loadInstalledMap: mocks.loadInstalledMap,
  saveInstalledSnapshot: mocks.saveInstalledSnapshot,
}));
vi.mock('@/utils/installer/install-log', () => ({ notifyInstallLogWarning: vi.fn() }));
vi.mock('@/utils/logging', () => ({ logError: mocks.logError }));
vi.mock('@/utils/package-state', () => ({
  flushPackageStateQueue: vi.fn(async () => undefined),
  maybeSendPackageStateSnapshot: vi.fn(async () => undefined),
}));
vi.mock('@/utils/settings', () => ({ getSettings: mocks.getSettings }));

function createBootstrapResult(): CatalogBootstrapLoadResult {
  const source = resolveCatalogSourceDraft({
    kind: 'github',
    repository: 'Neosku/aviutl2-catalog-data',
    ref: 'main',
    localIndexPath: '',
  });
  return {
    source,
    cacheSource: 'remote',
    fetchedAt: '2026-12-25T00:00:00.000Z',
    locale: 'ja',
    list: {
      schemaVersion: 2,
      locale: 'ja',
      packages: [
        {
          id: 'Kenkun.AviUtlExEdit2',
          legacyId: 'Kenkun.AviUtlExEdit2',
          packageType: 'core',
          packageRole: 'primaryPackage',
          addedAt: '2026-01-01',
          name: 'AviUtl2',
          author: 'KENくん',
          tags: [],
          summary: 'AviUtl2本体',
        },
      ],
    },
    versions: {
      schemaVersion: 2,
      packages: {
        'Kenkun.AviUtlExEdit2': {
          versions: [{ version: 'v2.1.23', releaseDate: '2026-12-20', files: [] }],
        },
      },
    },
    metrics: { schemaVersion: 2, packages: {} },
    install: {
      schemaVersion: 2,
      packages: {
        'Kenkun.AviUtlExEdit2': {
          installation: {
            source: {
              type: 'directUrl',
              url: 'https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_v2.1.23_setup.exe',
            },
            installSteps: [{ action: 'download' }],
            uninstallSteps: [],
          },
        },
      },
    },
    baseUrls: {
      list: 'https://raw.githubusercontent.com/Neosku/aviutl2-catalog-data/main/',
      versions: 'https://raw.githubusercontent.com/Neosku/aviutl2-catalog-data/main/',
      metrics: 'https://raw.githubusercontent.com/Neosku/aviutl2-catalog-data/main/',
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  mocks.getSettings.mockReset().mockResolvedValue({ theme: 'darkmode' });
  mocks.requireActiveProfileId.mockReset().mockResolvedValue('default');
  mocks.loadInstalledMap.mockReset().mockResolvedValue({});
  mocks.detectInstalledVersionsMap.mockReset().mockResolvedValue({});
  mocks.saveInstalledSnapshot.mockReset().mockResolvedValue({});
  mocks.logError.mockReset().mockResolvedValue(undefined);
});

describe('useCatalogBootstrap', () => {
  it('dispatches SET_CATALOG_INFO and SET_ITEMS on initial startup before reload', async () => {
    const bootstrapResult = createBootstrapResult();
    mocks.getConfiguredCatalogSource.mockReset().mockResolvedValue(bootstrapResult.source);
    mocks.loadBootstrapCatalog.mockReset().mockResolvedValue(bootstrapResult);

    const { useCatalogBootstrap } = await import('./useCatalogBootstrap');
    const actions: CatalogAction[] = [];
    const dispatch = (action: CatalogAction) => {
      actions.push(action);
    };

    function Harness() {
      useCatalogBootstrap(dispatch);
      return null;
    }

    const { unmount } = render(<Harness />);
    await waitFor(() => {
      expect(actions.some((a) => a.type === 'SET_LOADING' && a.payload === false)).toBe(true);
    });
    unmount();

    const setItemsAction = actions.find((a) => a.type === 'SET_ITEMS');
    expect(setItemsAction).toBeDefined();
    expect(setItemsAction?.type === 'SET_ITEMS' ? setItemsAction.payload : []).toHaveLength(1);
    expect(actions.some((a) => a.type === 'SET_CATALOG_INFO')).toBe(true);
    expect(actions.some((a) => a.type === 'SET_ERROR')).toBe(false);
  });

  it('aborts without overwriting items or error if catalog source switches mid-flight', async () => {
    const bootstrapResult = createBootstrapResult();
    const deferred = Promise.withResolvers<CatalogBootstrapLoadResult>();
    mocks.getConfiguredCatalogSource.mockReset().mockResolvedValue(bootstrapResult.source);
    mocks.loadBootstrapCatalog.mockReset().mockReturnValue(deferred.promise);

    const catalogSource = await import('@/utils/catalogSource');
    const { useCatalogBootstrap } = await import('./useCatalogBootstrap');
    const actions: CatalogAction[] = [];
    const dispatch = (action: CatalogAction) => {
      actions.push(action);
    };

    function Harness() {
      useCatalogBootstrap(dispatch);
      return null;
    }

    const { unmount } = render(<Harness />);
    await waitFor(() => {
      expect(mocks.loadBootstrapCatalog).toHaveBeenCalledTimes(1);
    });

    catalogSource.markCatalogSourceApplied('github:someone/custom@main');
    deferred.resolve(bootstrapResult);

    await waitFor(() => {
      expect(actions.some((a) => a.type === 'SET_LOADING' && a.payload === false)).toBe(true);
    });
    unmount();

    expect(actions.some((a) => a.type === 'SET_ITEMS')).toBe(false);
    expect(actions.some((a) => a.type === 'SET_CATALOG_INFO')).toBe(false);
    expect(actions.some((a) => a.type === 'SET_ERROR')).toBe(false);
  });
});
