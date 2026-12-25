import { getSettingsStrict, type AppSettings } from './settings';
import {
  dirnamePath,
  isUrlLike,
  isWindowsAbsolutePath,
  joinPath,
  normalizeLocalPathSegments,
  resolveUrl,
} from './catalog-schema/utils/pathUtils';

export type CatalogSourceKind = 'official' | 'github' | 'local';

export interface CatalogSourceSettings {
  catalog_source_kind?: CatalogSourceKind;
  catalog_repository?: string;
  catalog_ref?: string;
  catalog_local_index_path?: string;
  catalog_index_url?: string;
  catalog_commit_sha?: string;
  local_mode_enabled?: boolean;
  local_manifest_path?: string;
}

export interface CatalogSourceDraft {
  kind: CatalogSourceKind;
  repository: string;
  ref: string;
  localIndexPath: string;
}

export interface ResolvedCatalogSource {
  kind: CatalogSourceKind;
  sourceId: string;
  indexLocation: string;
  setupLocation: string;
  repository: string;
  ref: string;
  localIndexPath: string;
  repositoryUrl: string;
  commitSha: string;
}

const GITHUB_REPOSITORY_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
let activeSourceId = '';
let sourceGeneration = 0;

function officialLocation(envValue: unknown, envName: string): string {
  const raw = typeof envValue === 'string' ? envValue.trim() : '';
  if (!raw) throw new Error(`${envName} is not configured`);
  const url = isUrlLike(raw)
    ? new URL(raw)
    : new URL(raw, typeof window !== 'undefined' ? window.location.href : 'app://localhost/');
  if (url.protocol !== 'https:') throw new Error(`${envName} must use HTTPS`);
  return url.toString();
}

function normalizeGithubRef(raw: string): string {
  const ref = raw.trim();
  const hasControlCharacter = Array.from(ref).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  });
  if (
    !ref ||
    /[\\?#]/.test(ref) ||
    hasControlCharacter ||
    ref.includes('..') ||
    ref.startsWith('/') ||
    ref.endsWith('/') ||
    ref.split('/').some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    throw new Error(`Invalid catalog GitHub ref: ${raw}`);
  }
  return ref;
}

function normalizeLocalIndexPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || (!isWindowsAbsolutePath(trimmed) && !trimmed.startsWith('/') && !/^\\\\[^\\]/.test(trimmed))) {
    throw new Error('Catalog local index path must be absolute');
  }
  return normalizeLocalPathSegments(trimmed);
}

export function withCatalogSourceCommit(source: ResolvedCatalogSource, commitSha: string): ResolvedCatalogSource {
  const sha = commitSha.trim().toLowerCase();
  if (source.kind !== 'github' || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('A valid GitHub commit SHA is required');
  }
  const baseSourceId = source.sourceId.split('#')[0];
  return {
    ...source,
    sourceId: `${baseSourceId}#${sha}`,
    commitSha: sha,
    indexLocation: `https://raw.githubusercontent.com/${source.repository}/${sha}/index.json`,
    setupLocation: `https://raw.githubusercontent.com/${source.repository}/${sha}/setup.json`,
  };
}

export function resolveCatalogSource(settings: AppSettings | CatalogSourceSettings = {}): ResolvedCatalogSource {
  const configuredKind = settings.catalog_source_kind?.trim() || undefined;
  const legacyLocal = !configuredKind && settings.local_mode_enabled === true;
  const kind = configuredKind ?? (legacyLocal ? 'local' : 'official');

  if (kind === 'github') {
    const repository = String(settings.catalog_repository ?? '').trim();
    const ref = normalizeGithubRef(String(settings.catalog_ref ?? ''));
    if (
      !GITHUB_REPOSITORY_RE.test(repository) ||
      repository.split('/').some((segment) => segment === '.' || segment === '..')
    ) {
      throw new Error(`Invalid catalog GitHub repository: ${repository}`);
    }
    const encodedRef = ref.split('/').map(encodeURIComponent).join('/');
    const indexLocation = `https://raw.githubusercontent.com/${repository}/${encodedRef}/index.json`;
    const source: ResolvedCatalogSource = {
      kind,
      sourceId: `github:${repository.toLowerCase()}@${ref}`,
      indexLocation,
      setupLocation: resolveUrl(indexLocation, 'setup.json'),
      repository,
      ref,
      localIndexPath: '',
      repositoryUrl: `https://github.com/${repository}`,
      commitSha: '',
    };
    return settings.catalog_commit_sha ? withCatalogSourceCommit(source, settings.catalog_commit_sha) : source;
  }

  if (kind === 'local') {
    const localIndexPath = normalizeLocalIndexPath(
      String(settings.catalog_local_index_path ?? (legacyLocal ? settings.local_manifest_path : '') ?? ''),
    );
    return {
      kind,
      sourceId: `local:${localIndexPath.toLowerCase()}`,
      indexLocation: localIndexPath,
      setupLocation: joinPath(dirnamePath(localIndexPath), 'setup.json'),
      repository: '',
      ref: '',
      localIndexPath,
      repositoryUrl: '',
      commitSha: '',
    };
  }

  const indexLocation = officialLocation(import.meta.env.VITE_REMOTE, 'VITE_REMOTE');
  const setupLocation = officialLocation(import.meta.env.VITE_SETUP_REMOTE, 'VITE_SETUP_REMOTE');
  const officialMatch = indexLocation.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\//i);
  return {
    kind: 'official',
    sourceId: 'official',
    indexLocation,
    setupLocation,
    repository: officialMatch?.[1] ?? 'Neosku/aviutl2-catalog-data',
    ref: 'main',
    localIndexPath: '',
    repositoryUrl: officialMatch ? `https://github.com/${officialMatch[1]}` : '',
    commitSha: '',
  };
}

export function resolveCatalogSourceDraft(draft: CatalogSourceDraft): ResolvedCatalogSource {
  return resolveCatalogSource({
    catalog_source_kind: draft.kind,
    catalog_repository: draft.repository,
    catalog_ref: draft.ref,
    catalog_local_index_path: draft.localIndexPath,
  });
}

export function toCatalogSourceDraft(source: ResolvedCatalogSource): CatalogSourceDraft {
  return {
    kind: source.kind,
    repository: source.repository,
    ref: source.ref,
    localIndexPath: source.localIndexPath,
  };
}

export function toCatalogSourceSettings(
  source: ResolvedCatalogSource,
): Required<Omit<CatalogSourceSettings, 'local_mode_enabled' | 'local_manifest_path'>> {
  return {
    catalog_source_kind: source.kind,
    catalog_repository: source.kind === 'github' ? source.repository : '',
    catalog_ref: source.kind === 'github' ? source.ref : '',
    catalog_local_index_path: source.kind === 'local' ? source.localIndexPath : '',
    catalog_index_url: source.kind === 'local' ? '' : source.indexLocation,
    catalog_commit_sha: source.commitSha,
  };
}

export async function getConfiguredCatalogSource(): Promise<ResolvedCatalogSource> {
  return resolveCatalogSource(await getSettingsStrict());
}

export async function getCatalogSourceCacheKey(source: ResolvedCatalogSource): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source.sourceId));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function getCatalogSourceGeneration(): number {
  return sourceGeneration;
}

export function markCatalogSourceApplied(sourceId: string): void {
  if (activeSourceId === sourceId) return;
  activeSourceId = sourceId;
  sourceGeneration += 1;
}

export function assertCatalogSourceGeneration(expected: number): void {
  if (sourceGeneration !== expected) {
    throw new Error('CATALOG_SOURCE_CHANGED: the catalog source changed during the operation');
  }
}
