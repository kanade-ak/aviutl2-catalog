import { getDownloadSourceCategory } from './installer/policy';
import type { InstallerSource } from './installer/types';
import { expandSearchTermVariants, extractPartialRomajiPrefix, type PartialRomajiPrefix } from './searchExpansion';
import { countCodePoints, matchFuzzyTextScore } from './searchFuzzy';
import { normalize, normalizeCompact } from './text';

export type SearchFieldOperator = 'author' | 'tag' | 'type' | 'license' | 'source' | 'id' | 'commons';
export type SearchSuggestibleOperator = 'author' | 'tag' | 'type' | 'license' | 'source' | 'id';

export const SEARCH_SUGGESTIBLE_OPERATORS: readonly SearchSuggestibleOperator[] = [
  'author',
  'tag',
  'type',
  'license',
  'source',
  'id',
] as const;

const OPERATOR_ALIAS_MAP: Readonly<Record<string, SearchFieldOperator>> = {
  author: 'author',
  作者: 'author',
  tag: 'tag',
  タグ: 'tag',
  type: 'type',
  種類: 'type',
  license: 'license',
  ライセンス: 'license',
  source: 'source',
  配布元: 'source',
  id: 'id',
  commons: 'commons',
  nc: 'commons',
  コモンズ: 'commons',
};

const RESERVED_GITHUB_TOP_PATHS = new Set([
  'about',
  'apps',
  'collections',
  'enterprise',
  'events',
  'explore',
  'features',
  'issues',
  'login',
  'marketplace',
  'new',
  'notifications',
  'organizations',
  'orgs',
  'pricing',
  'pulls',
  'search',
  'security',
  'settings',
  'signup',
  'sponsors',
  'topics',
  'trending',
]);

const PACKAGE_TYPE_ALIAS_TABLE: Readonly<Record<string, readonly string[]>> = {
  core: ['core', '本体', 'aviutl2'],
  mod: ['mod'],
  inputPlugin: ['input-plugin', 'inputplugin', 'input', 'input plugin', '入力プラグイン', '入力', 'plugin'],
  outputPlugin: ['output-plugin', 'outputplugin', 'output', 'output plugin', '出力プラグイン', '出力', 'plugin'],
  generalPlugin: ['general-plugin', 'generalplugin', 'general', 'general plugin', '汎用プラグイン', '汎用', 'plugin'],
  filterPlugin: [
    'filter-plugin',
    'filterplugin',
    'filter',
    'filter plugin',
    'フィルタプラグイン',
    'フィルタ',
    'plugin',
  ],
  script: ['script', 'スクリプト'],
  other: ['other', 'その他'],
};

const PACKAGE_TYPE_RAW_TO_GROUP: Readonly<Record<string, string>> = {
  core: 'core',
  本体: 'core',
  mod: 'mod',
  MOD: 'mod',
  inputPlugin: 'inputPlugin',
  'input-plugin': 'inputPlugin',
  入力プラグイン: 'inputPlugin',
  outputPlugin: 'outputPlugin',
  'output-plugin': 'outputPlugin',
  出力プラグイン: 'outputPlugin',
  generalPlugin: 'generalPlugin',
  'general-plugin': 'generalPlugin',
  汎用プラグイン: 'generalPlugin',
  filterPlugin: 'filterPlugin',
  'filter-plugin': 'filterPlugin',
  フィルタプラグイン: 'filterPlugin',
  script: 'script',
  スクリプト: 'script',
};

export interface SearchableItem {
  nameKey?: string | null;
  nameCompactKey?: string | null;
  nameReadingKey?: string | null;
  nameReadingCompactKey?: string | null;
  authorKey?: string | null;
  authorCompactKey?: string | null;
  authorReadingKey?: string | null;
  authorReadingCompactKey?: string | null;
  originalAuthorKey?: string | null;
  originalAuthorCompactKey?: string | null;
  originalAuthorReadingKey?: string | null;
  originalAuthorReadingCompactKey?: string | null;
  summaryKey?: string | null;
  summaryCompactKey?: string | null;
  summaryReadingKey?: string | null;
  summaryReadingCompactKey?: string | null;
  idKey?: string | null;
  idCompactKey?: string | null;
  tagKeys?: string[];
  tagCompactKeys?: string[];
  tagReadingKeys?: string[];
  tagReadingCompactKeys?: string[];
  packageType?: string;
  typeLabel?: string;
  typeKeys?: string[];
  typeCompactKeys?: string[];
  licenseKeys?: string[];
  licenseCompactKeys?: string[];
  niconiCommonsKey?: string | null;
  urlKeys?: string[];
  githubRepoKeys?: string[];
  sourceKeys?: string[];
  fileKeys?: string[];
  fileCompactKeys?: string[];
}

export interface SearchTerm {
  raw: string;
  value: string;
  normalized: string;
  compact: string;
  canUseCompact: boolean;
  romajiHiragana: string[];
  partialRomaji: PartialRomajiPrefix | null;
  synonyms: string[];
  expandedCompactKeys: string[];
  negated: boolean;
  isPhrase: boolean;
  field: SearchFieldOperator | null;
  githubRepoKey: string | null;
  githubOwnerKey: string | null;
  niconiIdFromUrl: string | null;
  bareNiconiVariants: string[];
  urlKey: string | null;
}

export interface ParsedSearchQuery {
  clauses: SearchTerm[][];
}

export interface ActiveSearchToken {
  start: number;
  end: number;
  raw: string;
  negated: boolean;
  field: SearchSuggestibleOperator | null;
  rawField: string;
  hasColon: boolean;
  value: string;
  quoted: boolean;
}

function isSearchWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\u3000';
}

function tryParseUrl(raw: string): URL | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed);
    } catch {
      return null;
    }
  }
  if (
    /^(?:www\.|sp\.)?(?:github\.com|raw\.githubusercontent\.com|gist\.github\.com|gist\.githubusercontent\.com|commons\.nicovideo\.jp|nicovideo\.jp|seiga\.nicovideo\.jp|nico\.ms)\//i.test(
      trimmed,
    )
  ) {
    try {
      return new URL(`https://${trimmed}`);
    } catch {
      return null;
    }
  }
  return null;
}

export function extractGitHubRepoKey(raw: string): string | null {
  const url = tryParseUrl(raw);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const segments = url.pathname
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (host === 'github.com' || host === 'www.github.com' || host === 'raw.githubusercontent.com') {
    if (segments.length < 2) return null;
    const owner = segments[0].toLowerCase();
    const repo = segments[1].replace(/\.git$/i, '').toLowerCase();
    if (!owner || !repo || RESERVED_GITHUB_TOP_PATHS.has(owner)) return null;
    return `${owner}/${repo}`;
  }

  if (host === 'gist.github.com' || host === 'gist.githubusercontent.com') {
    if (segments.length < 2) return null;
    const owner = segments[0].toLowerCase();
    const gistId = segments[1].replace(/\.git$/i, '').toLowerCase();
    if (!owner || !gistId) return null;
    return `gist:${owner}/${gistId}`;
  }

  return null;
}

export function extractGitHubOwnerKey(raw: string): string | null {
  const url = tryParseUrl(raw);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;
  const segments = url.pathname
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (segments.length !== 1) return null;
  const owner = segments[0].toLowerCase();
  if (!owner || RESERVED_GITHUB_TOP_PATHS.has(owner)) return null;
  return owner;
}

export function extractNiconiCommonsId(raw: string): string | null {
  const url = tryParseUrl(raw);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const segments = url.pathname
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);

  let candidate = '';
  if (host === 'commons.nicovideo.jp') {
    if (segments.length >= 2 && (segments[0].toLowerCase() === 'works' || segments[0].toLowerCase() === 'material')) {
      candidate = segments[1];
    }
  } else if (host === 'www.nicovideo.jp' || host === 'nicovideo.jp' || host === 'sp.nicovideo.jp') {
    if (segments.length >= 2 && segments[0].toLowerCase() === 'watch') {
      candidate = segments[1];
    }
  } else if (host === 'seiga.nicovideo.jp') {
    if (segments.length >= 2 && segments[0].toLowerCase() === 'seiga') {
      candidate = segments[1];
    }
  } else if (host === 'nico.ms') {
    if (segments.length >= 1) {
      candidate = segments[0];
    }
  }

  const normalized = candidate.toLowerCase();
  return /^(?:nc|sm|ss|nm|so|im)\d+$/.test(normalized) ? normalized : null;
}

export function extractBareNiconiIdVariants(normalizedTerm: string): string[] {
  if (!normalizedTerm) return [];
  if (/^(?:nc|sm|ss|nm|so|im)\d+$/.test(normalizedTerm)) {
    return [normalizedTerm];
  }
  const nDigits = normalizedTerm.match(/^n(\d{2,})$/);
  if (nDigits) {
    return [normalizedTerm, `nc${nDigits[1]}`];
  }
  return [];
}

export function normalizeUrlForSearch(raw: string): string | null {
  const url = tryParseUrl(raw);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname.replace(/\/+$/, '').toLowerCase();
  return `${host}${pathname}`;
}

export function buildPackageTypeSearchKeys(packageType?: string, typeLabel?: string): string[] {
  const keys = new Set<string>();
  const rawType = String(packageType ?? '').trim();
  const rawLabel = String(typeLabel ?? '').trim();
  if (rawType) {
    keys.add(normalize(rawType));
    const group = PACKAGE_TYPE_RAW_TO_GROUP[rawType];
    if (group && PACKAGE_TYPE_ALIAS_TABLE[group]) {
      for (const alias of PACKAGE_TYPE_ALIAS_TABLE[group]) {
        keys.add(normalize(alias));
      }
    } else if (rawType === 'custom' || !group) {
      for (const alias of PACKAGE_TYPE_ALIAS_TABLE.other) {
        keys.add(normalize(alias));
      }
    }
  }
  if (rawLabel) {
    keys.add(normalize(rawLabel));
  }
  keys.delete('');
  return Array.from(keys);
}

export function buildDownloadSourceSearchKeys(source: InstallerSource | null | undefined): string[] {
  const category = getDownloadSourceCategory(source);
  if (!category) return [];
  const rawAliases: readonly string[] =
    category === 'github'
      ? ['github']
      : category === 'aviutlRoom'
        ? ['aviutl-room', 'aviutlroom', 'room', 'aviutl2のお部屋', 'お部屋']
        : category === 'googleDrive'
          ? ['google-drive', 'googledrive', 'gdrive', 'drive', 'googleドライブ', 'ドライブ']
          : category === 'booth'
            ? ['booth']
            : ['direct', 'direct-url', 'directurl', '直接', '直接url'];
  return Array.from(new Set(rawAliases.map((alias) => normalize(alias)).filter(Boolean)));
}

export function buildPackageUrlSearchKeys(
  packagePageUrl?: string,
  installationSource?: InstallerSource | null,
): { urlKeys: string[]; githubRepoKeys: string[] } {
  const urlKeys = new Set<string>();
  const githubRepoKeys = new Set<string>();

  const addUrl = (raw: string | undefined) => {
    if (!raw) return;
    const normalizedUrl = normalizeUrlForSearch(raw);
    if (normalizedUrl) urlKeys.add(normalizedUrl);
    const repoKey = extractGitHubRepoKey(raw);
    if (repoKey) githubRepoKeys.add(repoKey);
  };

  addUrl(packagePageUrl);
  if (installationSource?.type === 'githubRelease') {
    const owner = installationSource.owner.trim().toLowerCase();
    const repo = installationSource.repo.trim().toLowerCase();
    if (owner && repo) {
      githubRepoKeys.add(`${owner}/${repo}`);
      urlKeys.add(`github.com/${owner}/${repo}`);
    }
  } else if (installationSource?.type === 'directUrl' || installationSource?.type === 'booth') {
    addUrl(installationSource.url);
  }

  return {
    urlKeys: Array.from(urlKeys),
    githubRepoKeys: Array.from(githubRepoKeys),
  };
}

export function buildPackageFileSearchKeys(
  versions?: ReadonlyArray<{ files?: ReadonlyArray<{ path?: string }> }>,
): string[] {
  if (!Array.isArray(versions) || versions.length === 0) return [];
  const out = new Set<string>();
  for (const version of versions) {
    if (!Array.isArray(version?.files)) continue;
    for (const file of version.files) {
      const rawPath = String(file?.path ?? '').trim();
      if (!rawPath) continue;
      const normalizedPath = rawPath.replace(/\\/g, '/');
      const baseName = normalizedPath.slice(normalizedPath.lastIndexOf('/') + 1).trim();
      if (!baseName) continue;
      const key = normalize(baseName);
      if (key) out.add(key);
    }
  }
  return Array.from(out);
}

type RawToken = {
  raw: string;
  quoted: boolean;
  isOrOperator: boolean;
};

function tokenizeRawQuery(input: string): RawToken[] {
  const tokens: RawToken[] = [];
  const len = input.length;
  let i = 0;

  while (i < len) {
    while (i < len && isSearchWhitespace(input[i])) i += 1;
    if (i >= len) break;

    let raw = '';
    let quoted = false;
    let inQuotes = false;

    while (i < len) {
      const ch = input[i];
      if (ch === '"') {
        quoted = true;
        inQuotes = !inQuotes;
        raw += ch;
        i += 1;
        continue;
      }
      if (!inQuotes && isSearchWhitespace(ch)) {
        break;
      }
      raw += ch;
      i += 1;
    }

    if (raw) {
      const isOrOperator = !quoted && (raw === 'OR' || raw === 'ＯＲ');
      tokens.push({ raw, quoted, isOrOperator });
    }
  }

  return tokens;
}

function resolveOperatorName(rawField: string): SearchFieldOperator | null {
  const key = normalize(rawField);
  if (!key) return null;
  return OPERATOR_ALIAS_MAP[key] ?? null;
}

function unquoteSegment(segment: string): { value: string; wasQuoted: boolean } {
  const trimmed = segment.trim();
  if (!trimmed) return { value: '', wasQuoted: false };
  if (trimmed.startsWith('"')) {
    const inner = trimmed.endsWith('"') && trimmed.length >= 2 ? trimmed.slice(1, -1) : trimmed.slice(1);
    return { value: inner, wasQuoted: true };
  }
  return { value: trimmed, wasQuoted: false };
}

export function canUseCompactNeedle(normalized: string, compact: string): boolean {
  if (!compact || compact.length < 2) return false;
  // "2.0" -> "20" のように記号除去後に数字だけになるケースでの誤爆 (例: 2026 への一致) を防ぐ
  if (compact !== normalized && /^\d+$/.test(compact)) return false;
  return true;
}

function parseSearchTerm(token: RawToken): SearchTerm | null {
  let body = token.raw;
  let negated = false;

  if (body.startsWith('-') || body.startsWith('－')) {
    if (body.length === 1) return null;
    negated = true;
    body = body.slice(1);
  }

  let field: SearchFieldOperator | null = null;
  let valueSegment = body;

  if (!body.startsWith('"')) {
    const colonIdx = body.search(/[:：]/);
    if (colonIdx > 0) {
      const candidateField = body.slice(0, colonIdx);
      const resolvedField = resolveOperatorName(candidateField);
      if (resolvedField) {
        field = resolvedField;
        valueSegment = body.slice(colonIdx + 1);
      }
    }
  }

  const { value, wasQuoted } = unquoteSegment(valueSegment);
  const trimmedValue = value.trim();
  if (!trimmedValue) return null;

  const normalized = normalize(trimmedValue);
  if (!normalized) return null;

  const compact = normalizeCompact(trimmedValue);
  const canUseCompact = !wasQuoted && canUseCompactNeedle(normalized, compact);

  const githubRepoKey = field === null ? extractGitHubRepoKey(trimmedValue) : null;
  const githubOwnerKey = field === null && !githubRepoKey ? extractGitHubOwnerKey(trimmedValue) : null;
  const niconiIdFromUrl = field === null || field === 'commons' ? extractNiconiCommonsId(trimmedValue) : null;
  const bareNiconiVariants = field === null || field === 'commons' ? extractBareNiconiIdVariants(normalized) : [];
  const urlKey =
    field === null && !githubRepoKey && !githubOwnerKey && !niconiIdFromUrl
      ? normalizeUrlForSearch(trimmedValue)
      : null;

  const isUrlToken = Boolean(githubRepoKey || githubOwnerKey || niconiIdFromUrl || urlKey);
  const supportsRomajiAndSynonyms =
    !wasQuoted && !isUrlToken && (field === null || field === 'tag' || field === 'type' || field === 'author');
  const expanded = supportsRomajiAndSynonyms
    ? expandSearchTermVariants(normalized)
    : { romajiHiragana: [], synonyms: [] };
  const romajiHiragana = expanded.romajiHiragana;
  const partialRomaji =
    supportsRomajiAndSynonyms && romajiHiragana.length === 0 ? extractPartialRomajiPrefix(normalized) : null;
  const synonyms = field === 'author' ? [] : expanded.synonyms;
  const expandedCompactKeys = Array.from(
    new Set(
      [...romajiHiragana, ...synonyms]
        .map((variant) => {
          const c = normalizeCompact(variant);
          return canUseCompactNeedle(variant, c) ? c : '';
        })
        .filter(Boolean),
    ),
  );

  return {
    raw: token.raw,
    value: trimmedValue,
    normalized,
    compact,
    canUseCompact,
    romajiHiragana,
    partialRomaji,
    synonyms,
    expandedCompactKeys,
    negated,
    isPhrase: wasQuoted,
    field,
    githubRepoKey,
    githubOwnerKey,
    niconiIdFromUrl,
    bareNiconiVariants,
    urlKey,
  };
}

export function parseSearchQuery(q: unknown): ParsedSearchQuery {
  const raw = typeof q === 'string' ? q : String(q ?? '');
  if (!raw.trim()) return { clauses: [] };

  const tokens = tokenizeRawQuery(raw);
  const clauses: SearchTerm[][] = [];
  let pendingOr = false;

  for (const token of tokens) {
    if (token.isOrOperator) {
      if (clauses.length > 0) {
        pendingOr = true;
      }
      continue;
    }
    const term = parseSearchTerm(token);
    if (!term) continue;
    if (pendingOr && clauses.length > 0) {
      clauses[clauses.length - 1].push(term);
      pendingOr = false;
    } else {
      clauses.push([term]);
      pendingOr = false;
    }
  }

  return { clauses };
}

function matchesUrlKey(itemUrlKey: string, queryUrlKey: string): boolean {
  if (itemUrlKey === queryUrlKey) return true;
  if (itemUrlKey.includes(queryUrlKey)) return true;
  // パッケージ配布元URL配下のサブページ (例: /releases/...) を直入れした場合にも対応
  if (itemUrlKey.includes('/') && queryUrlKey.startsWith(`${itemUrlKey}/`)) return true;
  return false;
}

function toCompactFallback(precomputed: string | null | undefined, normal: string | null | undefined): string {
  if (typeof precomputed === 'string') return precomputed;
  return normal ? normalizeCompact(normal) : '';
}

function toCompactArrayFallback(precomputed: string[] | undefined, normals: string[] | undefined): string[] {
  if (precomputed && precomputed.length > 0) return precomputed;
  if (!normals || normals.length === 0) return [];
  return normals.map((value) => normalizeCompact(value)).filter(Boolean);
}

function matchesAnyNeedle(
  normalKeys: readonly string[],
  compactKeys: readonly string[],
  normalNeedles: readonly string[],
  compactNeedles: readonly string[],
): boolean {
  for (const key of normalKeys) {
    if (!key) continue;
    for (const needle of normalNeedles) {
      if (needle && key.includes(needle)) return true;
    }
  }
  if (compactNeedles.length > 0) {
    for (const key of compactKeys) {
      if (!key) continue;
      for (const needle of compactNeedles) {
        if (needle && key.includes(needle)) return true;
      }
    }
  }
  return false;
}

export type PartialRomajiMatchMode = 'auto' | 'candidates' | 'completedPrefix';

export interface QueryMatcherOptions {
  partialRomajiMode?: PartialRomajiMatchMode;
}

export function resolvePartialRomajiNeedles(term: SearchTerm, mode: PartialRomajiMatchMode = 'auto'): string[] {
  const partial = term.partialRomaji;
  if (!partial || term.negated) return [];
  if (mode === 'completedPrefix') {
    return partial.completedKana ? [partial.completedKana] : [];
  }
  if (mode === 'candidates') {
    return partial.candidates;
  }
  // auto モード: 確定済みかなが2文字以上 (例: ennk, ennko-, bokas, i-jing) のときのみ候補を返す
  // 短い英単語 (MIT, MOD, SUB, BAR など1かな+子音) への誤爆を防ぐ
  if (partial.completedKana.length >= 2) {
    return partial.candidates;
  }
  return [];
}

function matchPositiveTerm(
  item: SearchableItem,
  term: SearchTerm,
  partialRomajiMode: PartialRomajiMatchMode = 'auto',
): boolean {
  const needle = term.normalized;
  const primaryCompactNeedles = term.canUseCompact ? [term.compact] : [];
  const partialRomajiNeedles = resolvePartialRomajiNeedles(term, partialRomajiMode);
  const partialRomajiCompactNeedles = partialRomajiNeedles.map((v) => normalizeCompact(v)).filter((v) => v.length >= 2);

  if (term.field === 'author') {
    const normalKeys = [
      item.authorKey || '',
      item.originalAuthorKey || '',
      ...(!term.isPhrase ? [item.authorReadingKey || '', item.originalAuthorReadingKey || ''] : []),
    ];
    const compactKeys = [
      toCompactFallback(item.authorCompactKey, item.authorKey),
      toCompactFallback(item.originalAuthorCompactKey, item.originalAuthorKey),
      ...(!term.isPhrase
        ? [
            toCompactFallback(item.authorReadingCompactKey, item.authorReadingKey),
            toCompactFallback(item.originalAuthorReadingCompactKey, item.originalAuthorReadingKey),
          ]
        : []),
    ];
    return matchesAnyNeedle(
      normalKeys,
      compactKeys,
      [needle, ...term.romajiHiragana, ...partialRomajiNeedles],
      [...primaryCompactNeedles, ...term.expandedCompactKeys, ...partialRomajiCompactNeedles],
    );
  }

  if (term.field === 'tag') {
    const tagKeys = [...(item.tagKeys ?? []), ...(!term.isPhrase ? (item.tagReadingKeys ?? []) : [])];
    const tagCompactKeys = [
      ...toCompactArrayFallback(item.tagCompactKeys, item.tagKeys),
      ...(!term.isPhrase ? toCompactArrayFallback(item.tagReadingCompactKeys, item.tagReadingKeys) : []),
    ];
    return matchesAnyNeedle(
      tagKeys,
      tagCompactKeys,
      [needle, ...term.romajiHiragana, ...partialRomajiNeedles, ...term.synonyms],
      [...primaryCompactNeedles, ...term.expandedCompactKeys, ...partialRomajiCompactNeedles],
    );
  }

  if (term.field === 'type') {
    const typeKeys =
      item.typeKeys && item.typeKeys.length > 0
        ? item.typeKeys
        : buildPackageTypeSearchKeys(item.packageType, item.typeLabel);
    const typeCompactKeys = toCompactArrayFallback(item.typeCompactKeys, typeKeys);
    return matchesAnyNeedle(
      typeKeys,
      typeCompactKeys,
      [needle, ...term.romajiHiragana, ...partialRomajiNeedles, ...term.synonyms],
      [...primaryCompactNeedles, ...term.expandedCompactKeys, ...partialRomajiCompactNeedles],
    );
  }

  if (term.field === 'license') {
    const licenseKeys = item.licenseKeys ?? [];
    const licenseCompactKeys = toCompactArrayFallback(item.licenseCompactKeys, licenseKeys);
    return matchesAnyNeedle(licenseKeys, licenseCompactKeys, [needle], primaryCompactNeedles);
  }

  if (term.field === 'source') {
    return (item.sourceKeys ?? []).some((key) => key.includes(needle));
  }

  if (term.field === 'id') {
    const idKey = item.idKey || '';
    const idCompactKey = toCompactFallback(item.idCompactKey, item.idKey);
    return matchesAnyNeedle([idKey], [idCompactKey], [needle], primaryCompactNeedles);
  }

  if (term.field === 'commons') {
    const ncKey = item.niconiCommonsKey || '';
    if (!ncKey) return false;
    if (term.niconiIdFromUrl) return ncKey === term.niconiIdFromUrl;
    if (term.bareNiconiVariants.length > 0) {
      return term.bareNiconiVariants.some((variant) => ncKey.includes(variant));
    }
    return ncKey.includes(needle);
  }

  if (term.githubRepoKey) {
    if ((item.githubRepoKeys ?? []).includes(term.githubRepoKey)) return true;
    if ((item.urlKeys ?? []).some((u) => u.includes(term.githubRepoKey!))) return true;
    return false;
  }

  if (term.githubOwnerKey) {
    const prefix = `${term.githubOwnerKey}/`;
    const gistPrefix = `gist:${term.githubOwnerKey}/`;
    if ((item.githubRepoKeys ?? []).some((repo) => repo.startsWith(prefix) || repo.startsWith(gistPrefix))) {
      return true;
    }
    return false;
  }

  if (term.niconiIdFromUrl) {
    const ncKey = item.niconiCommonsKey || '';
    if (ncKey === term.niconiIdFromUrl) return true;
    if ((item.urlKeys ?? []).some((u) => u.includes(term.niconiIdFromUrl!))) return true;
    return false;
  }

  if (term.urlKey) {
    if ((item.urlKeys ?? []).some((u) => matchesUrlKey(u, term.urlKey!))) return true;
    return false;
  }

  if (term.bareNiconiVariants.length > 0 && item.niconiCommonsKey) {
    if (term.bareNiconiVariants.some((variant) => item.niconiCommonsKey!.includes(variant))) {
      return true;
    }
  }

  const typeKeys =
    item.typeKeys && item.typeKeys.length > 0
      ? item.typeKeys
      : buildPackageTypeSearchKeys(item.packageType, item.typeLabel);

  const generalKeys: string[] = [
    item.nameKey || '',
    item.authorKey || '',
    item.originalAuthorKey || '',
    item.summaryKey || '',
    item.idKey || '',
    item.niconiCommonsKey || '',
    ...(item.tagKeys ?? []),
    ...typeKeys,
    ...(item.licenseKeys ?? []),
    ...(item.githubRepoKeys ?? []),
    ...(item.urlKeys ?? []),
    ...(item.fileKeys ?? []),
    ...(!term.isPhrase
      ? [
          item.nameReadingKey || '',
          item.authorReadingKey || '',
          item.originalAuthorReadingKey || '',
          item.summaryReadingKey || '',
          ...(item.tagReadingKeys ?? []),
        ]
      : []),
  ];

  const generalCompactKeys: string[] = [
    toCompactFallback(item.nameCompactKey, item.nameKey),
    toCompactFallback(item.authorCompactKey, item.authorKey),
    toCompactFallback(item.originalAuthorCompactKey, item.originalAuthorKey),
    toCompactFallback(item.summaryCompactKey, item.summaryKey),
    toCompactFallback(item.idCompactKey, item.idKey),
    ...toCompactArrayFallback(item.tagCompactKeys, item.tagKeys),
    ...toCompactArrayFallback(item.typeCompactKeys, typeKeys),
    ...toCompactArrayFallback(item.licenseCompactKeys, item.licenseKeys),
    ...toCompactArrayFallback(item.fileCompactKeys, item.fileKeys),
    ...(!term.isPhrase
      ? [
          toCompactFallback(item.nameReadingCompactKey, item.nameReadingKey),
          toCompactFallback(item.authorReadingCompactKey, item.authorReadingKey),
          toCompactFallback(item.originalAuthorReadingCompactKey, item.originalAuthorReadingKey),
          toCompactFallback(item.summaryReadingCompactKey, item.summaryReadingKey),
          ...toCompactArrayFallback(item.tagReadingCompactKeys, item.tagReadingKeys),
        ]
      : []),
  ];

  const allNormalNeedles = [needle, ...term.romajiHiragana, ...partialRomajiNeedles, ...term.synonyms];
  const allCompactNeedles = [...primaryCompactNeedles, ...term.expandedCompactKeys, ...partialRomajiCompactNeedles];

  return matchesAnyNeedle(generalKeys, generalCompactKeys, allNormalNeedles, allCompactNeedles);
}

function matchSingleTerm(
  item: SearchableItem,
  term: SearchTerm,
  partialRomajiMode: PartialRomajiMatchMode = 'auto',
): boolean {
  const matched = matchPositiveTerm(item, term, partialRomajiMode);
  return term.negated ? !matched : matched;
}

export function createQueryMatcher(q: unknown, options: QueryMatcherOptions = {}): (item: SearchableItem) => boolean {
  const { clauses } = parseSearchQuery(q);
  if (clauses.length === 0) return () => true;
  const mode = options.partialRomajiMode ?? 'auto';
  return (item: SearchableItem) =>
    clauses.every((orGroup) => orGroup.some((term) => matchSingleTerm(item, term, mode)));
}

function hasPendingRomajiTerm(clauses: readonly SearchTerm[][]): boolean {
  return clauses.some((orGroup) => orGroup.some((term) => !term.negated && term.partialRomaji !== null));
}

export interface SearchFilterResult<T> {
  items: T[];
  isFuzzyFallback: boolean;
  fuzzyScores: Map<T, number>;
}

function collectFuzzyPatternsForTerm(term: SearchTerm): { normal: string[]; compact: string[] } {
  if (term.isPhrase || term.negated) return { normal: [], compact: [] };
  if (term.githubRepoKey || term.githubOwnerKey || term.niconiIdFromUrl || term.urlKey) {
    return { normal: [], compact: [] };
  }
  const normalSet = new Set<string>();
  const compactSet = new Set<string>();

  if (countCodePoints(term.normalized) >= 3) {
    normalSet.add(term.normalized);
  }
  if (term.canUseCompact && countCodePoints(term.compact) >= 3) {
    compactSet.add(term.compact);
  }
  for (const kana of term.romajiHiragana) {
    if (countCodePoints(kana) >= 3) {
      normalSet.add(kana);
      const c = normalizeCompact(kana);
      if (canUseCompactNeedle(kana, c) && countCodePoints(c) >= 3) {
        compactSet.add(c);
      }
    }
  }

  return {
    normal: Array.from(normalSet),
    compact: Array.from(compactSet),
  };
}

function bestFuzzyFieldScore(
  keys: readonly string[],
  patterns: readonly string[],
  weight: number,
  minPatternChars = 3,
): number {
  if (keys.length === 0 || patterns.length === 0) return 0;
  let best = 0;
  for (const pattern of patterns) {
    if (countCodePoints(pattern) < minPatternChars) continue;
    for (const key of keys) {
      if (!key) continue;
      const sim = matchFuzzyTextScore(key, pattern);
      if (sim > 0) {
        const weighted = sim * weight;
        if (weighted > best) best = weighted;
      }
    }
  }
  return best;
}

function scorePositiveTermFuzzy(item: SearchableItem, term: SearchTerm): number {
  // 複数語 AND クエリ (例: `easign スクリプト`) で片方が通常一致する場合は高スコアで通す
  if (matchPositiveTerm(item, term, 'auto')) {
    return 120;
  }

  const patterns = collectFuzzyPatternsForTerm(term);
  if (patterns.normal.length === 0 && patterns.compact.length === 0) {
    return 0;
  }

  if (term.field === 'author') {
    const authorNorm = [item.authorKey || ''];
    const authorComp = [toCompactFallback(item.authorCompactKey, item.authorKey)];
    const authorReadNorm = [item.authorReadingKey || ''];
    const authorReadComp = [toCompactFallback(item.authorReadingCompactKey, item.authorReadingKey)];
    const origNorm = [item.originalAuthorKey || ''];
    const origComp = [toCompactFallback(item.originalAuthorCompactKey, item.originalAuthorKey)];
    const origReadNorm = [item.originalAuthorReadingKey || ''];
    const origReadComp = [toCompactFallback(item.originalAuthorReadingCompactKey, item.originalAuthorReadingKey)];
    return Math.max(
      bestFuzzyFieldScore(authorNorm, patterns.normal, 100),
      bestFuzzyFieldScore(authorComp, patterns.compact, 98),
      bestFuzzyFieldScore(authorReadNorm, patterns.normal, 92),
      bestFuzzyFieldScore(authorReadComp, patterns.compact, 90),
      bestFuzzyFieldScore(origNorm, patterns.normal, 85),
      bestFuzzyFieldScore(origComp, patterns.compact, 83),
      bestFuzzyFieldScore(origReadNorm, patterns.normal, 80),
      bestFuzzyFieldScore(origReadComp, patterns.compact, 78),
    );
  }

  if (term.field === 'tag') {
    const tagNorm = item.tagKeys ?? [];
    const tagComp = toCompactArrayFallback(item.tagCompactKeys, tagNorm);
    const tagReadNorm = item.tagReadingKeys ?? [];
    const tagReadComp = toCompactArrayFallback(item.tagReadingCompactKeys, tagReadNorm);
    return Math.max(
      bestFuzzyFieldScore(tagNorm, patterns.normal, 100),
      bestFuzzyFieldScore(tagComp, patterns.compact, 98),
      bestFuzzyFieldScore(tagReadNorm, patterns.normal, 92),
      bestFuzzyFieldScore(tagReadComp, patterns.compact, 90),
    );
  }

  if (term.field === 'type') {
    const typeKeys =
      item.typeKeys && item.typeKeys.length > 0
        ? item.typeKeys
        : buildPackageTypeSearchKeys(item.packageType, item.typeLabel);
    const typeComp = toCompactArrayFallback(item.typeCompactKeys, typeKeys);
    return Math.max(
      bestFuzzyFieldScore(typeKeys, patterns.normal, 100),
      bestFuzzyFieldScore(typeComp, patterns.compact, 98),
    );
  }

  if (term.field === 'license') {
    const licNorm = item.licenseKeys ?? [];
    const licComp = toCompactArrayFallback(item.licenseCompactKeys, licNorm);
    return Math.max(
      bestFuzzyFieldScore(licNorm, patterns.normal, 100),
      bestFuzzyFieldScore(licComp, patterns.compact, 98),
    );
  }

  if (term.field === 'id') {
    const idNorm = [item.idKey || ''];
    const idComp = [toCompactFallback(item.idCompactKey, item.idKey)];
    return Math.max(
      bestFuzzyFieldScore(idNorm, patterns.normal, 100),
      bestFuzzyFieldScore(idComp, patterns.compact, 98),
    );
  }

  if (term.field === 'source' || term.field === 'commons') {
    return 0;
  }

  // フィールド未指定の一般検索: タイトル > 作者 > タグ > ID > 種類 > ファイル > 概要 の重みで採点
  const nameNorm = [item.nameKey || ''];
  const nameComp = [toCompactFallback(item.nameCompactKey, item.nameKey)];
  const nameReadNorm = [item.nameReadingKey || ''];
  const nameReadComp = [toCompactFallback(item.nameReadingCompactKey, item.nameReadingKey)];
  const authorNorm = [item.authorKey || '', item.originalAuthorKey || ''];
  const authorComp = [
    toCompactFallback(item.authorCompactKey, item.authorKey),
    toCompactFallback(item.originalAuthorCompactKey, item.originalAuthorKey),
  ];
  const authorReadNorm = [item.authorReadingKey || '', item.originalAuthorReadingKey || ''];
  const authorReadComp = [
    toCompactFallback(item.authorReadingCompactKey, item.authorReadingKey),
    toCompactFallback(item.originalAuthorReadingCompactKey, item.originalAuthorReadingKey),
  ];
  const tagNorm = item.tagKeys ?? [];
  const tagComp = toCompactArrayFallback(item.tagCompactKeys, tagNorm);
  const tagReadNorm = item.tagReadingKeys ?? [];
  const tagReadComp = toCompactArrayFallback(item.tagReadingCompactKeys, tagReadNorm);
  const idNorm = [item.idKey || ''];
  const idComp = [toCompactFallback(item.idCompactKey, item.idKey)];
  const typeKeys =
    item.typeKeys && item.typeKeys.length > 0
      ? item.typeKeys
      : buildPackageTypeSearchKeys(item.packageType, item.typeLabel);
  const typeComp = toCompactArrayFallback(item.typeCompactKeys, typeKeys);
  const fileNorm = item.fileKeys ?? [];
  const fileComp = toCompactArrayFallback(item.fileCompactKeys, fileNorm);
  const summaryNorm = [item.summaryKey || ''];
  const summaryReadNorm = [item.summaryReadingKey || ''];

  return Math.max(
    bestFuzzyFieldScore(nameNorm, patterns.normal, 100, 3),
    bestFuzzyFieldScore(nameComp, patterns.compact, 96, 3),
    bestFuzzyFieldScore(nameReadNorm, patterns.normal, 94, 3),
    bestFuzzyFieldScore(nameReadComp, patterns.compact, 90, 3),
    bestFuzzyFieldScore(authorNorm, patterns.normal, 85, 3),
    bestFuzzyFieldScore(authorComp, patterns.compact, 82, 3),
    bestFuzzyFieldScore(authorReadNorm, patterns.normal, 80, 3),
    bestFuzzyFieldScore(authorReadComp, patterns.compact, 77, 3),
    bestFuzzyFieldScore(tagNorm, patterns.normal, 80, 3),
    bestFuzzyFieldScore(tagComp, patterns.compact, 78, 3),
    bestFuzzyFieldScore(tagReadNorm, patterns.normal, 76, 3),
    bestFuzzyFieldScore(tagReadComp, patterns.compact, 74, 3),
    bestFuzzyFieldScore(idNorm, patterns.normal, 75, 4),
    bestFuzzyFieldScore(idComp, patterns.compact, 72, 4),
    bestFuzzyFieldScore(typeKeys, patterns.normal, 60, 4),
    bestFuzzyFieldScore(typeComp, patterns.compact, 58, 4),
    bestFuzzyFieldScore(fileNorm, patterns.normal, 55, 4),
    bestFuzzyFieldScore(fileComp, patterns.compact, 52, 4),
    bestFuzzyFieldScore(summaryNorm, patterns.normal, 45, 4),
    bestFuzzyFieldScore(summaryReadNorm, patterns.normal, 42, 4),
  );
}

function evaluateClausesFuzzyScore(item: SearchableItem, clauses: readonly SearchTerm[][]): number {
  let totalScore = 0;
  let positiveClauseCount = 0;

  for (const orGroup of clauses) {
    let bestGroupScore = 0;
    let groupMatched = false;

    for (const term of orGroup) {
      if (term.negated) {
        // 除外語 (-word) は誤除外を防ぐため常に厳密判定のみ (あいまい除外はしない)
        if (!matchPositiveTerm(item, term, 'auto')) {
          groupMatched = true;
        }
        continue;
      }
      const termScore = scorePositiveTermFuzzy(item, term);
      if (termScore > 0) {
        groupMatched = true;
        if (termScore > bestGroupScore) bestGroupScore = termScore;
      }
    }

    if (!groupMatched) return 0;
    if (bestGroupScore > 0) {
      totalScore += bestGroupScore;
      positiveClauseCount += 1;
    }
  }

  return positiveClauseCount > 0 ? totalScore / positiveClauseCount : 1;
}

function hasFuzzyEligibleTerm(clauses: readonly SearchTerm[][]): boolean {
  return clauses.some((orGroup) =>
    orGroup.some((term) => {
      const patterns = collectFuzzyPatternsForTerm(term);
      return patterns.normal.length > 0 || patterns.compact.length > 0;
    }),
  );
}

/**
 * 検索クエリでアイテム配列を絞り込む。
 * 1) 通常一致 (NFKC/記号無視/ローマ字/シノニム/2文字以上確定かなの部分ローマ字)
 * 2) 0件なら母音待ちローマ字の前方候補 (`candidates`)
 * 3) 0件ならタイポ救済のあいまい検索 (Damerau-Levenshtein + 関連度)
 * 4) 0件なら確定済みかなプレフィックス (`completedPrefix`)
 */
export function searchCatalogItems<T extends SearchableItem>(items: readonly T[], q: unknown): SearchFilterResult<T> {
  const { clauses } = parseSearchQuery(q);
  const emptyScores = new Map<T, number>();
  if (clauses.length === 0) {
    return { items: [...items], isFuzzyFallback: false, fuzzyScores: emptyScores };
  }

  const autoMatched = items.filter((item) =>
    clauses.every((orGroup) => orGroup.some((term) => matchSingleTerm(item, term, 'auto'))),
  );
  if (autoMatched.length > 0) {
    return { items: autoMatched, isFuzzyFallback: false, fuzzyScores: emptyScores };
  }

  const hasPendingRomaji = hasPendingRomajiTerm(clauses);
  if (hasPendingRomaji) {
    const candidateMatched = items.filter((item) =>
      clauses.every((orGroup) => orGroup.some((term) => matchSingleTerm(item, term, 'candidates'))),
    );
    if (candidateMatched.length > 0) {
      return { items: candidateMatched, isFuzzyFallback: false, fuzzyScores: emptyScores };
    }
  }

  if (hasFuzzyEligibleTerm(clauses)) {
    const fuzzyScores = new Map<T, number>();
    const fuzzyMatched: T[] = [];
    for (const item of items) {
      const score = evaluateClausesFuzzyScore(item, clauses);
      if (score > 0) {
        fuzzyScores.set(item, score);
        fuzzyMatched.push(item);
      }
    }
    if (fuzzyMatched.length > 0) {
      return { items: fuzzyMatched, isFuzzyFallback: true, fuzzyScores };
    }
  }

  if (hasPendingRomaji) {
    const completedMatched = items.filter((item) =>
      clauses.every((orGroup) => orGroup.some((term) => matchSingleTerm(item, term, 'completedPrefix'))),
    );
    if (completedMatched.length > 0) {
      return { items: completedMatched, isFuzzyFallback: false, fuzzyScores: emptyScores };
    }
  }

  return { items: [], isFuzzyFallback: false, fuzzyScores: emptyScores };
}

export function filterItemsBySearchQuery<T extends SearchableItem>(items: readonly T[], q: unknown): T[] {
  return searchCatalogItems(items, q).items;
}

export function formatSearchOperatorToken(field: SearchFieldOperator, value: string, negated = false): string {
  const trimmed = value.trim();
  const prefix = `${negated ? '-' : ''}${field}:`;
  if (!trimmed) return prefix;
  const needsQuotes = /[\s\u3000"]/.test(trimmed);
  if (!needsQuotes) return `${prefix}${trimmed}`;
  return `${prefix}"${trimmed.replace(/"/g, '')}"`;
}

function isSuggestibleOperator(field: SearchFieldOperator | null): field is SearchSuggestibleOperator {
  return field !== null && field !== 'commons';
}

export function getActiveSearchToken(query: string, cursorPos: number): ActiveSearchToken {
  const safeCursor = Math.max(0, Math.min(cursorPos, query.length));

  // カーソル位置を含むトークンの開始/終了位置を引用符を考慮して特定する
  let i = 0;
  let tokenStart = safeCursor;
  let tokenEnd = safeCursor;

  while (i < query.length) {
    while (i < query.length && isSearchWhitespace(query[i])) i += 1;
    if (i >= query.length) break;

    const start = i;
    let inQuotes = false;
    while (i < query.length) {
      const ch = query[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
        i += 1;
        continue;
      }
      if (!inQuotes && isSearchWhitespace(ch)) break;
      i += 1;
    }
    const end = i;

    if (safeCursor >= start && safeCursor <= end) {
      tokenStart = start;
      tokenEnd = end;
      break;
    }
  }

  const raw = query.slice(tokenStart, tokenEnd);
  let body = raw;
  let negated = false;
  if (body.startsWith('-') || body.startsWith('－')) {
    negated = true;
    body = body.slice(1);
  }

  let field: SearchSuggestibleOperator | null = null;
  let rawField = body;
  let hasColon = false;
  let value = '';
  let quoted = false;

  if (!body.startsWith('"')) {
    const colonIdx = body.search(/[:：]/);
    if (colonIdx > 0) {
      rawField = body.slice(0, colonIdx);
      const resolved = resolveOperatorName(rawField);
      if (isSuggestibleOperator(resolved)) {
        field = resolved;
        hasColon = true;
        const parsedVal = unquoteSegment(body.slice(colonIdx + 1));
        value = parsedVal.value;
        quoted = parsedVal.wasQuoted;
      }
    }
  }

  return {
    start: tokenStart,
    end: tokenEnd,
    raw,
    negated,
    field,
    rawField,
    hasColon,
    value,
    quoted,
  };
}

export function applySearchSuggestion(
  query: string,
  token: ActiveSearchToken,
  replacement: string,
  appendSpace: boolean,
): { nextQuery: string; nextCursorPos: number } {
  const before = query.slice(0, token.start);
  const after = query.slice(token.end);
  const needsTrailingSpace = appendSpace && (after.length === 0 || !isSearchWhitespace(after[0]));
  const inserted = needsTrailingSpace ? `${replacement} ` : replacement;
  const nextQuery = `${before}${inserted}${after}`;
  const nextCursorPos = before.length + inserted.length;
  return { nextQuery, nextCursorPos };
}
