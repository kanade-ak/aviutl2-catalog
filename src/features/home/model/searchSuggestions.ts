import type { PackageItem } from '@/utils/catalogStore';
import { getDownloadSourceCategory, type DownloadSourceCategory } from '@/utils/installer/policy';
import {
  packageTypeKeyFromRaw,
  SEARCH_SUGGESTIBLE_OPERATORS,
  type PackageTypeFilterKey,
  type SearchSuggestibleOperator,
} from '@/utils/query';
import { expandSearchTermVariants, extractPartialRomajiPrefix } from '@/utils/searchExpansion';
import { matchFuzzyTextScore } from '@/utils/searchFuzzy';
import { normalize, normalizeCompact } from '@/utils/text';

export interface SearchSuggestionOption {
  value: string;
  label: string;
  secondaryLabel?: string;
  searchText: string;
  count: number;
}

export type SearchOperatorSuggestionsMap = Record<SearchSuggestibleOperator, SearchSuggestionOption[]>;

export interface SearchOperatorSuggestionLabels {
  typeLabels: Record<Exclude<PackageTypeFilterKey, 'all'>, string>;
  sourceLabels: Record<DownloadSourceCategory, string>;
}

const SOURCE_CATEGORY_VALUE_MAP: Record<DownloadSourceCategory, { value: string; aliases: string[] }> = {
  github: { value: 'github', aliases: ['github'] },
  aviutlRoom: { value: 'aviutl-room', aliases: ['aviutl-room', 'aviutlroom', 'room', 'お部屋'] },
  directUrl: { value: 'direct', aliases: ['direct', 'direct-url', 'directurl', '直接'] },
  googleDrive: { value: 'google-drive', aliases: ['google-drive', 'googledrive', 'gdrive', 'drive', 'ドライブ'] },
  booth: { value: 'booth', aliases: ['booth'] },
};

function sortByCountDescThenLabel(a: SearchSuggestionOption, b: SearchSuggestionOption): number {
  return b.count - a.count || a.label.localeCompare(b.label);
}

export function buildSearchOperatorSuggestions(
  items: readonly PackageItem[],
  labels: SearchOperatorSuggestionLabels,
): SearchOperatorSuggestionsMap {
  const authorMap = new Map<string, { value: string; reading: string; count: number }>();
  const tagMap = new Map<string, { value: string; reading: string; count: number }>();
  const typeMap = new Map<string, SearchSuggestionOption>();
  const licenseMap = new Map<string, { value: string; count: number }>();
  const sourceMap = new Map<DownloadSourceCategory, number>();
  const idOptions: SearchSuggestionOption[] = [];

  for (const item of items) {
    // author + originalAuthor (同一パッケージ内の重複カウントを防ぐ)
    const itemAuthors = new Set<string>();
    const authorEntries: Array<[string | undefined, string | undefined]> = [
      [item.author, item.authorReadingKey],
      [item.originalAuthor, item.originalAuthorReadingKey],
    ];
    for (const [rawAuthor, reading] of authorEntries) {
      const trimmed = String(rawAuthor ?? '').trim();
      if (!trimmed) continue;
      const key = normalize(trimmed);
      if (!key || itemAuthors.has(key)) continue;
      itemAuthors.add(key);
      const prev = authorMap.get(key);
      if (prev) {
        prev.count += 1;
        if (!prev.reading && reading) prev.reading = reading;
      } else {
        authorMap.set(key, { value: trimmed, reading: reading || '', count: 1 });
      }
    }

    const itemTags = new Set<string>();
    const rawTags = item.tags ?? [];
    for (let tagIdx = 0; tagIdx < rawTags.length; tagIdx += 1) {
      const trimmed = String(rawTags[tagIdx] ?? '').trim();
      if (!trimmed) continue;
      const key = normalize(trimmed);
      if (!key || itemTags.has(key)) continue;
      itemTags.add(key);
      const reading = item.tagReadingKeys?.[tagIdx] || '';
      const prev = tagMap.get(key);
      if (prev) {
        prev.count += 1;
        if (!prev.reading && reading) prev.reading = reading;
      } else {
        tagMap.set(key, { value: trimmed, reading, count: 1 });
      }
    }

    const canonicalTypeKey = packageTypeKeyFromRaw(item.packageType);
    const customLabel = canonicalTypeKey === 'other' ? String(item.typeLabel ?? '').trim() : '';
    const typeValue = customLabel || canonicalTypeKey;
    const typeDisplay = customLabel || labels.typeLabels[canonicalTypeKey];
    const typeMapKey = normalize(typeValue);
    if (typeMapKey) {
      const prev = typeMap.get(typeMapKey);
      if (prev) {
        prev.count += 1;
      } else {
        typeMap.set(typeMapKey, {
          value: typeValue,
          label: typeValue,
          secondaryLabel: typeDisplay !== typeValue ? typeDisplay : undefined,
          searchText: normalize(`${typeValue} ${typeDisplay} ${item.packageType}`),
          count: 1,
        });
      }
    }

    const itemLicenses = new Set<string>();
    for (const rawLicense of item.licenses ?? []) {
      const trimmed = String(rawLicense ?? '').trim();
      if (!trimmed) continue;
      const key = normalize(trimmed);
      if (!key || itemLicenses.has(key)) continue;
      itemLicenses.add(key);
      const prev = licenseMap.get(key);
      if (prev) prev.count += 1;
      else licenseMap.set(key, { value: trimmed, count: 1 });
    }

    const sourceCat = getDownloadSourceCategory(item.installationSource);
    if (sourceCat) {
      sourceMap.set(sourceCat, (sourceMap.get(sourceCat) ?? 0) + 1);
    }

    const trimmedId = String(item.id ?? '').trim();
    if (trimmedId) {
      idOptions.push({
        value: trimmedId,
        label: trimmedId,
        secondaryLabel: item.name && item.name !== trimmedId ? item.name : undefined,
        searchText: normalize(`${trimmedId} ${item.name || ''} ${item.nameReadingKey || ''}`),
        count: item.popularity ?? 0,
      });
    }
  }

  const authorOptions: SearchSuggestionOption[] = Array.from(authorMap.values())
    .map(({ value, reading, count }) => ({
      value,
      label: value,
      searchText: normalize(reading ? `${value} ${reading}` : value),
      count,
    }))
    .toSorted(sortByCountDescThenLabel);

  const tagOptions: SearchSuggestionOption[] = Array.from(tagMap.values())
    .map(({ value, reading, count }) => ({
      value,
      label: value,
      searchText: normalize(reading ? `${value} ${reading}` : value),
      count,
    }))
    .toSorted(sortByCountDescThenLabel);

  const typeOptions: SearchSuggestionOption[] = Array.from(typeMap.values()).toSorted(sortByCountDescThenLabel);

  const licenseOptions: SearchSuggestionOption[] = Array.from(licenseMap.values())
    .map(({ value, count }) => ({
      value,
      label: value,
      searchText: normalize(value),
      count,
    }))
    .toSorted(sortByCountDescThenLabel);

  const sourceOptions: SearchSuggestionOption[] = Array.from(sourceMap.entries())
    .map(([category, count]) => {
      const meta = SOURCE_CATEGORY_VALUE_MAP[category];
      const localized = labels.sourceLabels[category];
      return {
        value: meta.value,
        label: meta.value,
        secondaryLabel: localized !== meta.value ? localized : undefined,
        searchText: normalize(`${meta.aliases.join(' ')} ${localized}`),
        count,
      };
    })
    .toSorted(sortByCountDescThenLabel);

  const sortedIdOptions = idOptions.toSorted(sortByCountDescThenLabel);

  return {
    author: authorOptions,
    tag: tagOptions,
    type: typeOptions,
    license: licenseOptions,
    source: sourceOptions,
    id: sortedIdOptions,
  };
}

export function filterSearchValueSuggestions(
  options: readonly SearchSuggestionOption[],
  rawValueQuery: string,
): SearchSuggestionOption[] {
  const normalizedQuery = normalize(rawValueQuery);
  if (!normalizedQuery) return [...options];

  const compactQuery = normalizeCompact(rawValueQuery);
  const useCompact = compactQuery.length >= 2 && !(compactQuery !== normalizedQuery && /^\d+$/.test(compactQuery));
  const expanded = expandSearchTermVariants(normalizedQuery);
  const partialRomaji = expanded.romajiHiragana.length === 0 ? extractPartialRomajiPrefix(normalizedQuery) : null;
  const expandedTerms = [
    ...expanded.romajiHiragana,
    ...expanded.synonyms,
    ...(partialRomaji && partialRomaji.completedKana.length >= 2 ? partialRomaji.candidates : []),
  ];

  const exact: SearchSuggestionOption[] = [];
  const prefix: SearchSuggestionOption[] = [];
  const partial: SearchSuggestionOption[] = [];
  const expandedMatches: SearchSuggestionOption[] = [];

  for (const option of options) {
    const normalizedVal = normalize(option.value);
    if (normalizedVal === normalizedQuery) {
      exact.push(option);
    } else if (normalizedVal.startsWith(normalizedQuery) || option.searchText.startsWith(normalizedQuery)) {
      prefix.push(option);
    } else if (option.searchText.includes(normalizedQuery)) {
      partial.push(option);
    } else if (useCompact && normalizeCompact(option.searchText).includes(compactQuery)) {
      expandedMatches.push(option);
    } else if (expandedTerms.some((term) => option.searchText.includes(term))) {
      expandedMatches.push(option);
    }
  }

  const combined = [...exact, ...prefix, ...partial, ...expandedMatches];
  if (combined.length > 0) {
    return combined;
  }

  if (partialRomaji) {
    const fallbackCandidates = partialRomaji.candidates;
    const candidateHits = options.filter((option) =>
      fallbackCandidates.some((term) => option.searchText.includes(term)),
    );
    if (candidateHits.length > 0) return candidateHits;
  }

  // タイポ救済のあいまい候補 (例: author:nanasi -> Nanashi / tag:イージグ -> イージング)
  const fuzzyPatterns = Array.from(new Set([normalizedQuery, ...expanded.romajiHiragana])).filter(Boolean);
  const fuzzyScored: Array<{ option: SearchSuggestionOption; score: number }> = [];
  for (const option of options) {
    const compactText = normalizeCompact(option.searchText);
    let best = 0;
    for (const pattern of fuzzyPatterns) {
      const s1 = matchFuzzyTextScore(option.searchText, pattern);
      if (s1 > best) best = s1;
      if (useCompact) {
        const s2 = matchFuzzyTextScore(compactText, normalizeCompact(pattern));
        if (s2 > best) best = s2;
      }
    }
    if (best > 0) {
      fuzzyScored.push({ option, score: best });
    }
  }
  if (fuzzyScored.length > 0) {
    return fuzzyScored
      .toSorted((a, b) => b.score - a.score || b.option.count - a.option.count)
      .map((entry) => entry.option);
  }

  if (partialRomaji) {
    return options.filter((option) => option.searchText.includes(partialRomaji.completedKana));
  }
  return [];
}

export function filterSearchOperatorNames(
  rawPrefix: string,
  operatorLabels: Record<SearchSuggestibleOperator, string>,
): SearchSuggestibleOperator[] {
  const normalizedPrefix = normalize(rawPrefix);
  if (!normalizedPrefix) return [...SEARCH_SUGGESTIBLE_OPERATORS];
  return SEARCH_SUGGESTIBLE_OPERATORS.filter((operator) => {
    const label = normalize(operatorLabels[operator] || '');
    return operator.startsWith(normalizedPrefix) || (Boolean(label) && label.startsWith(normalizedPrefix));
  });
}
