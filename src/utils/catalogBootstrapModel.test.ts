import { describe, expect, it } from 'vitest';
import { buildCatalogBootstrapPackages } from './catalogBootstrapModel';
import type { CatalogBootstrapLoadResult } from './catalogClient';
import { resolveCatalogSourceDraft } from './catalogSource';

describe('buildCatalogBootstrapPackages', () => {
  it('attaches installationSource from bootstrap install catalog when available', () => {
    const result: CatalogBootstrapLoadResult = {
      source: resolveCatalogSourceDraft({ kind: 'github', repository: 'owner/repo', ref: 'main', localIndexPath: '' }),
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
            summary: 'Core app',
          },
          {
            id: 'author.manualOnly',
            legacyId: 'author.manualOnly',
            packageType: 'generalPlugin',
            packageRole: 'primaryPackage',
            addedAt: '2026-01-01',
            name: 'Manual Only',
            author: 'Author',
            tags: [],
            summary: 'No installer',
          },
        ],
      },
      versions: {
        schemaVersion: 2,
        packages: {},
      },
      metrics: {
        schemaVersion: 2,
        packages: {},
      },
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
      detail: {
        schemaVersion: 2,
        locale: 'ja',
        packages: {
          'Kenkun.AviUtlExEdit2': {
            packagePageUrl: 'https://spring-fragrance.mints.ne.jp/aviutl/',
            originalAuthor: 'OriginalKEN',
            description: { markdownSource: './md/core.md' },
            licenses: [{ type: 'MIT' }],
          },
        },
      },
      baseUrls: {
        list: 'https://raw.githubusercontent.com/owner/repo/main/',
        versions: 'https://raw.githubusercontent.com/owner/repo/main/',
        metrics: 'https://raw.githubusercontent.com/owner/repo/main/',
      },
    };

    const packages = buildCatalogBootstrapPackages(result);

    expect(packages[0]?.installationSource).toEqual({
      type: 'directUrl',
      url: 'https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_v2.1.23_setup.exe',
    });
    expect(packages[0]?.packagePageUrl).toBe('https://spring-fragrance.mints.ne.jp/aviutl/');
    expect(packages[0]?.originalAuthor).toBe('OriginalKEN');
    expect(packages[0]?.licenses).toEqual(['MIT']);
    expect(packages[1]?.installationSource).toBeUndefined();
    expect(packages[1]?.packagePageUrl).toBeUndefined();
  });
});
