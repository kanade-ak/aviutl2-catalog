import * as tauriFs from '@tauri-apps/plugin-fs';
import * as tauriHttp from '@tauri-apps/plugin-http';
import * as z from 'zod';
import { catalogDetailSchema, type CatalogDetail } from '@/utils/catalog-schema/distribution/detailSchema';
import { catalogInstallSchema, type CatalogInstall } from '@/utils/catalog-schema/distribution/installSchema';
import { catalogListSchema, type CatalogList } from '@/utils/catalog-schema/distribution/listSchema';
import { catalogMetricsSchema, type CatalogMetrics } from '@/utils/catalog-schema/distribution/metricsSchema';
import { catalogVersionsSchema, type CatalogVersions } from '@/utils/catalog-schema/distribution/versionsSchema';
import {
  dirnamePath,
  isUrlLike,
  normalizeLocalPathSegments,
  resolvePathOrUrl,
  resolveUrl,
} from '@/utils/catalog-schema/utils/pathUtils';
import {
  getCatalogSourceCacheKey,
  getConfiguredCatalogSource,
  type ResolvedCatalogSource,
} from '@/utils/catalogSource';
import { formatUnknownError } from '@/utils/errors';
import {
  adaptLegacyCatalogIndex,
  validateLegacyCatalogIndex,
  type LegacyCatalogBundle,
} from '@/utils/legacyCatalogAdapter';
import { logError } from '@/utils/logging';

const CATALOG_CACHE_ROOT = 'catalog/v1';
const LEGACY_INDEX_CACHE_FILE = 'catalog/index.json';
const DEFAULT_TIMEOUT_MS = 10000;
const MARKDOWN_CACHE_TTL_MS = 5 * 60 * 1000;

type CacheSource = 'remote' | 'cache' | 'local';

type V1Context = {
  source: ResolvedCatalogSource;
  bundle: LegacyCatalogBundle;
  rawEntries: Record<string, unknown>[];
  resolvedLocation: string;
  baseUrl: string;
  cacheSource: CacheSource;
  fetchedAt: string;
};

type CatalogResultMetadata = {
  source: ResolvedCatalogSource;
  cacheSource: CacheSource;
  fetchedAt: string;
};

export type CatalogBootstrapLoadResult = CatalogResultMetadata & {
  locale: string;
  list: CatalogList;
  versions: CatalogVersions;
  metrics: CatalogMetrics;
  install?: CatalogInstall;
  detail?: CatalogDetail;
  baseUrls: {
    list: string;
    versions: string;
    metrics: string;
  };
};

export type CatalogInstallLoadResult = CatalogResultMetadata & {
  install: CatalogInstall;
  baseUrls: {
    install: string;
  };
};

export type CatalogDetailLoadResult = CatalogResultMetadata & {
  locale: string;
  detail: CatalogDetail;
  baseUrls: {
    detail: string;
  };
};

export type RegisterCatalogSourceContext = {
  kind: 'v1';
  rawEntries: Record<string, unknown>[];
  baseUrl: string;
  sourceId: string;
};

export interface SetupConfigPayload {
  corePackageId: string;
  requiredPluginIds: string[];
}

export interface CatalogLoadOptions {
  requestedLocale?: string | null;
  timeoutMs?: number;
  source?: ResolvedCatalogSource;
  allowCache?: boolean;
  refresh?: boolean;
}

type CachedMarkdownEntry = {
  promise: Promise<string>;
  expiresAt: number;
};

const contextPromises = new Map<string, Promise<V1Context>>();
const markdownPromises = new Map<string, CachedMarkdownEntry>();
const cacheMetadataSchema = z.object({
  sourceId: z.string(),
  resolvedLocation: z.string(),
  fetchedAt: z.string(),
});
const setupConfigSchema = z.object({
  corePackageId: z.string().trim().min(1),
  requiredPluginIds: z.array(z.string().trim().min(1)).min(1),
});
const githubCommitSchema = z.object({ sha: z.string().regex(/^[0-9a-fA-F]{40}$/) });

type CacheMetadata = z.infer<typeof cacheMetadataSchema>;

export function clearMarkdownSessionCache(): void {
  markdownPromises.clear();
}

export function clearCatalogClientSessionCache(): void {
  contextPromises.clear();
  markdownPromises.clear();
}

function toRawLegacyEntries(payload: unknown[]): Record<string, unknown>[] {
  return payload.filter(
    (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
  );
}

function createContext(
  source: ResolvedCatalogSource,
  payload: unknown[],
  resolvedLocation: string,
  cacheSource: CacheSource,
  fetchedAt: string,
): V1Context {
  validateLegacyCatalogIndex(payload);
  const bundle = adaptLegacyCatalogIndex(payload, 'ja');
  catalogListSchema.parse(bundle.list);
  catalogVersionsSchema.parse(bundle.versions);
  catalogMetricsSchema.parse(bundle.metrics);
  catalogInstallSchema.parse(bundle.install);
  catalogDetailSchema.parse(bundle.detail);
  const rawEntries = toRawLegacyEntries(payload);
  for (const entry of rawEntries) {
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (entry.installer != null && id && !bundle.install.packages[id]) {
      throw new Error(`Installer definition is invalid or unsupported for ${id}`);
    }
  }
  return {
    source,
    bundle,
    rawEntries,
    resolvedLocation,
    baseUrl: isUrlLike(resolvedLocation) ? resolveUrl(resolvedLocation, '.') : dirnamePath(resolvedLocation),
    cacheSource,
    fetchedAt,
  };
}

async function cachePaths(source: ResolvedCatalogSource): Promise<{ index: string; setup: string; metadata: string }> {
  const root = `${CATALOG_CACHE_ROOT}/${await getCatalogSourceCacheKey(source)}`;
  return { index: `${root}/index.json`, setup: `${root}/setup.json`, metadata: `${root}/metadata.json` };
}

async function readCachedJson(relPath: string): Promise<unknown> {
  const raw = await tauriFs.readTextFile(relPath, { baseDir: tauriFs.BaseDirectory.AppConfig });
  return JSON.parse(raw);
}

async function writeCachedJson(relPath: string, data: unknown): Promise<void> {
  const normalized = relPath.replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash > 0) {
    await tauriFs.mkdir(normalized.slice(0, lastSlash), {
      baseDir: tauriFs.BaseDirectory.AppConfig,
      recursive: true,
    });
  }
  const tmpPath = `${relPath}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    await tauriFs.writeTextFile(tmpPath, JSON.stringify(data, null, 2), {
      baseDir: tauriFs.BaseDirectory.AppConfig,
    });
    await tauriFs.rename(tmpPath, relPath, {
      oldPathBaseDir: tauriFs.BaseDirectory.AppConfig,
      newPathBaseDir: tauriFs.BaseDirectory.AppConfig,
    });
  } catch (error) {
    try {
      if (await tauriFs.exists(tmpPath, { baseDir: tauriFs.BaseDirectory.AppConfig })) {
        await tauriFs.remove(tmpPath, { baseDir: tauriFs.BaseDirectory.AppConfig });
      }
    } catch {}
    throw error;
  }
}

async function readSourceCache(source: ResolvedCatalogSource): Promise<V1Context | null> {
  try {
    const paths = await cachePaths(source);
    const metadata = cacheMetadataSchema.parse(await readCachedJson(paths.metadata));
    if (metadata.sourceId !== source.sourceId) return null;
    const payload = await readCachedJson(paths.index);
    if (!Array.isArray(payload)) return null;
    return createContext(source, payload, metadata.resolvedLocation, 'cache', metadata.fetchedAt);
  } catch (error) {
    await logError(`[catalogClient] source cache read failed: ${formatUnknownError(error)}`);
  }

  if (source.kind === 'official') {
    try {
      const payload = await readCachedJson(LEGACY_INDEX_CACHE_FILE);
      if (Array.isArray(payload)) {
        return createContext(source, payload, source.indexLocation, 'cache', '');
      }
    } catch (error) {
      await logError(`[catalogClient] legacy official cache read failed: ${formatUnknownError(error)}`);
    }
  }
  return null;
}

async function fetchWithFullTimeout<T>(
  url: string,
  timeoutMs: number,
  readBody: (response: Response) => Promise<T>,
): Promise<T> {
  if (new URL(url).protocol !== 'https:') throw new Error(`Catalog URL must use HTTPS: ${url}`);
  const controller = new AbortController();
  const { promise: timeoutPromise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    controller.abort();
    reject(new Error(`request timed out after ${timeoutMs}ms: ${url}`));
  }, timeoutMs);

  try {
    return await Promise.race([
      (async () => {
        const response = await tauriHttp.fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
        const resolvedUrl = response.url || url;
        if (new URL(resolvedUrl).protocol !== 'https:') {
          throw new Error(`Catalog redirect must use HTTPS: ${resolvedUrl}`);
        }
        return await readBody(response);
      })(),
      timeoutPromise,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonText(url: string, timeoutMs: number): Promise<{ text: string; resolvedLocation: string }> {
  return fetchWithFullTimeout(url, timeoutMs, async (response) => ({
    text: await response.text(),
    resolvedLocation: response.url || url,
  }));
}

async function readRawJson(
  location: string,
  timeoutMs: number,
): Promise<{ payload: unknown; resolvedLocation: string }> {
  const remote = isUrlLike(location);
  const resolvedLocation = remote ? location : normalizeLocalPathSegments(location);
  const raw = remote
    ? await fetchJsonText(location, timeoutMs)
    : { text: await tauriFs.readTextFile(resolvedLocation), resolvedLocation };
  try {
    return { payload: JSON.parse(raw.text), resolvedLocation: raw.resolvedLocation };
  } catch (error) {
    throw new Error(`failed to parse JSON from ${raw.resolvedLocation}: ${formatUnknownError(error)}`, {
      cause: error,
    });
  }
}

async function createV1Context(
  source: ResolvedCatalogSource,
  timeoutMs: number,
  allowCache: boolean,
): Promise<V1Context> {
  if (source.kind === 'local') {
    const local = await readRawJson(source.indexLocation, timeoutMs);
    if (!Array.isArray(local.payload)) throw new Error('Catalog source must be a V1 index.json array');
    return createContext(source, local.payload, local.resolvedLocation, 'local', new Date().toISOString());
  }

  try {
    const remote = await readRawJson(source.indexLocation, timeoutMs);
    if (!Array.isArray(remote.payload)) throw new Error('Catalog source must be a V1 index.json array');
    const fetchedAt = new Date().toISOString();
    return createContext(source, remote.payload, remote.resolvedLocation, 'remote', fetchedAt);
  } catch (error) {
    await logError(`[catalogClient] catalog fetch failed: ${formatUnknownError(error)}`);
    if (allowCache) {
      const cached = await readSourceCache(source);
      if (cached) return cached;
    }
    throw new Error(`catalog is unavailable from ${source.sourceId}: ${formatUnknownError(error)}`, { cause: error });
  }
}

const persistGenerations = new Map<string, number>();

async function persistContext(context: V1Context, setup?: SetupConfigPayload): Promise<void> {
  if (context.cacheSource !== 'remote') return;
  const { source, resolvedLocation, fetchedAt } = context;
  const generation = (persistGenerations.get(source.sourceId) ?? 0) + 1;
  persistGenerations.set(source.sourceId, generation);
  try {
    const paths = await cachePaths(source);
    const metadata: CacheMetadata = { sourceId: source.sourceId, resolvedLocation, fetchedAt };
    if (persistGenerations.get(source.sourceId) !== generation) return;
    await writeCachedJson(paths.index, context.rawEntries);
    if (setup) {
      if (persistGenerations.get(source.sourceId) !== generation) return;
      await writeCachedJson(paths.setup, setup);
    }
    // metadata.json を最後に書くことで index / setup の途中失敗時に新世代のメタデータだけが残るのを防ぐ。
    if (persistGenerations.get(source.sourceId) !== generation) return;
    await writeCachedJson(paths.metadata, metadata);
  } catch (error) {
    await logError(`[catalogClient] source cache write failed: ${formatUnknownError(error)}`);
  }
}

async function loadV1Context(options: CatalogLoadOptions): Promise<V1Context> {
  const source = options.source ?? (await getConfiguredCatalogSource());
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  const allowCache = options.allowCache !== false;
  const key = source.sourceId;
  if (!allowCache || options.refresh || !contextPromises.has(key)) {
    if (!allowCache || options.refresh) {
      markdownPromises.clear();
    }
    const promise = createV1Context(source, timeoutMs, allowCache)
      .then(async (context) => {
        if (contextPromises.get(key) === promise) await persistContext(context);
        return context;
      })
      .catch((error) => {
        if (contextPromises.get(key) === promise) contextPromises.delete(key);
        throw error;
      });
    contextPromises.set(key, promise);
  }
  return await contextPromises.get(key)!;
}

export async function loadBootstrapCatalog(options: CatalogLoadOptions = {}): Promise<CatalogBootstrapLoadResult> {
  return bootstrapResult(await loadV1Context(options));
}

function bootstrapResult(context: V1Context): CatalogBootstrapLoadResult {
  return {
    source: context.source,
    cacheSource: context.cacheSource,
    fetchedAt: context.fetchedAt,
    locale: context.bundle.locale,
    list: context.bundle.list,
    versions: context.bundle.versions,
    metrics: context.bundle.metrics,
    install: context.bundle.install,
    detail: context.bundle.detail,
    baseUrls: { list: context.baseUrl, versions: context.baseUrl, metrics: context.baseUrl },
  };
}

// 未確定の index をパッケージ操作やオフライン起動へ公開しない。
export async function prepareCatalog(source: ResolvedCatalogSource, mode: 'validate' | 'refresh') {
  const context = await createV1Context(source, DEFAULT_TIMEOUT_MS, mode === 'refresh');
  const setup =
    mode === 'validate'
      ? setupConfigSchema.parse((await readRawJson(source.setupLocation, DEFAULT_TIMEOUT_MS)).payload)
      : undefined;
  const missingSetupIds = setup
    ? [...new Set([setup.corePackageId, ...setup.requiredPluginIds])].filter(
        (id) =>
          !context.bundle.versions.packages[id]?.versions.length ||
          !context.bundle.install.packages[id]?.installation.installSteps.length,
      )
    : [];
  return {
    result: bootstrapResult(context),
    missingSetupIds,
    publish() {
      if (missingSetupIds.length) throw new Error(`Invalid setup.json: ${missingSetupIds.join(', ')}`);
      contextPromises.set(source.sourceId, Promise.resolve(context));
      clearMarkdownSessionCache();
      return persistContext(context, setup);
    },
  };
}

export async function loadInstallCatalog(options: CatalogLoadOptions = {}): Promise<CatalogInstallLoadResult> {
  const context = await loadV1Context(options);
  return {
    source: context.source,
    cacheSource: context.cacheSource,
    fetchedAt: context.fetchedAt,
    install: context.bundle.install,
    baseUrls: { install: context.baseUrl },
  };
}

export async function loadDetailCatalog(options: CatalogLoadOptions = {}): Promise<CatalogDetailLoadResult> {
  const context = await loadV1Context(options);
  return {
    source: context.source,
    cacheSource: context.cacheSource,
    fetchedAt: context.fetchedAt,
    locale: context.bundle.locale,
    detail: context.bundle.detail,
    baseUrls: { detail: context.baseUrl },
  };
}

export async function resolveGithubCommitSha(
  source: ResolvedCatalogSource,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<string> {
  if (source.kind !== 'github') throw new Error('Commit resolution is only available for GitHub sources');
  const ref = source.ref.split('/').map(encodeURIComponent).join('/');
  const url = `https://api.github.com/repos/${source.repository}/commits/${ref}`;
  return await fetchWithFullTimeout(url, normalizeTimeout(timeoutMs), async (response) => {
    const payload = githubCommitSchema.parse(await response.json());
    return payload.sha.toLowerCase();
  });
}

export async function loadSetupConfig(options: CatalogLoadOptions = {}): Promise<SetupConfigPayload> {
  const source = options.source ?? (await getConfiguredCatalogSource());
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  const allowCache = options.allowCache !== false;
  if (source.kind !== 'local') {
    const paths = await cachePaths(source);
    try {
      const remote = await readRawJson(source.setupLocation, timeoutMs);
      const parsed = setupConfigSchema.parse(remote.payload);
      try {
        await writeCachedJson(paths.setup, parsed);
      } catch (error) {
        await logError(`[catalogClient] setup cache write failed: ${formatUnknownError(error)}`);
      }
      return parsed;
    } catch (error) {
      if (!allowCache) throw error;
      await logError(`[catalogClient] setup fetch failed: ${formatUnknownError(error)}`);
      const cached = await readCachedJson(paths.setup);
      return setupConfigSchema.parse(cached);
    }
  }
  if (source.kind === 'local') {
    const location = source.setupLocation;
    const local = await readRawJson(location, timeoutMs);
    return setupConfigSchema.parse(local.payload);
  }
  throw new Error(`setup.json is unavailable from ${source.sourceId}`);
}

export function loadMarkdown(
  markdownSource: string,
  baseUrl: string,
  options: { timeoutMs?: number; refresh?: boolean; cacheTtlMs?: number } = {},
): Promise<string> {
  const resolvedLocation = resolvePathOrUrl(baseUrl, markdownSource);
  const now = Date.now();
  if (!options.refresh) {
    const cached = markdownPromises.get(resolvedLocation);
    if (cached && cached.expiresAt > now) {
      return cached.promise;
    }
    if (cached) {
      markdownPromises.delete(resolvedLocation);
    }
  }
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  const cacheTtlMs =
    Number.isFinite(options.cacheTtlMs) && options.cacheTtlMs != null && options.cacheTtlMs >= 0
      ? options.cacheTtlMs
      : MARKDOWN_CACHE_TTL_MS;
  const promise = (
    isUrlLike(resolvedLocation)
      ? fetchWithFullTimeout(resolvedLocation, timeoutMs, (response) => response.text())
      : tauriFs.readTextFile(normalizeLocalPathSegments(resolvedLocation))
  ).catch((error) => {
    if (markdownPromises.get(resolvedLocation)?.promise === promise) {
      markdownPromises.delete(resolvedLocation);
    }
    throw error;
  });
  if (cacheTtlMs > 0) {
    markdownPromises.set(resolvedLocation, { promise, expiresAt: now + cacheTtlMs });
  }
  return promise;
}

export async function loadRegisterCatalogSource(
  options: CatalogLoadOptions = {},
): Promise<RegisterCatalogSourceContext> {
  const context = await loadV1Context(options);
  return { kind: 'v1', rawEntries: context.rawEntries, baseUrl: context.baseUrl, sourceId: context.source.sourceId };
}

function normalizeTimeout(timeoutMs: number | undefined): number {
  return Number.isFinite(timeoutMs) && timeoutMs != null && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
}
