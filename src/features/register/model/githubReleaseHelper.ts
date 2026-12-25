/** GitHub Release 設定補助 (URL 解析/リリース取得/正規表現生成/一致検証) */
import * as tauriHttp from '@tauri-apps/plugin-http';
import { i18n } from '@/i18n';
import { formatUnknownError } from '@/utils/errors';

export interface ParsedGitHubUrl {
  owner: string;
  repo: string;
  tag?: string;
  assetName?: string;
}

export interface GitHubReleaseAssetSummary {
  name: string;
  size: number;
  downloadUrl: string;
}

export interface GitHubReleaseSummary {
  id: number;
  tagName: string;
  name: string;
  prerelease: boolean;
  publishedAt: string;
  isTargetRelease: boolean;
  assets: GitHubReleaseAssetSummary[];
}

export interface GitHubReleaseFetchResult {
  owner: string;
  repo: string;
  targetRelease: GitHubReleaseSummary;
  releases: GitHubReleaseSummary[];
}

export interface PatternReleaseCheck {
  id: number;
  tagName: string;
  name: string;
  prerelease: boolean;
  isTargetRelease: boolean;
  matchedAssets: string[];
  status: 'match' | 'multiple' | 'none';
}

export interface PatternEvaluationResult {
  valid: boolean;
  error: string;
  targetMatch: PatternReleaseCheck | null;
  releaseChecks: PatternReleaseCheck[];
}

interface RawGitHubAsset {
  name?: unknown;
  size?: unknown;
  browser_download_url?: unknown;
}

interface RawGitHubRelease {
  id?: unknown;
  tag_name?: unknown;
  name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  published_at?: unknown;
  created_at?: unknown;
  assets?: unknown;
}

const RESERVED_GITHUB_OWNERS = new Set([
  'about',
  'account',
  'apps',
  'collections',
  'contact',
  'customer-stories',
  'enterprise',
  'events',
  'explore',
  'features',
  'issues',
  'login',
  'marketplace',
  'new',
  'notifications',
  'orgs',
  'organizations',
  'pricing',
  'pulls',
  'search',
  'security',
  'settings',
  'signup',
  'sponsors',
  'team',
  'topics',
  'trending',
]);

const COMPOUND_EXTENSIONS = ['.au2pkg.zip', '.tar.gz', '.tar.xz', '.tar.bz2', '.tar.zst'] as const;
const GITHUB_HELPER_TIMEOUT_MS = 30000;

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isValidGitHubSegment(value: string): boolean {
  return /^[A-Za-z0-9_.-]+$/.test(value);
}

/** GitHub のリポジトリ URL / リリース URL / アセット直リンク / owner/repo から owner と repo と assetName を抽出する */
export function parseGitHubUrl(input: string): ParsedGitHubUrl | null {
  const raw = String(input || '').trim();
  if (!raw) return null;

  if (
    !raw.includes('://') &&
    !raw.toLowerCase().startsWith('github.com/') &&
    !raw.toLowerCase().startsWith('www.github.com/')
  ) {
    const cleaned = raw.replace(/^\/+|\/+$/g, '');
    const parts = cleaned.split('/');
    if (parts.length === 2 && isValidGitHubSegment(parts[0]) && isValidGitHubSegment(parts[1])) {
      const owner = parts[0];
      const repo = parts[1].replace(/\.git$/i, '');
      if (!repo || RESERVED_GITHUB_OWNERS.has(owner.toLowerCase())) return null;
      return { owner, repo };
    }
    return null;
  }

  let normalizedUrl = raw;
  if (!/^https?:\/\//i.test(normalizedUrl)) {
    normalizedUrl = `https://${normalizedUrl}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    return null;
  }

  const segments = parsed.pathname
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (segments.length < 2) return null;

  const owner = safeDecodeURIComponent(segments[0]);
  const repo = safeDecodeURIComponent(segments[1]).replace(/\.git$/i, '');
  if (!owner || !repo || !isValidGitHubSegment(owner) || !isValidGitHubSegment(repo)) {
    return null;
  }
  if (RESERVED_GITHUB_OWNERS.has(owner.toLowerCase())) {
    return null;
  }

  if (segments.length >= 6 && segments[2] === 'releases' && segments[3] === 'download') {
    const tag = safeDecodeURIComponent(segments[4]);
    const assetName = safeDecodeURIComponent(segments.slice(5).join('/'));
    return {
      owner,
      repo,
      ...(tag ? { tag } : {}),
      ...(assetName ? { assetName } : {}),
    };
  }

  if (segments.length >= 5 && segments[2] === 'releases' && segments[3] === 'tag') {
    const tag = safeDecodeURIComponent(segments.slice(4).join('/'));
    return {
      owner,
      repo,
      ...(tag ? { tag } : {}),
    };
  }

  return { owner, repo };
}

function splitAssetFilename(filename: string): { stem: string; extension: string } {
  const lower = filename.toLowerCase();
  for (const compound of COMPOUND_EXTENSIONS) {
    if (lower.endsWith(compound) && filename.length > compound.length) {
      return {
        stem: filename.slice(0, filename.length - compound.length),
        extension: filename.slice(filename.length - compound.length),
      };
    }
  }
  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < filename.length - 1) {
    return {
      stem: filename.slice(0, dotIdx),
      extension: filename.slice(dotIdx),
    };
  }
  return { stem: filename, extension: '' };
}

/** stem 内のバージョン/リビジョン/日付トークンを正規表現へ置換する。AviUtl2/x64/x86/win64 等の固定識別子は置換しない */
function buildVersionGeneralizedStemPattern(
  stem: string,
  strictPrefix = false,
): { pattern: string; replacedCount: number } {
  const tokenRegex =
    /(^|[\s._-])((?:19|20)\d{2}([-_.])(?:0[1-9]|1[0-2])\3(?:0[1-9]|[12]\d|3[01])|(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:ver\.?|[vV])?\d+(?:\.\d+)+(?:[-.](?:alpha|beta|rc|pre|dev|preview|fix|hotfix)[0-9A-Za-z.-]*)?|(?:ver\.?|[vV]|rev|r|build)\d+)(?=$|[\s._-])/gi;

  let cursor = 0;
  let replacedCount = 0;
  let out = '';

  for (const match of stem.matchAll(tokenRegex)) {
    const matchIndex = match.index ?? 0;
    const leadingSep = match[1] ?? '';
    const token = match[2] ?? '';
    const tokenStart = matchIndex + leadingSep.length;

    out += escapeRegex(stem.slice(cursor, tokenStart));

    const sepDateMatch = token.match(/^(?:19|20)\d{2}([-_.])(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])$/);
    if (sepDateMatch) {
      const sep = escapeRegex(sepDateMatch[1]);
      out += `\\d{4}${sep}\\d{2}${sep}\\d{2}`;
      replacedCount += 1;
      cursor = tokenStart + token.length;
      continue;
    }

    if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(token)) {
      out += '\\d{8}';
      replacedCount += 1;
      cursor = tokenStart + token.length;
      continue;
    }

    const dottedMatch = token.match(
      /^(ver\.?|[vV])?(\d+(?:\.\d+)+)([-.](?:alpha|beta|rc|pre|dev|preview|fix|hotfix)[0-9A-Za-z.-]*)?$/i,
    );
    if (dottedMatch) {
      const prefix = dottedMatch[1] || '';
      const prerelease = dottedMatch[3] || '';
      const prefixPattern = strictPrefix
        ? escapeRegex(prefix)
        : prefix.toLowerCase().startsWith('ver')
          ? '(?:ver\\.?)?'
          : prefix === 'V'
            ? '[vV]?'
            : 'v?';
      const suffixPattern = prerelease ? '(?:[-.][0-9A-Za-z.]+)?' : '';
      out += `${prefixPattern}\\d+(?:\\.\\d+)*${suffixPattern}`;
      replacedCount += 1;
      cursor = tokenStart + token.length;
      continue;
    }

    const singlePrefixMatch = token.match(/^(ver\.?|[vV]|rev|r|build)\d+$/i);
    if (singlePrefixMatch) {
      const prefix = singlePrefixMatch[1];
      const lowerPrefix = prefix.toLowerCase();
      if (lowerPrefix === 'r' || lowerPrefix === 'rev' || lowerPrefix === 'build') {
        out += `${escapeRegex(prefix)}\\d+`;
      } else if (lowerPrefix.startsWith('ver')) {
        out += `${escapeRegex(prefix)}\\d+(?:\\.\\d+)*`;
      } else {
        out += `${strictPrefix ? escapeRegex(prefix) : prefix === 'V' ? '[vV]' : 'v'}\\d+(?:\\.\\d+)*`;
      }
      replacedCount += 1;
      cursor = tokenStart + token.length;
      continue;
    }

    out += escapeRegex(token);
    cursor = tokenStart + token.length;
  }

  out += escapeRegex(stem.slice(cursor));
  return { pattern: out, replacedCount };
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i += 1;
  return i;
}

function commonSuffixLength(a: string, b: string, prefixLimit: number): number {
  const max = Math.min(a.length, b.length) - prefixLimit;
  let i = 0;
  while (i < max && a[a.length - 1 - i] === b[b.length - 1 - i]) i += 1;
  return i;
}

function countUniqueMatchesAcrossReleases(regex: RegExp, releasesAssets: string[][]): number {
  let count = 0;
  for (const assets of releasesAssets) {
    const matched = assets.filter((name) => regex.test(name));
    if (matched.length === 1) {
      count += 1;
    }
  }
  return count;
}

function hasAnyCollision(regex: RegExp, selectedName: string, siblingNames: string[]): boolean {
  if (!regex.test(selectedName)) return true;
  return siblingNames.some((sibling) => sibling !== selectedName && regex.test(sibling));
}

function buildCrossReleaseDiffPattern(
  selectedName: string,
  siblingNames: string[],
  pastReleasesAssets: string[][],
): string | null {
  const { stem: targetStem, extension: targetExt } = splitAssetFilename(selectedName);
  const lowerExt = targetExt.toLowerCase();
  const counterpartStems: string[] = [];

  for (const assets of pastReleasesAssets) {
    let bestStem = '';
    let bestScore = 0;
    for (const candidate of assets) {
      const { stem, extension } = splitAssetFilename(candidate);
      if (extension.toLowerCase() !== lowerExt) continue;
      if (stem === targetStem) {
        bestStem = stem;
        bestScore = stem.length + 1;
        break;
      }
      const pLen = commonPrefixLength(targetStem, stem);
      const sLen = commonSuffixLength(targetStem, stem, pLen);
      const score = pLen + sLen;
      if (score >= 2 && score > bestScore) {
        bestScore = score;
        bestStem = stem;
      }
    }
    if (bestStem && bestStem !== targetStem) {
      counterpartStems.push(bestStem);
    }
  }

  if (counterpartStems.length === 0) return null;

  let lcp = targetStem;
  let lcs = targetStem;
  for (const stem of counterpartStems) {
    const pLen = commonPrefixLength(lcp, stem);
    lcp = lcp.slice(0, pLen);
  }
  for (const stem of counterpartStems) {
    const sLen = commonSuffixLength(lcs, stem, lcp.length);
    lcs = sLen > 0 ? lcs.slice(lcs.length - sLen) : '';
  }

  if (lcp.length + lcs.length < 2) return null;
  const allSamples = [targetStem, ...counterpartStems];
  const middles = allSamples.map((s) => s.slice(lcp.length, lcs.length > 0 ? s.length - lcs.length : s.length));
  const allNonEmptyMiddle = middles.every((m) => m.length > 0);
  const quant = allNonEmptyMiddle ? '+' : '*';

  // 兄弟アセット (例: _src.zip) への誤爆を避けるため狭い文字クラスから順に試行する
  const wildcardCandidates: string[] = [];
  if (allNonEmptyMiddle && middles.every((m) => /^[0-9]+$/.test(m))) {
    wildcardCandidates.push('\\d+');
  }
  if (allNonEmptyMiddle && middles.every((m) => /^[0-9a-fA-F]+$/.test(m))) {
    wildcardCandidates.push('[0-9a-fA-F]+');
  }
  if (middles.every((m) => !m.includes('_') && !m.includes('.'))) {
    wildcardCandidates.push(`[^_.]${quant}`);
  }
  if (middles.every((m) => !m.includes('_'))) {
    wildcardCandidates.push(`[^_]${quant}`);
  }
  if (middles.every((m) => !m.includes('-'))) {
    wildcardCandidates.push(`[^-]${quant}`);
  }
  wildcardCandidates.push(`.${quant}`);

  for (const wildcard of wildcardCandidates) {
    const candidatePattern = `^${escapeRegex(lcp)}${wildcard}${escapeRegex(lcs)}${escapeRegex(targetExt)}$`;
    let candidateRegex: RegExp;
    try {
      candidateRegex = new RegExp(candidatePattern);
    } catch {
      continue;
    }
    if (!hasAnyCollision(candidateRegex, selectedName, siblingNames)) {
      return candidatePattern;
    }
  }

  return null;
}

/** 選択アセット名からバージョン部分を可変にした兄弟アセットと衝突しない正規表現を生成する */
export function generateGitHubAssetPattern(
  assetName: string,
  options: {
    siblingAssetNames?: string[];
    pastReleasesAssets?: string[][];
  } = {},
): string {
  const cleanedName = String(assetName || '').trim();
  if (!cleanedName) return '';

  const siblings = (options.siblingAssetNames || []).filter((name) => name && name !== cleanedName);
  const pastReleasesAssets = options.pastReleasesAssets || [];
  const { stem, extension } = splitAssetFilename(cleanedName);
  const exactPattern = `^${escapeRegex(cleanedName)}$`;

  const generalStem = buildVersionGeneralizedStemPattern(stem, false);
  const primaryPattern = `^${generalStem.pattern}${escapeRegex(extension)}$`;

  let bestPattern = exactPattern;
  try {
    const primaryRegex = new RegExp(primaryPattern);
    if (!hasAnyCollision(primaryRegex, cleanedName, siblings)) {
      bestPattern = primaryPattern;
    } else {
      const strictStem = buildVersionGeneralizedStemPattern(stem, true);
      const strictPattern = `^${strictStem.pattern}${escapeRegex(extension)}$`;
      const strictRegex = new RegExp(strictPattern);
      if (!hasAnyCollision(strictRegex, cleanedName, siblings)) {
        bestPattern = strictPattern;
      }
    }
  } catch {
    bestPattern = exactPattern;
  }

  // 過去リリースでバージョン規則が拾えない差分 (ハッシュ/独自形式) があれば LCP/LCS で補完する
  if (pastReleasesAssets.length > 0) {
    try {
      const currentScore = countUniqueMatchesAcrossReleases(new RegExp(bestPattern), pastReleasesAssets);
      if (currentScore < pastReleasesAssets.length) {
        const diffPattern = buildCrossReleaseDiffPattern(cleanedName, siblings, pastReleasesAssets);
        if (diffPattern) {
          const diffScore = countUniqueMatchesAcrossReleases(new RegExp(diffPattern), pastReleasesAssets);
          if (diffScore > currentScore) {
            bestPattern = diffPattern;
          }
        }
      }
    } catch {}
  }

  try {
    return new RegExp(bestPattern).test(cleanedName) ? bestPattern : exactPattern;
  } catch {
    return exactPattern;
  }
}

/** 正規表現パターンが取得済みリリースのどのアセットに一致するか検証する */
export function evaluateGitHubAssetPattern(pattern: string, releases: GitHubReleaseSummary[]): PatternEvaluationResult {
  const trimmed = String(pattern || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      error: '',
      targetMatch: null,
      releaseChecks: [],
    };
  }

  let regex: RegExp;
  try {
    regex = new RegExp(trimmed);
  } catch (err: unknown) {
    return {
      valid: false,
      error: formatUnknownError(err),
      targetMatch: null,
      releaseChecks: [],
    };
  }

  const releaseChecks: PatternReleaseCheck[] = releases.map((release) => {
    const matchedAssets = release.assets.filter((asset) => regex.test(asset.name)).map((asset) => asset.name);
    const status: PatternReleaseCheck['status'] =
      matchedAssets.length === 1 ? 'match' : matchedAssets.length > 1 ? 'multiple' : 'none';
    return {
      id: release.id,
      tagName: release.tagName,
      name: release.name,
      prerelease: release.prerelease,
      isTargetRelease: release.isTargetRelease,
      matchedAssets,
      status,
    };
  });

  const targetMatch = releaseChecks.find((check) => check.isTargetRelease) ?? releaseChecks[0] ?? null;

  return {
    valid: true,
    error: '',
    targetMatch,
    releaseChecks,
  };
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

function parseReleaseTimestamp(release: { publishedAt: string }): number {
  return Date.parse(release.publishedAt) || 0;
}

/** GitHub REST API から直近リリースとアセット一覧を取得する (1 リクエストで最新と過去を取得) */
export async function fetchGitHubReleasesForRegister(owner: string, repo: string): Promise<GitHubReleaseFetchResult> {
  const trimmedOwner = String(owner || '').trim();
  const trimmedRepo = String(repo || '').trim();
  if (!trimmedOwner || !trimmedRepo) {
    throw new Error(i18n.t('register:installer.githubHelper.ownerRepoRequired'));
  }

  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(trimmedOwner)}/${encodeURIComponent(trimmedRepo)}/releases?per_page=10`;
  const controller = new AbortController();
  const { promise: timeoutPromise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    controller.abort();
    reject(new Error(`GitHub Releases API request timed out after ${Math.round(GITHUB_HELPER_TIMEOUT_MS / 1000)}s`));
  }, GITHUB_HELPER_TIMEOUT_MS);

  let rawList: unknown;
  try {
    rawList = await Promise.race([
      (async () => {
        const response = await tauriHttp.fetch(apiUrl, {
          headers: {
            Accept: 'application/vnd.github+json',
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          if (response.status === 403 || response.status === 429) {
            const remaining = response.headers.get('x-ratelimit-remaining');
            const reset = Number(response.headers.get('x-ratelimit-reset') || '');
            if (remaining === '0' && Number.isFinite(reset) && reset > 0) {
              throw new Error(i18n.t('common:github.rateLimit', { resetAt: formatResetAt(reset) }));
            }
          }
          if (response.status === 404) {
            throw new Error(
              i18n.t('register:installer.githubHelper.repoNotFound', {
                repo: `${trimmedOwner}/${trimmedRepo}`,
              }),
            );
          }
          throw new Error(
            i18n.t('register:installer.githubHelper.fetchFailed', {
              status: response.status,
            }),
          );
        }

        return await response.json().catch(() => []);
      })(),
      timeoutPromise,
    ]);
  } finally {
    clearTimeout(timer);
  }
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error(
      i18n.t('register:installer.githubHelper.noReleases', {
        repo: `${trimmedOwner}/${trimmedRepo}`,
      }),
    );
  }

  const normalized: GitHubReleaseSummary[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const raw = rawList[i] as RawGitHubRelease;
    if (!raw || typeof raw !== 'object' || raw.draft === true) continue;
    const rawAssets = Array.isArray(raw.assets) ? (raw.assets as RawGitHubAsset[]) : [];
    const assets: GitHubReleaseAssetSummary[] = rawAssets
      .map((asset) => ({
        name: String(asset?.name || '').trim(),
        size: Number.isFinite(Number(asset?.size)) ? Number(asset?.size) : 0,
        downloadUrl: String(asset?.browser_download_url || '').trim(),
      }))
      .filter((asset) => Boolean(asset.name));

    normalized.push({
      id: Number.isFinite(Number(raw.id)) ? Number(raw.id) : i + 1,
      tagName: String(raw.tag_name || '').trim(),
      name: String(raw.name || raw.tag_name || '').trim(),
      prerelease: raw.prerelease === true,
      publishedAt: String(raw.published_at || raw.created_at || '').trim(),
      isTargetRelease: false,
      assets,
    });
  }

  if (normalized.length === 0) {
    throw new Error(
      i18n.t('register:installer.githubHelper.noReleases', {
        repo: `${trimmedOwner}/${trimmedRepo}`,
      }),
    );
  }

  // fetchGitHubURL と同じ優先順位: 非プレリリースの最新を優先し無ければ最新日時を採用
  const stableReleases = normalized.filter((rel) => !rel.prerelease);
  const targetPool = stableReleases.length > 0 ? stableReleases : normalized;
  let targetRelease = targetPool[0];
  let bestTs = parseReleaseTimestamp(targetRelease);
  for (let i = 1; i < targetPool.length; i += 1) {
    const ts = parseReleaseTimestamp(targetPool[i]);
    if (ts > bestTs) {
      bestTs = ts;
      targetRelease = targetPool[i];
    }
  }

  const releases = normalized.map((release) => ({
    ...release,
    isTargetRelease: release.id === targetRelease.id,
  }));
  const markedTarget = releases.find((release) => release.isTargetRelease) ?? releases[0];

  return {
    owner: trimmedOwner,
    repo: trimmedRepo,
    targetRelease: markedTarget,
    releases,
  };
}
