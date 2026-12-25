import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getCatalogSourceCacheKey,
  resolveCatalogSource,
  resolveCatalogSourceDraft,
  toCatalogSourceSettings,
} from './catalogSource';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('catalog source resolution', () => {
  it('builds an encoded GitHub URL and stable source ID', async () => {
    const source = resolveCatalogSourceDraft({
      kind: 'github',
      repository: 'Owner/Repo',
      ref: 'feature/catalog v1',
      localIndexPath: '',
    });
    expect(source.indexLocation).toBe('https://raw.githubusercontent.com/Owner/Repo/feature/catalog%20v1/index.json');
    expect(source.setupLocation).toBe('https://raw.githubusercontent.com/Owner/Repo/feature/catalog%20v1/setup.json');
    expect(source.sourceId).toBe('github:owner/repo@feature/catalog v1');
    expect(toCatalogSourceSettings(source).catalog_index_url).toBe(source.indexLocation);
    expect(await getCatalogSourceCacheKey(source)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each(['../repo', 'owner/..', 'owner/repo/extra'])('rejects invalid repository %s', (repository) => {
    expect(() => resolveCatalogSourceDraft({ kind: 'github', repository, ref: 'main', localIndexPath: '' })).toThrow();
  });

  it.each(['', '../main', 'feature\\main', 'feature?main', '/main', 'main/'])('rejects invalid ref %s', (ref) => {
    expect(() =>
      resolveCatalogSourceDraft({ kind: 'github', repository: 'owner/repo', ref, localIndexPath: '' }),
    ).toThrow();
  });

  it('pins a custom source to an immutable commit', () => {
    const sha = 'a'.repeat(40);
    const source = resolveCatalogSource({
      catalog_source_kind: 'github',
      catalog_repository: 'Owner/Repo',
      catalog_ref: 'main',
      catalog_commit_sha: sha,
    });
    expect(source.sourceId).toBe(`github:owner/repo@main#${sha}`);
    expect(source.indexLocation).toBe(`https://raw.githubusercontent.com/Owner/Repo/${sha}/index.json`);
    expect(toCatalogSourceSettings(source).catalog_commit_sha).toBe(sha);
  });

  it('migrates the legacy local source without consulting the official URL', () => {
    const source = resolveCatalogSource({
      local_mode_enabled: true,
      local_manifest_path: 'D:\\catalog\\index.json',
    });
    expect(source.kind).toBe('local');
    expect(source.indexLocation).toBe('D:\\catalog\\index.json');
    expect(source.setupLocation).toBe('D:\\catalog\\setup.json');
    expect(toCatalogSourceSettings(source).catalog_index_url).toBe('');
  });

  it('uses HTTPS for the official source', () => {
    vi.stubEnv('VITE_REMOTE', 'https://raw.githubusercontent.com/Neosku/aviutl2-catalog-data/main/index.json');
    vi.stubEnv('VITE_SETUP_REMOTE', 'https://raw.githubusercontent.com/Neosku/aviutl2-catalog-data/main/setup.json');
    const source = resolveCatalogSource({});
    expect(source.sourceId).toBe('official');
    expect(source.repositoryUrl).toBe('https://github.com/Neosku/aviutl2-catalog-data');
  });
});
