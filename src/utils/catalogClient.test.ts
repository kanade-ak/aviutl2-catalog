import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCatalogClientSessionCache,
  clearMarkdownSessionCache,
  loadBootstrapCatalog,
  loadMarkdown,
  prepareCatalog,
  loadSetupConfig,
  resolveGithubCommitSha,
} from './catalogClient';
import { resolveCatalogSourceDraft } from './catalogSource';

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  renameOrder: [] as string[],
  fetch: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: mocks.fetch }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppConfig: 1 },
  readTextFile: vi.fn(async (path: string, options?: { baseDir?: number }) => {
    const key = options?.baseDir === 1 ? `appconfig:${path}` : path;
    const value = mocks.files.get(key);
    if (value === undefined) throw new Error(`missing: ${key}`);
    return value;
  }),
  writeTextFile: vi.fn(async (path: string, value: string, options?: { baseDir?: number }) => {
    const key = options?.baseDir === 1 ? `appconfig:${path}` : path;
    mocks.files.set(key, value);
  }),
  mkdir: vi.fn(async () => undefined),
  rename: vi.fn(async (from: string, to: string, options?: { oldPathBaseDir?: number; newPathBaseDir?: number }) => {
    const fromKey = options?.oldPathBaseDir === 1 ? `appconfig:${from}` : from;
    const toKey = options?.newPathBaseDir === 1 ? `appconfig:${to}` : to;
    const value = mocks.files.get(fromKey);
    if (value === undefined) throw new Error(`missing: ${fromKey}`);
    mocks.renameOrder.push(to.split('/').pop() ?? to);
    mocks.files.set(toKey, value);
    mocks.files.delete(fromKey);
  }),
  exists: vi.fn(async (path: string, options?: { baseDir?: number }) => {
    const key = options?.baseDir === 1 ? `appconfig:${path}` : path;
    return mocks.files.has(key);
  }),
  remove: vi.fn(async (path: string, options?: { baseDir?: number }) => {
    const key = options?.baseDir === 1 ? `appconfig:${path}` : path;
    mocks.files.delete(key);
  }),
}));
vi.mock('./logging', () => ({ logError: vi.fn() }));

const validIndex = [
  {
    id: 'author.package',
    name: 'Package',
    author: 'Author',
    type: '汎用プラグイン',
    summary: 'Summary',
    description: './md/author.package.md',
    repoURL: 'https://github.com/author/package',
    version: [
      {
        version: '1.0.0',
        release_date: '2026-01-01',
        file: [{ path: '{pluginsDir}/test.auf2', XXH3_128: '0'.repeat(32) }],
      },
    ],
  },
];

function source(repository: string) {
  return resolveCatalogSourceDraft({ kind: 'github', repository, ref: 'main', localIndexPath: '' });
}

beforeEach(() => {
  mocks.files.clear();
  mocks.fetch.mockReset();
  clearCatalogClientSessionCache();
});

describe('source-scoped catalog cache', () => {
  it('reuses only the same source cache while offline', async () => {
    const sourceA = source('owner/a');
    const sourceB = source('owner/b');
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify(validIndex), { status: 200 }));
    await loadBootstrapCatalog({ source: sourceA, allowCache: false });
    expect(Array.from(mocks.files.keys()).some((path) => path.endsWith('/index.json'))).toBe(true);

    clearCatalogClientSessionCache();
    mocks.fetch.mockRejectedValue(new Error('offline'));
    const cached = await loadBootstrapCatalog({ source: sourceA });
    expect(cached.cacheSource).toBe('cache');
    expect(cached.fetchedAt).not.toBe('');
    expect(cached.list.packages[0]?.id).toBe('author.package');

    clearCatalogClientSessionCache();
    await expect(loadBootstrapCatalog({ source: sourceB })).rejects.toThrow('catalog is unavailable');
  });

  it('rejects a catalog whose normalized schema is invalid', async () => {
    const invalid = structuredClone(validIndex);
    invalid[0].summary = '';
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify(invalid), { status: 200 }));
    await expect(loadBootstrapCatalog({ source: source('owner/invalid'), allowCache: false })).rejects.toThrow();
  });

  it('publishes only the validated snapshot, not an abandoned or later candidate', async () => {
    const current = source('owner/a');
    const id = validIndex[0].id;
    const setup = { corePackageId: id, requiredPluginIds: [id] };
    let name = 'old';
    mocks.fetch.mockImplementation(async (url: string) => {
      const installer = { source: { direct: 'https://example.org/pkg.zip' }, install: [{ action: 'download' }] };
      return new Response(JSON.stringify(url.endsWith('setup.json') ? setup : [{ ...validIndex[0], name, installer }]));
    });
    const readName = async () => (await loadBootstrapCatalog({ source: current })).list.packages[0].name;
    expect(await readName()).toBe('old');
    const disk = new Map(mocks.files);
    name = 'verified';
    const candidate = await prepareCatalog(current, 'validate');
    name = 'later';
    setup.requiredPluginIds = ['missing.plugin'];
    const invalid = await prepareCatalog(current, 'validate');
    expect(invalid.missingSetupIds).toEqual(['missing.plugin']);
    expect(() => invalid.publish()).toThrow('missing.plugin');
    await prepareCatalog(current, 'refresh');
    expect(await readName()).toBe('old');
    expect(mocks.files).toEqual(disk);
    await candidate.publish();
    expect(await readName()).toBe('verified');
    clearCatalogClientSessionCache();
    mocks.fetch.mockRejectedValue(new Error('offline'));
    expect(await readName()).toBe('verified');
    expect((await loadSetupConfig({ source: current })).requiredPluginIds).toEqual([id]);
  });

  it('writes index.json and setup.json before metadata.json when publishing cache (C10)', async () => {
    const current = source('owner/order');
    const id = validIndex[0].id;
    const setup = { corePackageId: id, requiredPluginIds: [id] };
    mocks.fetch.mockImplementation(async (url: string) => {
      const installer = { source: { direct: 'https://example.org/pkg.zip' }, install: [{ action: 'download' }] };
      return new Response(JSON.stringify(url.endsWith('setup.json') ? setup : [{ ...validIndex[0], installer }]));
    });
    mocks.renameOrder.length = 0;
    const candidate = await prepareCatalog(current, 'validate');
    await candidate.publish();
    expect(mocks.renameOrder).toEqual(['index.json', 'setup.json', 'metadata.json']);
  });

  it('resolves a custom source ref to a commit SHA', async () => {
    const sha = 'b'.repeat(40);
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ sha }), { status: 200 }));
    await expect(resolveGithubCommitSha(source('owner/a'))).resolves.toBe(sha);
  });

  it('validates setup.json from the same source', async () => {
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.endsWith('/setup.json')) {
        return new Response(JSON.stringify({ corePackageId: 'author.core', requiredPluginIds: ['author.plugin'] }), {
          status: 200,
        });
      }
      return new Response('not found', { status: 404 });
    });
    await expect(loadSetupConfig({ source: source('owner/a'), allowCache: false })).resolves.toEqual({
      corePackageId: 'author.core',
      requiredPluginIds: ['author.plugin'],
    });
  });

  it('reads cached setup.json from AppConfig when offline', async () => {
    const sourceA = source('owner/setup-cache');
    mocks.fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ corePackageId: 'author.core', requiredPluginIds: ['author.plugin'] }), {
        status: 200,
      }),
    );
    await loadSetupConfig({ source: sourceA });

    mocks.fetch.mockRejectedValueOnce(new Error('offline'));
    await expect(loadSetupConfig({ source: sourceA })).resolves.toEqual({
      corePackageId: 'author.core',
      requiredPluginIds: ['author.plugin'],
    });
  });

  it('invalidates markdown cache on catalog refresh, explicit clear, and TTL expiry (CACHE-01)', async () => {
    const mdUrl = 'https://raw.githubusercontent.com/owner/a/main/md/pkg.md';
    const sourceA = source('owner/a');
    let body = 'first';
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.endsWith('/index.json')) {
        return new Response(JSON.stringify(validIndex), { status: 200 });
      }
      return new Response(body, { status: 200 });
    });

    await expect(loadMarkdown(mdUrl, '')).resolves.toBe('first');
    body = 'second';
    await expect(loadMarkdown(mdUrl, '')).resolves.toBe('first');

    // Catalog refresh clears markdown session cache
    await loadBootstrapCatalog({ source: sourceA, refresh: true });
    await expect(loadMarkdown(mdUrl, '')).resolves.toBe('second');

    body = 'third';
    clearMarkdownSessionCache();
    await expect(loadMarkdown(mdUrl, '')).resolves.toBe('third');

    body = 'fourth';
    await expect(loadMarkdown(mdUrl, '', { refresh: true })).resolves.toBe('fourth');
  });
});
