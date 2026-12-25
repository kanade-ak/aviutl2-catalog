import { i18n } from '@/i18n';
import * as tauriHttp from '@tauri-apps/plugin-http';
import type { InstallerSource } from './types';
import { formatUnknownError } from '../errors';
import { logError } from '../logging';

type GithubSource = Extract<InstallerSource, { type: 'githubRelease' }>;

type GitHubAsset = {
  name?: string;
  browser_download_url?: string;
  updated_at?: string;
  created_at?: string;
};

type GitHubRelease = {
  assets?: GitHubAsset[];
  published_at?: string;
  created_at?: string;
  name?: string;
  tag_name?: string;
  prerelease?: boolean;
  draft?: boolean;
};

export interface FetchGitHubUrlOptions {
  expectedVersion?: string;
}

class GitHubPrimaryRateLimitError extends Error {
  readonly resetAtUnixSeconds: number;

  constructor(resetAtUnixSeconds: number) {
    super(i18n.t('common:github.rateLimit', { resetAt: formatResetAt(resetAtUnixSeconds) }));
    this.name = 'GitHubPrimaryRateLimitError';
    this.resetAtUnixSeconds = resetAtUnixSeconds;
  }
}

function formatResetAt(resetAtUnixSeconds: number): string {
  return new Intl.DateTimeFormat(i18n.language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(resetAtUnixSeconds * 1000));
}

function toPrimaryRateLimitError(response: Response): Error | null {
  if (response.status !== 403 && response.status !== 429) return null;
  const remaining = response.headers.get('x-ratelimit-remaining');
  const reset = response.headers.get('x-ratelimit-reset');
  if (remaining !== '0' || !reset) return null;
  const resetAt = Number(reset);
  if (!Number.isFinite(resetAt) || resetAt <= 0) return null;
  return new GitHubPrimaryRateLimitError(resetAt);
}

async function throwIfPrimaryRateLimited(response: Response, context: string): Promise<void> {
  const rateLimitError = toPrimaryRateLimitError(response);
  if (!rateLimitError) return;
  await logError(`[fetchGitHubAsset] rate limit ${context}: ${rateLimitError.message}`);
  throw rateLimitError;
}

function pickAssetFromRelease(release: unknown, regex: RegExp): GitHubAsset | null {
  const releaseLike = release as GitHubRelease | null;
  if (!releaseLike || !Array.isArray(releaseLike.assets)) return null;
  return releaseLike.assets.find((asset) => regex.test(asset.name || '')) || null;
}

function isPublishedRelease(release: GitHubRelease | null | undefined): release is GitHubRelease {
  return Boolean(release && release.draft !== true);
}

function isStableRelease(release: GitHubRelease | null | undefined): release is GitHubRelease {
  return isPublishedRelease(release) && release.prerelease !== true;
}

function normalizeVersionTag(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^v(?=\d)/, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsBoundedVersionToken(raw: string, normalizedWant: string): boolean {
  const text = String(raw || '')
    .trim()
    .toLowerCase();
  if (!text || !normalizedWant) return false;
  const pattern = new RegExp(`(?:^|[\\s(/])v?${escapeRegExp(normalizedWant)}(?=$|[\\s)/])`);
  return pattern.test(text);
}

function releaseMatchesExpectedVersion(
  release: GitHubRelease,
  expectedVersion: string,
  allowTokenMatch = false,
): boolean {
  const want = normalizeVersionTag(expectedVersion);
  if (!want) return false;
  const tag = normalizeVersionTag(release.tag_name || '');
  const name = normalizeVersionTag(release.name || '');
  if ((Boolean(tag) && tag === want) || (Boolean(name) && name === want)) {
    return true;
  }
  if (!allowTokenMatch) return false;
  return (
    containsBoundedVersionToken(release.tag_name || '', want) || containsBoundedVersionToken(release.name || '', want)
  );
}

export function selectStableGitHubRelease(
  releases: unknown,
  options: { regex?: RegExp; expectedVersion?: string } = {},
): GitHubRelease | null {
  if (!Array.isArray(releases) || !releases.length) return null;
  const published = releases.filter((rel): rel is GitHubRelease => isPublishedRelease(rel as GitHubRelease | null));
  if (!published.length) return null;

  const sorted = published.toSorted((a, b) => {
    const tsA = Date.parse(a.published_at || a.created_at || '') || 0;
    const tsB = Date.parse(b.published_at || b.created_at || '') || 0;
    return tsB - tsA;
  });
  const stable = sorted.filter(isStableRelease);

  const expectedVersion = String(options.expectedVersion || '').trim();
  const regex = options.regex;
  const hasMatchingAsset = (rel: GitHubRelease) =>
    !regex || Boolean(pickAssetFromRelease(rel, regex)?.browser_download_url);

  // 期待バージョン指定時は安定版を優先しつつ公開済みプレリリースも許可する
  if (expectedVersion) {
    const findExpected = (pool: GitHubRelease[], allowTokenMatch: boolean) =>
      pool.find((rel) => releaseMatchesExpectedVersion(rel, expectedVersion, allowTokenMatch) && hasMatchingAsset(rel));

    return (
      findExpected(stable, false) ??
      findExpected(sorted, false) ??
      findExpected(stable, true) ??
      findExpected(sorted, true) ??
      null
    );
  }

  // 安定版最新を優先し該当なしなら公開済みプレリリースへフォールバックする
  if (regex) {
    const stableAssetMatch = stable.find(hasMatchingAsset);
    if (stableAssetMatch) return stableAssetMatch;
    const publishedAssetMatch = sorted.find(hasMatchingAsset);
    if (publishedAssetMatch) return publishedAssetMatch;
  }

  return stable[0] ?? sorted[0] ?? null;
}

function describeRelease(release: GitHubRelease | null): string {
  if (!release) return 'unknown';
  const label = String(release.name || release.tag_name || '').trim();
  if (!label) return 'unknown';
  return release.prerelease ? `${label} (prerelease)` : label;
}

const GITHUB_API_TIMEOUT_MS = 30_000;

async function fetchGitHubApi<T>(url: string, handler: (response: Response) => Promise<T>): Promise<T> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      try {
        controller?.abort();
      } catch {}
      reject(new Error(`GitHub API request timed out after ${GITHUB_API_TIMEOUT_MS}ms: ${url}`));
    }, GITHUB_API_TIMEOUT_MS);
  });

  try {
    return await Promise.race([
      (async () => {
        const res = await tauriHttp.fetch(url, controller ? { signal: controller.signal } : undefined);
        return await handler(res);
      })(),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type LatestReleaseFetchResult = { kind: 'ok'; release: GitHubRelease } | { kind: 'not_found' };

async function fetchLatestRelease(owner: string, repo: string): Promise<LatestReleaseFetchResult> {
  return await fetchGitHubApi(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, async (res) => {
    if (!res.ok) {
      await throwIfPrimaryRateLimited(res, `latest repo=${owner}/${repo}`);
      if (res.status === 404) {
        return { kind: 'not_found' };
      }
      const err = new Error(`GitHub latest release API returned HTTP ${res.status} for ${owner}/${repo}`);
      try {
        await logError(`[fetchGitHubAsset] fetch latest failed: ${err.message}`);
      } catch {}
      throw err;
    }
    const parsed = (await res.json().catch(() => null)) as GitHubRelease | null;
    if (!isStableRelease(parsed)) {
      return { kind: 'not_found' };
    }
    return { kind: 'ok', release: parsed };
  });
}

async function fetchReleaseByTag(owner: string, repo: string, tag: string): Promise<GitHubRelease | null> {
  const encodedTag = encodeURIComponent(tag);
  return await fetchGitHubApi(
    `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodedTag}`,
    async (res) => {
      if (!res.ok) {
        await throwIfPrimaryRateLimited(res, `release tag=${tag} repo=${owner}/${repo}`);
        if (res.status === 404) {
          return null;
        }
        throw new Error(`GitHub release tag API returned HTTP ${res.status} for ${owner}/${repo}@${tag}`);
      }
      const parsed = (await res.json().catch(() => null)) as GitHubRelease | null;
      return isPublishedRelease(parsed) ? parsed : null;
    },
  );
}

async function fetchNewestStableRelease(
  owner: string,
  repo: string,
  regex: RegExp,
  expectedVersion?: string,
): Promise<GitHubRelease | null> {
  return await fetchGitHubApi(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=100`, async (res) => {
    if (!res.ok) {
      await throwIfPrimaryRateLimited(res, `releases repo=${owner}/${repo}`);
      throw new Error(`GitHub releases API returned HTTP ${res.status}`);
    }
    const list = await res.json().catch(() => []);
    return selectStableGitHubRelease(list, { regex, expectedVersion });
  });
}

function buildExpectedTagCandidates(expectedVersion: string): string[] {
  const trimmed = expectedVersion.trim();
  if (!trimmed) return [];
  const candidates = [trimmed];
  if (/^v(?=\d)/i.test(trimmed)) {
    const stripped = trimmed.slice(1);
    if (stripped && !candidates.includes(stripped)) candidates.push(stripped);
  } else if (/^\d/.test(trimmed)) {
    candidates.push(`v${trimmed}`);
  }
  return candidates;
}

export async function fetchGitHubURL(github: GithubSource, options: FetchGitHubUrlOptions = {}): Promise<string> {
  const { owner, repo, pattern } = github;
  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch (e: unknown) {
    throw new Error(`GitHub asset pattern is invalid: ${formatUnknownError(e)}`, { cause: e });
  }

  const expectedVersion = String(options.expectedVersion || '').trim();
  const latestResult = await fetchLatestRelease(owner, repo);
  let targetRelease: GitHubRelease | null = null;
  if (latestResult.kind === 'ok') {
    const latestAsset = pickAssetFromRelease(latestResult.release, regex);
    const versionMatches = !expectedVersion || releaseMatchesExpectedVersion(latestResult.release, expectedVersion);
    if (latestAsset?.browser_download_url && versionMatches) {
      return latestAsset.browser_download_url;
    }
    // 期待バージョン指定時は別バージョンへフォールバックせず一致版のみを探索する
    const searched = await fetchNewestStableRelease(owner, repo, regex, expectedVersion);
    targetRelease = expectedVersion ? searched : (searched ?? latestResult.release);
  } else {
    // 404 (/releases/latest 未設定) の場合のみ安定版一覧へフォールバックする
    targetRelease = await fetchNewestStableRelease(owner, repo, regex, expectedVersion);
  }

  if (!targetRelease && expectedVersion) {
    for (const tagCandidate of buildExpectedTagCandidates(expectedVersion)) {
      const tagged = await fetchReleaseByTag(owner, repo, tagCandidate);
      if (
        tagged &&
        releaseMatchesExpectedVersion(tagged, expectedVersion, true) &&
        pickAssetFromRelease(tagged, regex)
      ) {
        targetRelease = tagged;
        break;
      }
    }
  }

  if (!targetRelease || !isPublishedRelease(targetRelease)) {
    if (expectedVersion) {
      throw new Error(`Expected GitHub release "${expectedVersion}" not found: ${owner}/${repo}`);
    }
    throw new Error(`GitHub release not found: ${owner}/${repo}`);
  }

  const asset = pickAssetFromRelease(targetRelease, regex);
  if (!asset?.browser_download_url) {
    const error = new Error(
      `GitHub release asset not found for pattern "${pattern}" in ${owner}/${repo} release ${describeRelease(targetRelease)}`,
    );
    try {
      await logError(`[fetchGitHubAsset] fetch failed: ${formatUnknownError(error)}`);
    } catch {}
    throw error;
  }
  return asset.browser_download_url;
}
