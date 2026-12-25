import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { loadMarkdown, loadRegisterCatalogSource } from '@/utils/catalogClient';
import { useCatalog, type PackageItem } from '@/utils/catalogStore';
import { useExtensionSettings } from '@/utils/extensionSettings';
import { normalize } from '@/utils/text';
import { computeLatestVersion, createEmptyPackageForm } from '../../model/form';
import {
  arrayToCommaList,
  cleanupImagePreviews,
  commaListToArray,
  getErrorMessage,
  isHttpsUrl,
  isMarkdownPath,
  normalizeArrayText,
  samePackageId,
} from '../../model/helpers';
import { computeLegacyEntryRelevantHash, legacyEntryToForm } from '../../model/legacyCatalog';
import { computeRegisterRelevantHash } from '../../model/registerTestRequirement';
import type { RegisterCatalogItem, RegisterPackageForm } from '../../model/types';
import type { RegisterMarkdownTab } from '../types';

interface UseRegisterCatalogStateArgs {
  setPackageForm: React.Dispatch<React.SetStateAction<RegisterPackageForm>>;
  setDescriptionTab: React.Dispatch<React.SetStateAction<RegisterMarkdownTab>>;
  setExpandedVersionKeys: React.Dispatch<React.SetStateAction<Set<string>>>;
  setError: React.Dispatch<React.SetStateAction<string>>;
  onUserEdit?: () => void;
  suppressInitialAutoSelect?: boolean;
}

export function isRegisterItemMatchingTargetAuthors(
  item: Pick<RegisterCatalogItem, 'author' | 'originalAuthor'>,
  targetAuthorKeySet: ReadonlySet<string>,
): boolean {
  if (targetAuthorKeySet.size === 0) return false;
  const authorKey = normalize(item.author || '');
  if (authorKey && targetAuthorKeySet.has(authorKey)) return true;
  const originalAuthorKey = normalize(item.originalAuthor || '');
  return Boolean(originalAuthorKey) && targetAuthorKeySet.has(originalAuthorKey);
}

export function partitionRegisterCatalogPackages(
  items: readonly RegisterCatalogItem[],
  targetAuthorKeySet: ReadonlySet<string>,
  showOtherPackages: boolean,
): {
  targetPackages: RegisterCatalogItem[];
  otherPackages: RegisterCatalogItem[];
  filteredPackages: RegisterCatalogItem[];
} {
  if (targetAuthorKeySet.size === 0) {
    const all = [...items];
    return { targetPackages: [], otherPackages: all, filteredPackages: all };
  }
  const targetPackages: RegisterCatalogItem[] = [];
  const otherPackages: RegisterCatalogItem[] = [];
  for (const item of items) {
    if (isRegisterItemMatchingTargetAuthors(item, targetAuthorKeySet)) {
      targetPackages.push(item);
    } else if (showOtherPackages) {
      otherPackages.push(item);
    }
  }
  return {
    targetPackages,
    otherPackages,
    filteredPackages: showOtherPackages ? [...targetPackages, ...otherPackages] : targetPackages,
  };
}

function catalogStoreItemToRegisterCatalogItem(
  item: PackageItem,
  legacyHashMap: ReadonlyMap<string, string>,
): RegisterCatalogItem {
  return {
    id: item.id,
    legacyId: item.legacyId,
    packageType: item.packageType,
    packageRole: item.packageRole,
    name: item.name,
    author: item.author,
    originalAuthor: item.originalAuthor,
    summary: item.summary,
    typeLabel: item.typeLabel,
    tags: item.tags,
    latestVersion: item.latestVersion,
    latestReleaseDate: item.latestReleaseDate,
    popularity: item.popularity,
    trend: item.trend,
    registerRelevantHash: legacyHashMap.get(item.id.toLowerCase()),
    deprecation: item.deprecation,
  };
}

function mergeRegisterCatalogItems(
  storeItems: RegisterCatalogItem[],
  currentItems: RegisterCatalogItem[],
  selectedPackageId: string,
): RegisterCatalogItem[] {
  const existingHashMap = new Map<string, string>();
  for (const existing of currentItems) {
    if (existing.registerRelevantHash) existingHashMap.set(existing.id.toLowerCase(), existing.registerRelevantHash);
  }
  const currentSelected = selectedPackageId
    ? currentItems.find((item) => samePackageId(item.id, selectedPackageId))
    : undefined;
  const merged = storeItems.map((item) => {
    if (currentSelected && samePackageId(item.id, selectedPackageId)) {
      return {
        ...currentSelected,
        popularity: item.popularity,
        trend: item.trend,
        registerRelevantHash: item.registerRelevantHash ?? currentSelected.registerRelevantHash,
      };
    }
    const preservedHash = item.registerRelevantHash ?? existingHashMap.get(item.id.toLowerCase());
    return preservedHash ? { ...item, registerRelevantHash: preservedHash } : item;
  });
  if (currentSelected && !merged.some((item) => samePackageId(item.id, currentSelected.id)))
    merged.push(currentSelected);
  return merged;
}

export default function useRegisterCatalogState({
  setPackageForm,
  setDescriptionTab,
  setExpandedVersionKeys,
  setError,
  onUserEdit,
  suppressInitialAutoSelect = false,
}: UseRegisterCatalogStateArgs) {
  const { t, i18n } = useTranslation('register');
  const catalogStore = useCatalog();
  const { registerTargetAuthors, registerTargetAuthorKeySet, registerShowOtherPackages } = useExtensionSettings();
  const targetAuthorKeySetRef = useRef(registerTargetAuthorKeySet);
  targetAuthorKeySetRef.current = registerTargetAuthorKeySet;
  const showOtherPackagesRef = useRef(registerShowOtherPackages);
  showOtherPackagesRef.current = registerShowOtherPackages;
  const [legacyRawEntries, setLegacyRawEntries] = useState<Record<string, unknown>[]>([]);
  const [legacyBaseUrl, setLegacyBaseUrl] = useState('');
  const [catalogSourceId, setCatalogSourceId] = useState('');
  const [sourceContextReady, setSourceContextReady] = useState(false);
  const [catalogItems, setCatalogItems] = useState<RegisterCatalogItem[]>([]);
  const [catalogLoadState, setCatalogLoadState] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const [catalogBaseUrl, setCatalogBaseUrl] = useState('');
  const [packageSearch, setPackageSearch] = useState('');
  const deferredPackageSearch = useDeferredValue(packageSearch);
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [loadedPackageId, setLoadedPackageId] = useState('');
  const [isSourceLoading, setIsSourceLoading] = useState(false);
  const [sourceAppliedSeq, setSourceAppliedSeq] = useState(0);
  const sourceLoadSeqRef = useRef(0);
  const selectedPackageIdRef = useRef('');
  const sourceLoadedKeyRef = useRef('');
  const newPackageModeRef = useRef(false);
  const suppressInitialAutoSelectRef = useRef(suppressInitialAutoSelect);
  suppressInitialAutoSelectRef.current = suppressInitialAutoSelect;
  const legacyRawEntriesRef = useRef<Record<string, unknown>[]>([]);
  const legacyBaseUrlRef = useRef('');
  legacyRawEntriesRef.current = legacyRawEntries;
  legacyBaseUrlRef.current = legacyBaseUrl;
  const [initialTags, setInitialTags] = useState<string[]>([]);
  const [currentTags, setCurrentTags] = useState<string[]>([]);
  const { allTags } = catalogStore;

  useEffect(() => {
    selectedPackageIdRef.current = selectedPackageId;
  }, [selectedPackageId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const ctx = await loadRegisterCatalogSource();
        if (cancelled) return;
        legacyRawEntriesRef.current = ctx.rawEntries;
        legacyBaseUrlRef.current = ctx.baseUrl;
        setLegacyRawEntries(ctx.rawEntries);
        setLegacyBaseUrl(ctx.baseUrl);
        setCatalogSourceId(ctx.sourceId);
      } catch {
        // 失敗は catalogStore.error が表示する
      } finally {
        if (!cancelled) setSourceContextReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [catalogStore.items]);

  const buildLegacyHashMap = useCallback(() => {
    const map = new Map<string, string>();
    for (const raw of legacyRawEntriesRef.current) {
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      if (id) map.set(id.toLowerCase(), computeLegacyEntryRelevantHash(raw));
    }
    return map;
  }, []);

  const tagCandidates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tag of allTags) {
      const cleaned = String(tag || '').trim();
      if (cleaned && !counts.has(cleaned)) counts.set(cleaned, 0);
    }
    for (const item of catalogStore.items) {
      for (const rawTag of item.tags ?? []) {
        const cleaned = String(rawTag || '').trim();
        if (cleaned) counts.set(cleaned, (counts.get(cleaned) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], i18n.language))
      .map(([tag]) => tag);
  }, [allTags, catalogStore.items, i18n.language]);

  const handleTagsChange = useCallback(
    (list: string[]) => {
      onUserEdit?.();
      const normalized = normalizeArrayText(list);
      setCurrentTags(normalized);
      setPackageForm((prev) => ({ ...prev, tagsText: arrayToCommaList(normalized) }));
    },
    [onUserEdit, setPackageForm],
  );

  const applyTagList = useCallback((list: string[]) => {
    setInitialTags(list);
    setCurrentTags(list);
  }, []);

  const applyForm = useCallback(
    (form: RegisterPackageForm, packageBasePath = '') => {
      const initialTagList = commaListToArray(form.tagsText);
      setInitialTags(initialTagList);
      setCurrentTags(initialTagList);
      setCatalogBaseUrl(packageBasePath);
      setLoadedPackageId(String(form.id || '').trim());
      setIsSourceLoading(false);
      setSourceAppliedSeq((prev) => prev + 1);
      setPackageForm((prev) => {
        cleanupImagePreviews(prev.images);
        return form;
      });
    },
    [setPackageForm],
  );

  const loadSourceForm = useCallback(
    async (item: RegisterCatalogItem, sequence: number) => {
      const rawEntry = legacyRawEntriesRef.current.find(
        (entry) => typeof entry.id === 'string' && samePackageId(entry.id, item.id),
      );
      if (!rawEntry) throw new Error(`カタログデータ内にパッケージ "${item.id}" が見つかりませんでした。`);
      const baseUrl = legacyBaseUrlRef.current;
      const rawDesc = typeof rawEntry.description === 'string' ? rawEntry.description.trim() : '';
      let descriptionMarkdown = '';
      if (isMarkdownPath(rawDesc) && !isHttpsUrl(rawDesc)) {
        try {
          descriptionMarkdown = await loadMarkdown(rawDesc, baseUrl);
        } catch {
          descriptionMarkdown = '';
        }
      }
      if (sourceLoadSeqRef.current !== sequence) return;
      const form = legacyEntryToForm({ entry: rawEntry, baseUrl, descriptionMarkdown });
      const nextEntry: RegisterCatalogItem = {
        ...item,
        name: form.name,
        author: form.author,
        originalAuthor: form.originalAuthor || undefined,
        summary: form.summary,
        typeLabel: form.type,
        tags: commaListToArray(form.tagsText),
        latestVersion: computeLatestVersion(form),
        latestReleaseDate: form.versions.at(-1)?.releaseDate ?? '',
        registerRelevantHash: computeRegisterRelevantHash(form),
      };
      setCatalogItems((prev) => prev.map((entry) => (samePackageId(entry.id, nextEntry.id) ? nextEntry : entry)));
      sourceLoadedKeyRef.current = `${item.id}:v1`;
      setError('');
      applyForm(form, baseUrl);
    },
    [applyForm, setError],
  );

  const handleSelectPackage = useCallback(
    (item: RegisterCatalogItem | null) => {
      if (!item) {
        sourceLoadSeqRef.current += 1;
        selectedPackageIdRef.current = '';
        sourceLoadedKeyRef.current = '';
        newPackageModeRef.current = true;
        setSelectedPackageId('');
        setLoadedPackageId('');
        setIsSourceLoading(false);
        setInitialTags([]);
        setCurrentTags([]);
        setCatalogBaseUrl('');
        setPackageForm((prev) => {
          cleanupImagePreviews(prev.images);
          return createEmptyPackageForm();
        });
        setDescriptionTab('edit');
        setExpandedVersionKeys(new Set());
        return;
      }
      const packageId = item.id || '';
      newPackageModeRef.current = false;
      selectedPackageIdRef.current = packageId;
      sourceLoadedKeyRef.current = '';
      setSelectedPackageId(packageId);
      setLoadedPackageId('');
      setIsSourceLoading(true);
      setDescriptionTab('edit');
      setExpandedVersionKeys(new Set());
      const sequence = sourceLoadSeqRef.current + 1;
      sourceLoadSeqRef.current = sequence;
      void loadSourceForm(item, sequence).catch((error: unknown) => {
        if (sourceLoadSeqRef.current === sequence) setIsSourceLoading(false);
        setError(t('errors.catalogFetch', { detail: getErrorMessage(error) }));
      });
    },
    [loadSourceForm, setDescriptionTab, setError, setExpandedVersionKeys, setPackageForm, t],
  );

  useEffect(() => {
    if (catalogStore.loading || !sourceContextReady) {
      setCatalogLoadState('loading');
      return;
    }
    if (catalogStore.error) {
      setCatalogLoadState('error');
      setError(catalogStore.error);
      return;
    }

    const legacyHashMap = buildLegacyHashMap();
    const nextItems = catalogStore.items.map((item) => catalogStoreItemToRegisterCatalogItem(item, legacyHashMap));
    const currentSelectedId = selectedPackageIdRef.current;
    setCatalogItems((prev) => mergeRegisterCatalogItems(nextItems, prev, currentSelectedId));
    setCatalogLoadState('loaded');
    if (!nextItems.length) {
      selectedPackageIdRef.current = '';
      sourceLoadedKeyRef.current = '';
      setSelectedPackageId('');
      setCatalogBaseUrl('');
      setPackageForm((prev) => {
        cleanupImagePreviews(prev.images);
        return createEmptyPackageForm();
      });
      return;
    }

    const currentItem = currentSelectedId
      ? nextItems.find((item) => samePackageId(item.id, currentSelectedId))
      : undefined;
    if (currentItem) {
      const loadedKey = `${currentSelectedId}:v1`;
      if (sourceLoadedKeyRef.current !== loadedKey) {
        setIsSourceLoading(true);
        const sequence = sourceLoadSeqRef.current + 1;
        sourceLoadSeqRef.current = sequence;
        void loadSourceForm(currentItem, sequence).catch((error: unknown) => {
          if (sourceLoadSeqRef.current === sequence) setIsSourceLoading(false);
          setError(t('errors.catalogFetch', { detail: getErrorMessage(error) }));
        });
      }
      return;
    }

    if (newPackageModeRef.current || suppressInitialAutoSelectRef.current) return;
    const prioritized = partitionRegisterCatalogPackages(
      nextItems,
      targetAuthorKeySetRef.current,
      showOtherPackagesRef.current,
    ).filteredPackages;
    const first = prioritized[0];
    if (first) {
      selectedPackageIdRef.current = first.id;
      sourceLoadedKeyRef.current = '';
      setSelectedPackageId(first.id);
      setLoadedPackageId('');
      setIsSourceLoading(true);
      const sequence = sourceLoadSeqRef.current + 1;
      sourceLoadSeqRef.current = sequence;
      void loadSourceForm(first, sequence).catch((error: unknown) => {
        if (sourceLoadSeqRef.current === sequence) setIsSourceLoading(false);
        setError(t('errors.catalogFetch', { detail: getErrorMessage(error) }));
      });
      return;
    }
    selectedPackageIdRef.current = '';
    sourceLoadedKeyRef.current = '';
    setSelectedPackageId('');
  }, [
    buildLegacyHashMap,
    catalogStore.error,
    catalogStore.items,
    catalogStore.loading,
    loadSourceForm,
    setError,
    setPackageForm,
    sourceContextReady,
    t,
  ]);

  const searchFilteredPackages = useMemo(() => {
    const query = normalize(deferredPackageSearch.trim());
    if (!query) return catalogItems;
    const terms = query.split(/\s+/).filter(Boolean);
    return catalogItems.filter((item) => {
      const haystack = [item?.name, item?.author, item?.originalAuthor, item?.id, item?.legacyId, item?.summary].map(
        (value) => normalize(value || ''),
      );
      return terms.every((term) => haystack.some((field) => field.includes(term)));
    });
  }, [catalogItems, deferredPackageSearch]);

  const { targetPackages, otherPackages, filteredPackages } = useMemo(
    () =>
      partitionRegisterCatalogPackages(searchFilteredPackages, registerTargetAuthorKeySet, registerShowOtherPackages),
    [registerShowOtherPackages, registerTargetAuthorKeySet, searchFilteredPackages],
  );

  const handleStartNewPackage = useCallback(() => {
    sourceLoadSeqRef.current += 1;
    newPackageModeRef.current = true;
    selectedPackageIdRef.current = '';
    sourceLoadedKeyRef.current = '';
    setSelectedPackageId('');
    setLoadedPackageId('');
    setIsSourceLoading(false);
    setCatalogBaseUrl(legacyBaseUrlRef.current);
    setPackageForm((prev) => {
      cleanupImagePreviews(prev.images);
      return createEmptyPackageForm();
    });
    setInitialTags([]);
    setCurrentTags([]);
    setDescriptionTab('edit');
    setExpandedVersionKeys(new Set());
  }, [setDescriptionTab, setExpandedVersionKeys, setPackageForm]);

  const prepareDraftRestore = useCallback((packageId: string) => {
    const normalizedId = String(packageId || '').trim();
    sourceLoadSeqRef.current += 1;
    newPackageModeRef.current = true;
    selectedPackageIdRef.current = normalizedId;
    setLoadedPackageId(normalizedId);
    setIsSourceLoading(false);
    sourceLoadedKeyRef.current = normalizedId ? `${normalizedId}:v1` : '';
    setCatalogBaseUrl(legacyBaseUrlRef.current);
  }, []);

  const isPackageInCatalogStore = useCallback(
    (packageId: string) => {
      const normalizedId = String(packageId || '').trim();
      return Boolean(normalizedId && catalogStore.items.some((entry) => samePackageId(entry.id, normalizedId)));
    },
    [catalogStore.items],
  );

  return {
    catalogSourceId,
    legacyRawEntries,
    setLegacyRawEntries,
    legacyBaseUrl,
    catalogItems,
    setCatalogItems,
    catalogLoadState,
    catalogBaseUrl,
    packageSearch,
    selectedPackageId,
    setSelectedPackageId,
    loadedPackageId,
    isSourceLoading,
    sourceAppliedSeq,
    initialTags,
    currentTags,
    tagCandidates,
    filteredPackages,
    targetAuthors: registerTargetAuthors,
    showOtherPackages: registerShowOtherPackages,
    targetPackages,
    otherPackages,
    applyTagList,
    handleTagsChange,
    handleSelectPackage,
    handleStartNewPackage,
    handlePackageSearchChange: setPackageSearch,
    prepareDraftRestore,
    isPackageInCatalogStore,
  };
}
