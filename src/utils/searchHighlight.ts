import { getDownloadSourceCategory, type DownloadSourceCategory } from './installer/policy';
import type { JapaneseReadingSearchData } from './japaneseReading';
import {
  countCodePoints,
  findBestFuzzyAlignment,
  matchFuzzyTextScore,
  MIN_FUZZY_CONSECUTIVE_CHARS,
  toCodePointSeq,
} from './searchFuzzy';
import {
  buildDownloadSourceSearchKeys,
  buildPackageFileSearchKeys,
  buildPackageTypeSearchKeys,
  buildPackageUrlSearchKeys,
  canUseCompactNeedle,
  resolvePartialRomajiNeedles,
  type ParsedSearchQuery,
  type SearchTerm,
} from './searchQuery';
import type { InstallerSource } from './installer/types';
import {
  mapNormalizedRangeToOriginal,
  normalize,
  normalizeCompact,
  normalizeCompactWithMap,
  normalizeWithMap,
  type NormalizedTextWithMap,
} from './text';

export type HighlightMatchKind = 'exact' | 'fuzzy';

export interface HighlightRange {
  start: number;
  end: number;
  kind: HighlightMatchKind;
}

export interface HighlightSegment {
  text: string;
  kind: HighlightMatchKind | 'plain';
}

export type SearchMatchBadgeKind = 'id' | 'commons' | 'tag' | 'originalAuthor' | 'license' | 'file' | 'url' | 'source';

export interface SearchMatchBadge {
  kind: SearchMatchBadgeKind;
  value: string;
  valueRanges: HighlightRange[];
}

export interface PackageSearchHighlightResult {
  hasActiveQuery: boolean;
  nameRanges: HighlightRange[];
  authorRanges: HighlightRange[];
  summaryRanges: HighlightRange[];
  categoryRanges: HighlightRange[];
  categoryMatchedByAlias: boolean;
  visibleTagRanges: HighlightRange[][];
  matchBadges: SearchMatchBadge[];
}

export interface HighlightablePackageCardItem {
  id: string;
  name: string;
  author: string;
  originalAuthor?: string;
  summary: string;
  tags: string[];
  packageType: string;
  typeLabel?: string;
  niconiCommonsId?: string;
  licenses?: string[];
  packagePageUrl?: string;
  installationSource?: InstallerSource;
  versions?: ReadonlyArray<{ files?: ReadonlyArray<{ path?: string }> }>;
  githubRepoKeys?: string[];
  urlKeys?: string[];
  sourceKeys?: string[];
  fileKeys?: string[];
  nameReadingData?: JapaneseReadingSearchData | null;
  authorReadingData?: JapaneseReadingSearchData | null;
  originalAuthorReadingData?: JapaneseReadingSearchData | null;
  summaryReadingData?: JapaneseReadingSearchData | null;
  tagReadingDataList?: ReadonlyArray<JapaneseReadingSearchData | null>;
}

export interface AnalyzeHighlightOptions {
  visibleTagLimit?: number;
  maxMatchBadges?: number;
  resolveSourceLabel?: (category: DownloadSourceCategory) => string;
}

const MIN_HIGHLIGHT_CONSECUTIVE_CHARS = MIN_FUZZY_CONSECUTIVE_CHARS;

function findExactNormalizedRanges(mapped: NormalizedTextWithMap, normalizedNeedle: string): HighlightRange[] {
  if (!normalizedNeedle || countCodePoints(normalizedNeedle) < MIN_HIGHLIGHT_CONSECUTIVE_CHARS) {
    return [];
  }
  const hay = mapped.normalizedText;
  if (!hay || hay.length < normalizedNeedle.length) return [];

  const ranges: HighlightRange[] = [];
  let pos = 0;
  while (pos <= hay.length - normalizedNeedle.length) {
    const found = hay.indexOf(normalizedNeedle, pos);
    if (found < 0) break;
    const orig = mapNormalizedRangeToOriginal(mapped, found, found + normalizedNeedle.length);
    if (orig) {
      ranges.push({ start: orig[0], end: orig[1], kind: 'exact' });
    }
    pos = found + normalizedNeedle.length;
  }
  return ranges;
}

/**
 * Fuse.js の includeMatches を使わず共通の半大域 Damerau-Levenshtein アライメントで
 * タイポ救済位置を算出し連続2文字以上の区間だけを抽出する。
 */
function findFuzzyAlignmentRanges(
  mapped: NormalizedTextWithMap,
  normalizedNeedle: string,
): { ranges: HighlightRange[]; distance: number } | null {
  if (!normalizedNeedle || !mapped.normalizedText) return null;
  const fullTargetSeq = toCodePointSeq(mapped.normalizedText);
  const alignment = findBestFuzzyAlignment(mapped.normalizedText, normalizedNeedle, fullTargetSeq);
  if (!alignment) return null;

  const ranges: HighlightRange[] = [];
  for (const run of alignment.matchedRuns) {
    const orig = mapNormalizedRangeToOriginal(
      mapped,
      fullTargetSeq.utf16Starts[run.start],
      fullTargetSeq.utf16Ends[run.end - 1],
    );
    if (orig) {
      ranges.push({ start: orig[0], end: orig[1], kind: 'fuzzy' });
    }
  }
  return ranges.length > 0 ? { ranges, distance: alignment.distance } : null;
}

function findFuzzyNormalizedRanges(mapped: NormalizedTextWithMap, normalizedNeedle: string): HighlightRange[] {
  return findFuzzyAlignmentRanges(mapped, normalizedNeedle)?.ranges ?? [];
}

/** 複数範囲を元テキスト上で優先度マージする (exact が fuzzy に優先/隣接同種は結合) */
export function mergeHighlightRanges(textLength: number, ranges: readonly HighlightRange[]): HighlightRange[] {
  if (textLength <= 0 || ranges.length === 0) return [];
  const mask = new Uint8Array(textLength);
  for (const range of ranges) {
    const start = Math.max(0, Math.min(range.start, textLength));
    const end = Math.max(start, Math.min(range.end, textLength));
    const level = range.kind === 'exact' ? 2 : 1;
    for (let idx = start; idx < end; idx += 1) {
      if (level > mask[idx]) mask[idx] = level;
    }
  }

  const merged: HighlightRange[] = [];
  let curStart = -1;
  let curLevel = 0;

  for (let idx = 0; idx <= textLength; idx += 1) {
    const level = idx < textLength ? mask[idx] : 0;
    if (level !== curLevel) {
      if (curLevel > 0 && curStart >= 0) {
        merged.push({
          start: curStart,
          end: idx,
          kind: curLevel === 2 ? 'exact' : 'fuzzy',
        });
      }
      curStart = level > 0 ? idx : -1;
      curLevel = level;
    }
  }

  return merged;
}

export type HighlightNeedleInput =
  | string
  | { needle: string; allowCompact?: boolean; allowFuzzy?: boolean; allowReading?: boolean };

export interface FindHighlightOptions {
  allowCompact?: boolean;
  allowFuzzy?: boolean;
  allowReading?: boolean;
  readingData?: JapaneseReadingSearchData | null;
}

export function findHighlightRanges(
  rawText: string,
  needles: readonly HighlightNeedleInput[],
  options: FindHighlightOptions = {},
): HighlightRange[] {
  if (!rawText || needles.length === 0) return [];
  const defaultAllowCompact = options.allowCompact ?? true;
  const defaultAllowFuzzy = options.allowFuzzy ?? true;
  const defaultAllowReading = options.allowReading ?? true;
  const readingData = options.readingData ?? null;
  const mapped = normalizeWithMap(rawText);
  if (!mapped.normalizedText) return [];
  let compactMapped: NormalizedTextWithMap | null = null;

  const collected: HighlightRange[] = [];
  const seenNeedles = new Map<string, { allowCompact: boolean; allowFuzzy: boolean; allowReading: boolean }>();

  for (const entry of needles) {
    const rawNeedle = typeof entry === 'string' ? entry : entry.needle;
    const allowCompact = typeof entry === 'string' ? defaultAllowCompact : (entry.allowCompact ?? defaultAllowCompact);
    const allowFuzzy = typeof entry === 'string' ? defaultAllowFuzzy : (entry.allowFuzzy ?? defaultAllowFuzzy);
    const allowReading = typeof entry === 'string' ? defaultAllowReading : (entry.allowReading ?? defaultAllowReading);
    const normalizedNeedle = normalize(rawNeedle);
    if (!normalizedNeedle) continue;
    const prev = seenNeedles.get(normalizedNeedle);
    if (
      prev &&
      (!allowCompact || prev.allowCompact) &&
      (!allowFuzzy || prev.allowFuzzy) &&
      (!allowReading || prev.allowReading)
    ) {
      continue;
    }
    seenNeedles.set(normalizedNeedle, {
      allowCompact: Boolean(prev?.allowCompact || allowCompact),
      allowFuzzy: Boolean(prev?.allowFuzzy || allowFuzzy),
      allowReading: Boolean(prev?.allowReading || allowReading),
    });

    const exact = findExactNormalizedRanges(mapped, normalizedNeedle);
    if (exact.length > 0) {
      collected.push(...exact);
      continue;
    }

    if (allowCompact) {
      const compactNeedle = normalizeCompact(normalizedNeedle);
      if (canUseCompactNeedle(normalizedNeedle, compactNeedle)) {
        if (!compactMapped) {
          compactMapped = normalizeCompactWithMap(rawText);
        }
        const compactExact = findExactNormalizedRanges(compactMapped, compactNeedle);
        if (compactExact.length > 0) {
          collected.push(...compactExact);
          continue;
        }
      }
    }

    if (allowReading && readingData) {
      const readingExact = findExactNormalizedRanges(readingData.mapped, normalizedNeedle);
      if (readingExact.length > 0) {
        collected.push(...readingExact);
        continue;
      }
      if (allowCompact) {
        const compactNeedle = normalizeCompact(normalizedNeedle);
        if (canUseCompactNeedle(normalizedNeedle, compactNeedle)) {
          const readingCompactExact = findExactNormalizedRanges(readingData.compactMapped, compactNeedle);
          if (readingCompactExact.length > 0) {
            collected.push(...readingCompactExact);
            continue;
          }
        }
      }
    }

    if (allowFuzzy) {
      const candidates: Array<{ ranges: HighlightRange[]; distance: number }> = [];
      const normalFuzzy = findFuzzyAlignmentRanges(mapped, normalizedNeedle);
      if (normalFuzzy) candidates.push(normalFuzzy);

      const compactNeedle = allowCompact ? normalizeCompact(normalizedNeedle) : '';
      const canCompact = allowCompact && canUseCompactNeedle(normalizedNeedle, compactNeedle);

      if (canCompact) {
        if (!compactMapped) {
          compactMapped = normalizeCompactWithMap(rawText);
        }
        const compactFuzzy = findFuzzyAlignmentRanges(compactMapped, compactNeedle);
        if (compactFuzzy) candidates.push(compactFuzzy);
      }

      if (allowReading && readingData) {
        const readingFuzzy = findFuzzyAlignmentRanges(readingData.mapped, normalizedNeedle);
        if (readingFuzzy) candidates.push(readingFuzzy);
        if (canCompact) {
          const readingCompactFuzzy = findFuzzyAlignmentRanges(readingData.compactMapped, compactNeedle);
          if (readingCompactFuzzy) candidates.push(readingCompactFuzzy);
        }
      }

      // 通常/コンパクト/読みキーの中で編集距離最小を採用する (同距離は通常テキスト優先)
      let chosen: { ranges: HighlightRange[]; distance: number } | null = null;
      for (const candidate of candidates) {
        if (!chosen || candidate.distance < chosen.distance) {
          chosen = candidate;
        }
      }
      if (chosen) {
        collected.push(...chosen.ranges);
      }
    }
  }

  return mergeHighlightRanges(rawText.length, collected);
}

export function splitTextWithHighlights(rawText: string, ranges: readonly HighlightRange[]): HighlightSegment[] {
  if (!rawText) return [];
  if (ranges.length === 0) return [{ text: rawText, kind: 'plain' }];

  const normalizedRanges = mergeHighlightRanges(rawText.length, ranges);
  if (normalizedRanges.length === 0) return [{ text: rawText, kind: 'plain' }];

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const range of normalizedRanges) {
    if (range.start > cursor) {
      segments.push({ text: rawText.slice(cursor, range.start), kind: 'plain' });
    }
    if (range.end > range.start) {
      segments.push({ text: rawText.slice(range.start, range.end), kind: range.kind });
    }
    cursor = range.end;
  }
  if (cursor < rawText.length) {
    segments.push({ text: rawText.slice(cursor), kind: 'plain' });
  }
  return segments;
}

function isUrlOnlyTerm(term: SearchTerm): boolean {
  return Boolean(term.githubRepoKey || term.githubOwnerKey || term.niconiIdFromUrl || term.urlKey);
}

function extractFileBasenames(item: HighlightablePackageCardItem): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const version of item.versions ?? []) {
    for (const file of version?.files ?? []) {
      const rawPath = String(file?.path ?? '').trim();
      if (!rawPath) continue;
      const normalizedPath = rawPath.replace(/\\/g, '/');
      const baseName = normalizedPath.slice(normalizedPath.lastIndexOf('/') + 1).trim();
      if (!baseName) continue;
      const key = normalize(baseName);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(baseName);
    }
  }
  return out;
}

function formatCompactUrlDisplay(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    if (host.toLowerCase() === 'github.com') {
      const segments = path.split('/').filter(Boolean);
      if (segments.length >= 2) return `${segments[0]}/${segments[1]}`;
    }
    return `${host}${path}`;
  } catch {
    return trimmed;
  }
}

function matchesUrlKeyForHighlight(itemUrlKey: string, queryUrlKey: string): boolean {
  if (itemUrlKey === queryUrlKey) return true;
  if (itemUrlKey.includes(queryUrlKey)) return true;
  if (itemUrlKey.includes('/') && queryUrlKey.startsWith(`${itemUrlKey}/`)) return true;
  return false;
}

function doesTermMatchText(
  normalizedField: string,
  term: SearchTerm,
  mappedField?: NormalizedTextWithMap,
  compactField?: string,
  allowSynonyms = true,
  readingData?: JapaneseReadingSearchData | null,
): boolean {
  if (!normalizedField || isUrlOnlyTerm(term)) return false;
  if (normalizedField.includes(term.normalized)) return true;
  const effectiveCompact = compactField ?? normalizeCompact(normalizedField);
  if (term.canUseCompact && effectiveCompact.includes(term.compact)) return true;
  if (!term.isPhrase) {
    const readingNorm = readingData?.mapped.normalizedText || '';
    const readingCompact = readingData?.compactMapped.normalizedText || '';
    if (readingNorm && readingNorm.includes(term.normalized)) return true;
    if (term.canUseCompact && readingCompact && readingCompact.includes(term.compact)) return true;

    const romajiNeedles = [...term.romajiHiragana, ...resolvePartialRomajiNeedles(term, 'candidates')];
    for (const kana of romajiNeedles) {
      if (normalizedField.includes(kana)) return true;
      if (readingNorm && readingNorm.includes(kana)) return true;
      const kc = normalizeCompact(kana);
      if (canUseCompactNeedle(kana, kc)) {
        if (effectiveCompact.includes(kc)) return true;
        if (readingCompact && readingCompact.includes(kc)) return true;
      }
    }
    if (term.partialRomaji?.completedKana) {
      if (normalizedField.includes(term.partialRomaji.completedKana)) return true;
      if (readingNorm && readingNorm.includes(term.partialRomaji.completedKana)) return true;
    }
    if (allowSynonyms) {
      for (const syn of term.synonyms) {
        if (normalizedField.includes(syn)) return true;
        if (readingNorm && readingNorm.includes(syn)) return true;
        const sc = normalizeCompact(syn);
        if (canUseCompactNeedle(syn, sc)) {
          if (effectiveCompact.includes(sc)) return true;
          if (readingCompact && readingCompact.includes(sc)) return true;
        }
      }
    }
    if (mappedField) {
      if (findFuzzyNormalizedRanges(mappedField, term.normalized).length > 0) return true;
      if (term.canUseCompact && matchFuzzyTextScore(effectiveCompact, term.compact) > 0) return true;
      if (readingNorm && matchFuzzyTextScore(readingNorm, term.normalized) > 0) return true;
      if (term.canUseCompact && readingCompact && matchFuzzyTextScore(readingCompact, term.compact) > 0) return true;
      for (const kana of term.romajiHiragana) {
        if (matchFuzzyTextScore(normalizedField, kana) > 0) return true;
        if (readingNorm && matchFuzzyTextScore(readingNorm, kana) > 0) return true;
      }
    }
  }
  return false;
}

function matchesHighlightKeyList(
  normals: readonly string[],
  compacts: readonly string[],
  nList: readonly string[],
  cList: readonly string[],
): boolean {
  return (
    normals.some((v) => Boolean(v) && nList.some((n) => Boolean(n) && v.includes(n))) ||
    compacts.some((v) => Boolean(v) && cList.some((c) => Boolean(c) && v.includes(c)))
  );
}

function doesTermMatchItemForOrFilter(
  term: SearchTerm,
  ctx: {
    nameNorm: string;
    nameCompact: string;
    nameReadingNorm: string;
    nameReadingCompact: string;
    authorNorm: string;
    authorCompact: string;
    authorReadingNorm: string;
    authorReadingCompact: string;
    originalAuthorNorm: string;
    originalAuthorCompact: string;
    originalAuthorReadingNorm: string;
    originalAuthorReadingCompact: string;
    summaryNorm: string;
    summaryCompact: string;
    summaryReadingNorm: string;
    summaryReadingCompact: string;
    idNorm: string;
    idCompact: string;
    commonsNorm: string;
    tagNorms: string[];
    tagCompacts: string[];
    tagReadingNorms: string[];
    tagReadingCompacts: string[];
    typeKeys: string[];
    typeCompacts: string[];
    licenseNorms: string[];
    licenseCompacts: string[];
    fileNorms: string[];
    fileCompacts: string[];
    githubRepoKeys: string[];
    urlKeys: string[];
    sourceKeys: string[];
  },
): boolean {
  const needle = term.normalized;
  const primaryCompact = term.canUseCompact ? [term.compact] : [];

  if (term.field === 'author') {
    return matchesHighlightKeyList(
      [
        ctx.authorNorm,
        ctx.originalAuthorNorm,
        ...(!term.isPhrase ? [ctx.authorReadingNorm, ctx.originalAuthorReadingNorm] : []),
      ],
      [
        ctx.authorCompact,
        ctx.originalAuthorCompact,
        ...(!term.isPhrase ? [ctx.authorReadingCompact, ctx.originalAuthorReadingCompact] : []),
      ],
      [needle, ...term.romajiHiragana],
      [...primaryCompact, ...term.expandedCompactKeys],
    );
  }
  if (term.field === 'tag') {
    return matchesHighlightKeyList(
      [...ctx.tagNorms, ...(!term.isPhrase ? ctx.tagReadingNorms : [])],
      [...ctx.tagCompacts, ...(!term.isPhrase ? ctx.tagReadingCompacts : [])],
      [needle, ...term.romajiHiragana, ...term.synonyms],
      [...primaryCompact, ...term.expandedCompactKeys],
    );
  }
  if (term.field === 'type') {
    return matchesHighlightKeyList(
      ctx.typeKeys,
      ctx.typeCompacts,
      [needle, ...term.romajiHiragana, ...term.synonyms],
      [...primaryCompact, ...term.expandedCompactKeys],
    );
  }
  if (term.field === 'license') {
    return matchesHighlightKeyList(ctx.licenseNorms, ctx.licenseCompacts, [needle], primaryCompact);
  }
  if (term.field === 'source') {
    return ctx.sourceKeys.some((k) => k.includes(needle));
  }
  if (term.field === 'id') {
    return matchesHighlightKeyList([ctx.idNorm], [ctx.idCompact], [needle], primaryCompact);
  }
  if (term.field === 'commons') {
    if (!ctx.commonsNorm) return false;
    if (term.niconiIdFromUrl) return ctx.commonsNorm === term.niconiIdFromUrl;
    if (term.bareNiconiVariants.length > 0) {
      return term.bareNiconiVariants.some((variant) => ctx.commonsNorm.includes(variant));
    }
    return ctx.commonsNorm.includes(needle);
  }
  if (term.githubRepoKey) {
    return ctx.githubRepoKeys.includes(term.githubRepoKey) || ctx.urlKeys.some((u) => u.includes(term.githubRepoKey!));
  }
  if (term.githubOwnerKey) {
    const prefix = `${term.githubOwnerKey}/`;
    const gistPrefix = `gist:${term.githubOwnerKey}/`;
    return ctx.githubRepoKeys.some((repo) => repo.startsWith(prefix) || repo.startsWith(gistPrefix));
  }
  if (term.niconiIdFromUrl) {
    return ctx.commonsNorm === term.niconiIdFromUrl || ctx.urlKeys.some((u) => u.includes(term.niconiIdFromUrl!));
  }
  if (term.urlKey) {
    return ctx.urlKeys.some((u) => matchesUrlKeyForHighlight(u, term.urlKey!));
  }
  if (term.bareNiconiVariants.length > 0 && ctx.commonsNorm) {
    if (term.bareNiconiVariants.some((variant) => ctx.commonsNorm.includes(variant))) return true;
  }
  return matchesHighlightKeyList(
    [
      ctx.nameNorm,
      ctx.authorNorm,
      ctx.originalAuthorNorm,
      ctx.summaryNorm,
      ctx.idNorm,
      ctx.commonsNorm,
      ...ctx.tagNorms,
      ...ctx.typeKeys,
      ...ctx.licenseNorms,
      ...ctx.githubRepoKeys,
      ...ctx.urlKeys,
      ...ctx.fileNorms,
      ...(!term.isPhrase
        ? [
            ctx.nameReadingNorm,
            ctx.authorReadingNorm,
            ctx.originalAuthorReadingNorm,
            ctx.summaryReadingNorm,
            ...ctx.tagReadingNorms,
          ]
        : []),
    ],
    [
      ctx.nameCompact,
      ctx.authorCompact,
      ctx.originalAuthorCompact,
      ctx.summaryCompact,
      ctx.idCompact,
      ...ctx.tagCompacts,
      ...ctx.typeCompacts,
      ...ctx.licenseCompacts,
      ...ctx.fileCompacts,
      ...(!term.isPhrase
        ? [
            ctx.nameReadingCompact,
            ctx.authorReadingCompact,
            ctx.originalAuthorReadingCompact,
            ctx.summaryReadingCompact,
            ...ctx.tagReadingCompacts,
          ]
        : []),
    ],
    [needle, ...term.romajiHiragana, ...term.synonyms],
    [...primaryCompact, ...term.expandedCompactKeys],
  );
}

const EMPTY_RESULT: PackageSearchHighlightResult = {
  hasActiveQuery: false,
  nameRanges: [],
  authorRanges: [],
  summaryRanges: [],
  categoryRanges: [],
  categoryMatchedByAlias: false,
  visibleTagRanges: [],
  matchBadges: [],
};

export function analyzePackageSearchHighlight(
  item: HighlightablePackageCardItem,
  parsedQuery: ParsedSearchQuery | null | undefined,
  categoryLabel: string,
  options: AnalyzeHighlightOptions = {},
): PackageSearchHighlightResult {
  const visibleTagLimit = options.visibleTagLimit ?? 3;
  const maxMatchBadges = options.maxMatchBadges ?? 2;

  if (!parsedQuery || parsedQuery.clauses.length === 0) {
    return EMPTY_RESULT;
  }

  const rawName = item.name || '';
  const rawAuthor = item.author || '';
  const rawOriginalAuthor = item.originalAuthor || '';
  const rawSummary = item.summary || '';
  const rawId = item.id || '';
  const rawCommons = item.niconiCommonsId || '';
  const rawTags = item.tags ?? [];
  const rawLicenses = item.licenses ?? [];
  const rawFiles = extractFileBasenames(item);

  const nameMapped = normalizeWithMap(rawName);
  const authorMapped = normalizeWithMap(rawAuthor);
  const summaryMapped = normalizeWithMap(rawSummary);
  const categoryMapped = normalizeWithMap(categoryLabel || '');
  const tagMappedList = rawTags.map((tag) => normalizeWithMap(tag));

  const idNorm = normalize(rawId);
  const idCompact = normalizeCompact(rawId);
  const commonsNorm = normalize(rawCommons);
  const originalAuthorNorm = normalize(rawOriginalAuthor);
  const originalAuthorCompact = normalizeCompact(rawOriginalAuthor);
  const nameCompact = normalizeCompact(rawName);
  const authorCompact = normalizeCompact(rawAuthor);
  const summaryCompact = normalizeCompact(rawSummary);
  const categoryCompact = normalizeCompact(categoryLabel || '');
  const tagCompacts = rawTags.map((tag) => normalizeCompact(tag));
  const typeKeys = buildPackageTypeSearchKeys(item.packageType, categoryLabel || item.typeLabel);
  const typeCompacts = typeKeys.map((key) => normalizeCompact(key)).filter(Boolean);
  const licenseNorms = rawLicenses.map((license) => normalize(license));
  const licenseCompacts = rawLicenses.map((license) => normalizeCompact(license));
  const fileNorms =
    item.fileKeys && item.fileKeys.length > 0 ? item.fileKeys : buildPackageFileSearchKeys(item.versions);
  const fileCompacts = rawFiles.map((file) => normalizeCompact(file));
  const urlInfo =
    item.urlKeys || item.githubRepoKeys
      ? { urlKeys: item.urlKeys ?? [], githubRepoKeys: item.githubRepoKeys ?? [] }
      : buildPackageUrlSearchKeys(item.packagePageUrl, item.installationSource);
  const sourceKeys =
    item.sourceKeys && item.sourceKeys.length > 0
      ? item.sourceKeys
      : buildDownloadSourceSearchKeys(item.installationSource);

  const nameReadingData = item.nameReadingData ?? null;
  const authorReadingData = item.authorReadingData ?? null;
  const originalAuthorReadingData = item.originalAuthorReadingData ?? null;
  const summaryReadingData = item.summaryReadingData ?? null;
  const tagReadingDataList = item.tagReadingDataList ?? [];

  const itemCtx = {
    nameNorm: nameMapped.normalizedText,
    nameCompact,
    nameReadingNorm: nameReadingData?.mapped.normalizedText ?? '',
    nameReadingCompact: nameReadingData?.compactMapped.normalizedText ?? '',
    authorNorm: authorMapped.normalizedText,
    authorCompact,
    authorReadingNorm: authorReadingData?.mapped.normalizedText ?? '',
    authorReadingCompact: authorReadingData?.compactMapped.normalizedText ?? '',
    originalAuthorNorm,
    originalAuthorCompact,
    originalAuthorReadingNorm: originalAuthorReadingData?.mapped.normalizedText ?? '',
    originalAuthorReadingCompact: originalAuthorReadingData?.compactMapped.normalizedText ?? '',
    summaryNorm: summaryMapped.normalizedText,
    summaryCompact,
    summaryReadingNorm: summaryReadingData?.mapped.normalizedText ?? '',
    summaryReadingCompact: summaryReadingData?.compactMapped.normalizedText ?? '',
    idNorm,
    idCompact,
    commonsNorm,
    tagNorms: tagMappedList.map((m) => m.normalizedText),
    tagCompacts,
    tagReadingNorms: tagReadingDataList.map((d) => d?.mapped.normalizedText ?? ''),
    tagReadingCompacts: tagReadingDataList.map((d) => d?.compactMapped.normalizedText ?? ''),
    typeKeys,
    typeCompacts,
    licenseNorms,
    licenseCompacts,
    fileNorms,
    fileCompacts,
    githubRepoKeys: urlInfo.githubRepoKeys,
    urlKeys: urlInfo.urlKeys,
    sourceKeys,
  };

  // OR 句では実際にこのパッケージにヒットした肯定語のみを対象にする
  const activeTerms: SearchTerm[] = [];
  for (const clause of parsedQuery.clauses) {
    const positives = clause.filter((term) => !term.negated);
    if (positives.length === 0) continue;
    if (positives.length === 1) {
      activeTerms.push(positives[0]);
      continue;
    }
    const matchedPositives = positives.filter((term) => doesTermMatchItemForOrFilter(term, itemCtx));
    if (matchedPositives.length > 0) {
      activeTerms.push(...matchedPositives);
    } else {
      activeTerms.push(...positives);
    }
  }

  if (activeTerms.length === 0) {
    return EMPTY_RESULT;
  }

  const nameNeedles: HighlightNeedleInput[] = [];
  const authorNeedles: HighlightNeedleInput[] = [];
  const summaryNeedles: HighlightNeedleInput[] = [];
  const categoryNeedles: HighlightNeedleInput[] = [];
  const tagNeedles: HighlightNeedleInput[] = [];
  let categoryMatchedByAlias = false;

  for (const term of activeTerms) {
    if (isUrlOnlyTerm(term)) continue;
    const primaryNeedle: HighlightNeedleInput = {
      needle: term.normalized,
      allowCompact: !term.isPhrase,
      allowFuzzy: !term.isPhrase,
      allowReading: !term.isPhrase,
    };
    const partialRomajiCandidates = term.isPhrase ? [] : resolvePartialRomajiNeedles(term, 'auto');
    const romajiNeedles: HighlightNeedleInput[] = term.isPhrase
      ? []
      : [
          ...term.romajiHiragana.map((kana) => ({
            needle: kana,
            allowCompact: true,
            allowFuzzy: true,
          })),
          ...partialRomajiCandidates.map((kana) => ({
            needle: kana,
            allowCompact: true,
            allowFuzzy: false,
          })),
        ];
    const synonymNeedles: HighlightNeedleInput[] = term.isPhrase
      ? []
      : term.synonyms.map((syn) => ({ needle: syn, allowCompact: true, allowFuzzy: false }));

    if (term.field === null) {
      const allEntries = [primaryNeedle, ...romajiNeedles, ...synonymNeedles];
      nameNeedles.push(...allEntries);
      authorNeedles.push(primaryNeedle, ...romajiNeedles);
      summaryNeedles.push(...allEntries);
      categoryNeedles.push(...allEntries);
      tagNeedles.push(...allEntries);
    } else if (term.field === 'author') {
      authorNeedles.push(primaryNeedle, ...romajiNeedles);
    } else if (term.field === 'tag') {
      tagNeedles.push(primaryNeedle, ...romajiNeedles, ...synonymNeedles);
    } else if (term.field === 'type') {
      categoryNeedles.push(primaryNeedle, ...romajiNeedles, ...synonymNeedles);
      if (
        typeKeys.some(
          (k) =>
            k.includes(term.normalized) ||
            term.romajiHiragana.some((r) => k.includes(r)) ||
            term.synonyms.some((s) => k.includes(s)),
        ) ||
        (term.canUseCompact && typeCompacts.some((k) => k.includes(term.compact)))
      ) {
        categoryMatchedByAlias = true;
      }
    }
  }

  const nameRanges = findHighlightRanges(rawName, nameNeedles, { readingData: nameReadingData });
  const authorRanges = findHighlightRanges(rawAuthor, authorNeedles, { readingData: authorReadingData });
  const summaryRanges = findHighlightRanges(rawSummary, summaryNeedles, { readingData: summaryReadingData });
  const categoryRanges = findHighlightRanges(categoryLabel || '', categoryNeedles);
  const visibleTags = rawTags.slice(0, visibleTagLimit);
  const visibleTagRanges = visibleTags.map((tag, idx) =>
    findHighlightRanges(tag, tagNeedles, { readingData: tagReadingDataList[idx] ?? null }),
  );

  // 母音入力待ちの短いローマ字 (例: bok -> ぼか..ぼこ / ennk -> えん) で通常ハイライトが空の場合
  // カード上の該当テキストに前方候補または確定済みかなのハイライトを補完する
  const fallbackPartialNeedles: HighlightNeedleInput[] = [];
  for (const term of activeTerms) {
    if (term.isPhrase || isUrlOnlyTerm(term) || !term.partialRomaji) continue;
    if (term.field === null || term.field === 'tag' || term.field === 'type' || term.field === 'author') {
      for (const cand of term.partialRomaji.candidates) {
        fallbackPartialNeedles.push({ needle: cand, allowCompact: true, allowFuzzy: false });
      }
      if (term.partialRomaji.completedKana.length >= 2) {
        fallbackPartialNeedles.push({
          needle: term.partialRomaji.completedKana,
          allowCompact: true,
          allowFuzzy: false,
        });
      }
    }
  }

  const hasAnyVisibleHighlight =
    nameRanges.length > 0 ||
    authorRanges.length > 0 ||
    summaryRanges.length > 0 ||
    categoryRanges.length > 0 ||
    visibleTagRanges.some((r) => r.length > 0);

  const finalNameRanges =
    !hasAnyVisibleHighlight && fallbackPartialNeedles.length > 0
      ? findHighlightRanges(rawName, fallbackPartialNeedles, { readingData: nameReadingData })
      : nameRanges;
  const finalAuthorRanges =
    !hasAnyVisibleHighlight && fallbackPartialNeedles.length > 0
      ? findHighlightRanges(rawAuthor, fallbackPartialNeedles, { readingData: authorReadingData })
      : authorRanges;
  const finalSummaryRanges =
    !hasAnyVisibleHighlight && fallbackPartialNeedles.length > 0
      ? findHighlightRanges(rawSummary, fallbackPartialNeedles, { readingData: summaryReadingData })
      : summaryRanges;
  const finalCategoryRanges =
    !hasAnyVisibleHighlight && fallbackPartialNeedles.length > 0
      ? findHighlightRanges(categoryLabel || '', fallbackPartialNeedles)
      : categoryRanges;
  const finalVisibleTagRanges =
    !hasAnyVisibleHighlight && fallbackPartialNeedles.length > 0
      ? visibleTags.map((tag, idx) =>
          findHighlightRanges(tag, fallbackPartialNeedles, { readingData: tagReadingDataList[idx] ?? null }),
        )
      : visibleTagRanges;

  if (finalCategoryRanges.length > 0) {
    categoryMatchedByAlias = false;
  }

  // 一覧カード上にハイライトが付かないヒット理由を小さなバッジとして収集する
  const matchBadges: SearchMatchBadge[] = [];
  const seenBadges = new Set<string>();
  const pushBadge = (
    kind: SearchMatchBadgeKind,
    value: string,
    needles: string[],
    readingData?: JapaneseReadingSearchData | null,
  ) => {
    const trimmed = value.trim();
    if (!trimmed || matchBadges.length >= maxMatchBadges) return;
    const dedupeKey = `${kind}:${normalize(trimmed)}`;
    if (seenBadges.has(dedupeKey)) return;
    seenBadges.add(dedupeKey);
    const validNeedles = needles.filter(Boolean);
    matchBadges.push({
      kind,
      value: trimmed,
      valueRanges: findHighlightRanges(trimmed, validNeedles, { allowFuzzy: true, readingData }),
    });
  };

  for (const term of activeTerms) {
    if (matchBadges.length >= maxMatchBadges) break;

    const visibleMatch = (() => {
      if (isUrlOnlyTerm(term)) return false;
      if (term.field === null) {
        if (doesTermMatchText(nameMapped.normalizedText, term, nameMapped, nameCompact, true, nameReadingData)) {
          return true;
        }
        if (
          doesTermMatchText(authorMapped.normalizedText, term, authorMapped, authorCompact, false, authorReadingData)
        ) {
          return true;
        }
        if (
          doesTermMatchText(summaryMapped.normalizedText, term, summaryMapped, summaryCompact, true, summaryReadingData)
        ) {
          return true;
        }
        if (doesTermMatchText(categoryMapped.normalizedText, term, categoryMapped, categoryCompact, true)) return true;
        for (let idx = 0; idx < visibleTags.length; idx += 1) {
          if (
            doesTermMatchText(
              tagMappedList[idx].normalizedText,
              term,
              tagMappedList[idx],
              tagCompacts[idx],
              true,
              tagReadingDataList[idx] ?? null,
            )
          ) {
            return true;
          }
        }
        return false;
      }
      if (term.field === 'author') {
        return doesTermMatchText(
          authorMapped.normalizedText,
          term,
          authorMapped,
          authorCompact,
          false,
          authorReadingData,
        );
      }
      if (term.field === 'tag') {
        for (let idx = 0; idx < visibleTags.length; idx += 1) {
          if (
            doesTermMatchText(
              tagMappedList[idx].normalizedText,
              term,
              tagMappedList[idx],
              tagCompacts[idx],
              true,
              tagReadingDataList[idx] ?? null,
            )
          ) {
            return true;
          }
        }
        return false;
      }
      if (term.field === 'type') {
        return categoryRanges.length > 0 || categoryMatchedByAlias;
      }
      return false;
    })();

    if (visibleMatch) continue;

    if (
      (term.field === null || term.field === 'id') &&
      !isUrlOnlyTerm(term) &&
      rawId &&
      (idNorm.includes(term.normalized) ||
        (term.canUseCompact && idCompact.includes(term.compact)) ||
        (!term.isPhrase &&
          (matchFuzzyTextScore(idNorm, term.normalized) > 0 ||
            (term.canUseCompact && matchFuzzyTextScore(idCompact, term.compact) > 0))))
    ) {
      pushBadge('id', rawId, [term.normalized]);
      continue;
    }

    if (term.field === null || term.field === 'commons') {
      const commonsHit =
        Boolean(rawCommons) &&
        ((term.niconiIdFromUrl !== null && commonsNorm === term.niconiIdFromUrl) ||
          (term.bareNiconiVariants.length > 0 && term.bareNiconiVariants.some((v) => commonsNorm.includes(v))) ||
          (!isUrlOnlyTerm(term) && commonsNorm.includes(term.normalized)));
      if (commonsHit) {
        const needles = [
          ...(term.niconiIdFromUrl ? [term.niconiIdFromUrl] : []),
          ...term.bareNiconiVariants,
          ...(isUrlOnlyTerm(term) ? [] : [term.normalized]),
        ];
        pushBadge('commons', rawCommons, needles);
        continue;
      }
    }

    if ((term.field === null || term.field === 'tag') && !isUrlOnlyTerm(term) && rawTags.length > visibleTagLimit) {
      let matchedHiddenTag = '';
      let matchedHiddenTagReading: JapaneseReadingSearchData | null = null;
      for (let idx = visibleTagLimit; idx < rawTags.length; idx += 1) {
        const tagReading = tagReadingDataList[idx] ?? null;
        if (
          doesTermMatchText(
            tagMappedList[idx].normalizedText,
            term,
            tagMappedList[idx],
            tagCompacts[idx],
            true,
            tagReading,
          )
        ) {
          matchedHiddenTag = rawTags[idx];
          matchedHiddenTagReading = tagReading;
          break;
        }
      }
      if (matchedHiddenTag) {
        pushBadge(
          'tag',
          matchedHiddenTag,
          [
            term.normalized,
            ...term.romajiHiragana,
            ...resolvePartialRomajiNeedles(term, 'candidates'),
            ...term.synonyms,
          ],
          matchedHiddenTagReading,
        );
        continue;
      }
    }

    if (
      (term.field === null || term.field === 'author') &&
      !isUrlOnlyTerm(term) &&
      rawOriginalAuthor &&
      (doesTermMatchText(
        originalAuthorNorm,
        term,
        undefined,
        originalAuthorCompact,
        false,
        originalAuthorReadingData,
      ) ||
        (!term.isPhrase &&
          (matchFuzzyTextScore(originalAuthorNorm, term.normalized) > 0 ||
            (term.canUseCompact && matchFuzzyTextScore(originalAuthorCompact, term.compact) > 0) ||
            (Boolean(originalAuthorReadingData) &&
              (matchFuzzyTextScore(originalAuthorReadingData!.mapped.normalizedText, term.normalized) > 0 ||
                term.romajiHiragana.some(
                  (kana) => matchFuzzyTextScore(originalAuthorReadingData!.mapped.normalizedText, kana) > 0,
                ))))))
    ) {
      pushBadge(
        'originalAuthor',
        rawOriginalAuthor,
        [term.normalized, ...term.romajiHiragana],
        originalAuthorReadingData,
      );
      continue;
    }

    if ((term.field === null || term.field === 'license') && !isUrlOnlyTerm(term) && rawLicenses.length > 0) {
      const idx = licenseNorms.findIndex(
        (norm, i) =>
          norm.includes(term.normalized) ||
          (term.canUseCompact && licenseCompacts[i].includes(term.compact)) ||
          (!term.isPhrase &&
            (matchFuzzyTextScore(norm, term.normalized) > 0 ||
              (term.canUseCompact && matchFuzzyTextScore(licenseCompacts[i], term.compact) > 0))),
      );
      if (idx >= 0) {
        pushBadge('license', rawLicenses[idx], [term.normalized]);
        continue;
      }
    }

    if (term.field === null && !isUrlOnlyTerm(term) && rawFiles.length > 0) {
      const matchedFile = rawFiles.find((file, i) => {
        const fileNorm = normalize(file);
        return (
          fileNorm.includes(term.normalized) ||
          (term.canUseCompact && fileCompacts[i].includes(term.compact)) ||
          term.synonyms.some((syn) => fileNorm.includes(syn)) ||
          (!term.isPhrase &&
            (matchFuzzyTextScore(fileNorm, term.normalized) > 0 ||
              (term.canUseCompact && matchFuzzyTextScore(fileCompacts[i], term.compact) > 0)))
        );
      });
      if (matchedFile) {
        pushBadge('file', matchedFile, [term.normalized, ...term.synonyms]);
        continue;
      }
    }

    if (term.field === null) {
      const urlMatched =
        (term.githubRepoKey !== null &&
          (urlInfo.githubRepoKeys.includes(term.githubRepoKey) ||
            urlInfo.urlKeys.some((u) => u.includes(term.githubRepoKey!)))) ||
        (term.githubOwnerKey !== null &&
          urlInfo.githubRepoKeys.some(
            (repo) => repo.startsWith(`${term.githubOwnerKey!}/`) || repo.startsWith(`gist:${term.githubOwnerKey!}/`),
          )) ||
        (term.urlKey !== null && urlInfo.urlKeys.some((u) => matchesUrlKeyForHighlight(u, term.urlKey!))) ||
        (!isUrlOnlyTerm(term) &&
          (urlInfo.githubRepoKeys.some((repo) => repo.includes(term.normalized)) ||
            urlInfo.urlKeys.some((u) => u.includes(term.normalized))));
      if (urlMatched) {
        const displayUrl =
          formatCompactUrlDisplay(item.packagePageUrl || '') || urlInfo.githubRepoKeys[0] || urlInfo.urlKeys[0] || '';
        const needles = [
          ...(term.githubRepoKey ? [term.githubRepoKey] : []),
          ...(term.githubOwnerKey ? [term.githubOwnerKey] : []),
          ...(term.urlKey ? [term.urlKey] : []),
          ...(isUrlOnlyTerm(term) ? [] : [term.normalized]),
        ];
        pushBadge('url', displayUrl, needles);
        continue;
      }
    }

    if (term.field === 'source' && sourceKeys.some((k) => k.includes(term.normalized))) {
      const category = getDownloadSourceCategory(item.installationSource);
      if (category) {
        const label = options.resolveSourceLabel ? options.resolveSourceLabel(category) : category;
        pushBadge('source', label, []);
      }
    }
  }

  return {
    hasActiveQuery: true,
    nameRanges: finalNameRanges,
    authorRanges: finalAuthorRanges,
    summaryRanges: finalSummaryRanges,
    categoryRanges: finalCategoryRanges,
    categoryMatchedByAlias,
    visibleTagRanges: finalVisibleTagRanges,
    matchBadges,
  };
}
