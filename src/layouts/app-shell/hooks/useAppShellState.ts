import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { updateAviutl2Profile, useAviutl2ProfilesStore } from '@/utils/aviutl2Profiles';
import { useCatalog, useCatalogDispatch } from '@/utils/catalogStore';
import { refreshInstalledVersionsForActiveProfile } from '@/utils/installedSync';
import { usePortableDataDirCheck } from '@/utils/usePortableDataDirCheck';
import { useFavoritePackageIds } from '@/utils/favorites';
import {
  appendInstallLogEntry,
  notifyInstallLogWarning,
  subscribeInstallLogWarnings,
} from '@/utils/installer/install-log';
import { formatUnknownError } from '@/utils/errors';
import {
  matchesCustomShortcutKey,
  runCustomShortcutAction,
  useCustomShortcuts,
  type CustomShortcut,
} from '@/utils/customShortcuts';
import { isItemBlocked, useExtensionSettings } from '@/utils/extensionSettings';
import { isItemHiddenByDownloadPolicy } from '@/utils/installer/policy';
import { useSidebarVisibility } from '@/utils/sidebarVisibility';
import { ipc } from '@/utils/invokeIpc';
import usePausedPackageUpdates from '@/utils/usePausedPackageUpdates';
import { buildSearchOperatorSuggestions } from '@/features/home/model/searchSuggestions';
import {
  filterByTagsAndType,
  getSorter,
  ORDERED_PACKAGE_TYPE_KEYS,
  packageTypeKeyFromQueryValue,
  searchCatalogItems,
} from '@/utils/query';
import {
  deprecationStatusFromQueryValue,
  installStatusFromQueryValue,
  sortOrderFromQuery,
  sortParamsFromOrder,
} from '../constants';
import {
  createSidebarRouteActionHandlers,
  resolveAppShellActivePage,
  resolveSidebarShortcutBinding,
  SIDEBAR_SHORTCUTS,
  type SidebarActionHandlers,
} from '../sidebarConfig';
import { matchesShortcutKeyBinding } from '@/utils/shortcutKeys';
import { useSidebarShortcutOverrides } from '@/utils/sidebarShortcutOverrides';
import type {
  ActivePage,
  HomeContextValue,
  HomeRestoreState,
  HomeSortOrder,
  ParsedHomeQuery,
  SortKey,
  UrlOverrideValue,
} from '../types';
import useDebouncedValue from './useDebouncedValue';

function toSortKey(rawSortKey: string | null): SortKey {
  if (
    rawSortKey === 'newest' ||
    rawSortKey === 'trend' ||
    rawSortKey === 'added' ||
    rawSortKey === 'popularity' ||
    rawSortKey === 'name' ||
    rawSortKey === 'author'
  ) {
    return rawSortKey;
  }
  return 'popularity';
}

const STORED_HOME_SORT_ORDERS: ReadonlySet<HomeSortOrder> = new Set([
  'trend_desc',
  'added_desc',
  'updated_desc',
  'name_asc',
  'name_desc',
  'author_asc',
]);

function readStoredHomeSortOrder(search: string): HomeSortOrder | null {
  if (new URLSearchParams(search).has('sort')) return null;

  const value = window.localStorage.getItem('home-sort-order');
  if (value && STORED_HOME_SORT_ORDERS.has(value as HomeSortOrder)) {
    return value as HomeSortOrder;
  }
  return null;
}

function readHomeRestoreState(value: unknown): HomeRestoreState | null {
  if (!value || typeof value !== 'object') return null;
  const restoreSearchFromQuery = (value as { restoreSearchFromQuery?: unknown }).restoreSearchFromQuery === true;
  const restoreScroll = (value as { restoreScroll?: unknown }).restoreScroll === true;
  if (!restoreSearchFromQuery && !restoreScroll) return null;
  return {
    restoreSearchFromQuery: restoreSearchFromQuery ? true : undefined,
    restoreScroll: restoreScroll ? true : undefined,
  };
}

export default function useAppShellState() {
  const { t } = useTranslation(['home', 'common', 'settings']);
  const location = useLocation();
  const navigate = useNavigate();
  const { items, allTags } = useCatalog();
  const dispatch = useCatalogDispatch();
  const favoritePackageIds = useFavoritePackageIds();
  const {
    blockedPackageIdSet,
    blockedAuthorKeySet,
    allowAviutlRoomDownloads,
    allowDirectUrlDownloads,
    allowGoogleDriveDownloads,
    allowBoothDownloads,
    hideDownloadRestrictedPackages,
    useClassicPackageCard,
  } = useExtensionSettings();
  const { hiddenItemIdSet: hiddenSidebarItemIdSet } = useSidebarVisibility();
  const { overrides: sidebarShortcutOverrides } = useSidebarShortcutOverrides();
  const { shortcuts: customShortcuts } = useCustomShortcuts();
  const { profiles, activeProfileId, busy: profileBusy, operationCount } = useAviutl2ProfilesStore();
  const activeProfile = useMemo(
    () => profiles.find((profile) => profile.id === activeProfileId) ?? null,
    [activeProfileId, profiles],
  );
  const hasPortableDataDir = usePortableDataDirCheck(activeProfile?.aviutl2Root || '');
  const portableModeMismatch = Boolean(activeProfile && hasPortableDataDir && !activeProfile.isPortableMode);
  const [portableFixBusy, setPortableFixBusy] = useState(false);
  const downloadPolicyFilter = useMemo(
    () => ({
      allowAviutlRoomDownloads,
      allowDirectUrlDownloads,
      allowGoogleDriveDownloads,
      allowBoothDownloads,
      hideDownloadRestrictedPackages,
    }),
    [
      allowAviutlRoomDownloads,
      allowDirectUrlDownloads,
      allowGoogleDriveDownloads,
      allowBoothDownloads,
      hideDownloadRestrictedPackages,
    ],
  );
  // ブロック (非表示) 設定やダウンロード制限による非表示設定に該当するパッケージを除外する
  const visibleItems = useMemo(
    () =>
      items.filter(
        (item) =>
          !isItemBlocked(item, blockedPackageIdSet, blockedAuthorKeySet) &&
          !isItemHiddenByDownloadPolicy(item, downloadPolicyFilter),
      ),
    [items, blockedPackageIdSet, blockedAuthorKeySet, downloadPolicyFilter],
  );

  const [error, setError] = useState('');

  useEffect(() => {
    return subscribeInstallLogWarnings((message) => {
      setError(message);
    });
  }, []);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const homeScrollRef = useRef(0);
  const pendingDraftSearchSyncRef = useRef<string | null>(null);
  const handledSearchSyncLocationKeyRef = useRef<string | null>(null);
  const previousIsHomeRef = useRef(false);
  const [isSidebarCollapsed, setSidebarCollapsed] = useState(false);
  const { isLoaded: pausedPackageUpdatesLoaded, pausedPackageIdSet } = usePausedPackageUpdates();
  const isHome = location.pathname === '/';
  const storedHomeSortOrder = useMemo(
    () => (isHome ? readStoredHomeSortOrder(location.search) : null),
    [isHome, location.search],
  );

  const parseQuery = useMemo<ParsedHomeQuery>(() => {
    const params = new URLSearchParams(location.search);
    const initialSort = storedHomeSortOrder ? sortParamsFromOrder(storedHomeSortOrder) : null;
    const q = params.get('q') || '';
    const sortKey = initialSort?.sortKey ?? toSortKey(params.get('sort'));
    const dir = initialSort?.dir ?? (sortKey === 'newest' ? 'desc' : params.get('dir') === 'asc' ? 'asc' : 'desc');
    const type = packageTypeKeyFromQueryValue(params.get('type'));
    const tags = (params.get('tags') || '').split(',').filter(Boolean);
    const excludedTags = (params.get('xTags') || '').split(',').filter(Boolean);
    const tagMode = params.get('tagMode') === 'all' ? 'all' : 'any';
    const installStatus = installStatusFromQueryValue(params.get('installed'));
    const deprecationStatus = deprecationStatusFromQueryValue(params.get('deprecated'));
    return { q, sortKey, dir, type, tags, excludedTags, tagMode, installStatus, deprecationStatus };
  }, [location.search, storedHomeSortOrder]);

  const installStatus =
    useClassicPackageCard && parseQuery.installStatus === 'favorites' ? 'all' : parseQuery.installStatus;
  const deprecationStatus = parseQuery.deprecationStatus;
  const selectedCategory = parseQuery.type;
  const selectedTags = parseQuery.tags;
  const sortOrder = sortOrderFromQuery(parseQuery.sortKey, parseQuery.dir);
  const tagMode = parseQuery.tagMode;
  const excludedTags = parseQuery.excludedTags;
  const homeRestoreState = useMemo(
    () => (isHome ? readHomeRestoreState(location.state) : null),
    [isHome, location.state],
  );

  const [draftSearchQuery, setDraftSearchQuery] = useState(parseQuery.q);
  const debouncedDraftSearchQuery = useDebouncedValue(draftSearchQuery, 50);
  const shouldSyncSearchFromQuery =
    homeRestoreState?.restoreSearchFromQuery === true && handledSearchSyncLocationKeyRef.current !== location.key;

  const updateUrl = useCallback(
    (overrides: Record<string, UrlOverrideValue>) => {
      const params = new URLSearchParams(location.search);

      Object.entries(overrides).forEach(([key, value]) => {
        if (value === null || value === undefined || value === '') {
          params.delete(key);
          return;
        }
        if (Array.isArray(value)) {
          if (value.length > 0) params.set(key, value.join(','));
          else params.delete(key);
          return;
        }
        params.set(key, String(value));
      });

      if (!('q' in overrides)) {
        const currentQuery = isHome ? draftSearchQuery : parseQuery.q;
        if (currentQuery) params.set('q', currentQuery);
        else params.delete('q');
      }

      if (params.get('sort') === 'popularity') params.delete('sort');
      if (params.get('dir') === 'desc' && (!params.get('sort') || params.get('sort') === 'popularity')) {
        params.delete('dir');
      }

      navigate(`${location.pathname}?${params.toString()}`, { replace: true });
    },
    [draftSearchQuery, isHome, location.pathname, location.search, navigate, parseQuery.q],
  );

  const saveHomeScrollPosition = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    homeScrollRef.current = container.scrollTop;
  }, []);

  const setSearchInput = useCallback((next: string) => {
    setDraftSearchQuery(next);
  }, []);

  useLayoutEffect(() => {
    if (!shouldSyncSearchFromQuery) return;
    pendingDraftSearchSyncRef.current = parseQuery.q;
    handledSearchSyncLocationKeyRef.current = location.key;
    setDraftSearchQuery(parseQuery.q);
  }, [location.key, parseQuery.q, shouldSyncSearchFromQuery]);

  useEffect(() => {
    if (!isHome) {
      pendingDraftSearchSyncRef.current = null;
      return;
    }
    const pending = pendingDraftSearchSyncRef.current;
    if (pending !== null) {
      if (debouncedDraftSearchQuery === pending) {
        pendingDraftSearchSyncRef.current = null;
      }
      return;
    }
    if (debouncedDraftSearchQuery !== parseQuery.q) {
      updateUrl({ q: debouncedDraftSearchQuery });
    }
  }, [debouncedDraftSearchQuery, isHome, parseQuery.q, updateUrl]);

  useLayoutEffect(() => {
    if (!isHome) {
      previousIsHomeRef.current = false;
      return;
    }
    const container = scrollContainerRef.current;
    if (!container) return;
    const enteredHome = !previousIsHomeRef.current;
    if (!enteredHome) return;
    const previousBehavior = container.style.scrollBehavior;
    container.style.scrollBehavior = 'auto';
    const nextScrollTop = homeRestoreState?.restoreScroll ? homeScrollRef.current || 0 : 0;
    container.scrollTop = nextScrollTop;
    container.style.scrollBehavior = previousBehavior;
    previousIsHomeRef.current = true;
    const frameId = window.requestAnimationFrame(() => {
      const currentContainer = scrollContainerRef.current;
      if (!currentContainer || location.pathname !== '/') return;
      const currentBehavior = currentContainer.style.scrollBehavior;
      currentContainer.style.scrollBehavior = 'auto';
      currentContainer.scrollTop = nextScrollTop;
      currentContainer.style.scrollBehavior = currentBehavior;
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [homeRestoreState?.restoreScroll, isHome, location.pathname]);

  useLayoutEffect(() => {
    if (!storedHomeSortOrder) return;
    const { sortKey, dir } = sortParamsFromOrder(storedHomeSortOrder);
    updateUrl({ sort: sortKey, dir });
  }, [storedHomeSortOrder, updateUrl]);

  const categories = ORDERED_PACKAGE_TYPE_KEYS;
  const searchOperatorSuggestions = useMemo(
    () =>
      buildSearchOperatorSuggestions(visibleItems, {
        typeLabels: {
          core: t('common:packageTypes.core'),
          mod: t('common:packageTypes.mod'),
          'input-plugin': t('common:packageTypes.inputPlugin'),
          'output-plugin': t('common:packageTypes.outputPlugin'),
          'general-plugin': t('common:packageTypes.generalPlugin'),
          'filter-plugin': t('common:packageTypes.filterPlugin'),
          script: t('common:packageTypes.script'),
          other: t('common:packageTypes.other'),
        },
        sourceLabels: {
          github: 'GitHub',
          aviutlRoom: t('settings:extension.download.allowAviutlRoom.title'),
          directUrl: t('settings:extension.download.allowDirectUrl.title'),
          googleDrive: t('settings:extension.download.allowGoogleDrive.title'),
          booth: t('settings:extension.download.allowBooth.title'),
        },
      }),
    [t, visibleItems],
  );

  const filteredPackages = useMemo(() => {
    const searchResult = parseQuery.q ? searchCatalogItems(visibleItems, parseQuery.q) : null;
    const base = searchResult ? searchResult.items : visibleItems;
    const category = selectedCategory === 'all' ? '' : selectedCategory;
    const filteredByTags = filterByTagsAndType(base, selectedTags, category ? [category] : [], {
      tagMode,
      excludedTags,
    });
    const filteredByInstalled =
      installStatus === 'installed'
        ? filteredByTags.filter((item) => item.installed)
        : installStatus === 'not_installed'
          ? filteredByTags.filter((item) => !item.installed)
          : installStatus === 'updates'
            ? filteredByTags.filter((item) => item.installed && !item.isLatest)
            : installStatus === 'favorites'
              ? filteredByTags.filter((item) => favoritePackageIds.has(item.id))
              : filteredByTags;
    const filteredByDeprecation =
      deprecationStatus === 'deprecated'
        ? filteredByInstalled.filter((item: { deprecation?: unknown }) => Boolean(item.deprecation))
        : deprecationStatus === 'active'
          ? filteredByInstalled.filter((item: { deprecation?: unknown }) => !item.deprecation)
          : filteredByInstalled;
    const sorter = getSorter(parseQuery.sortKey, parseQuery.dir);
    if (searchResult?.isFuzzyFallback) {
      const { fuzzyScores } = searchResult;
      return filteredByDeprecation.toSorted((a, b) => {
        // スコアを 5 点刻みでバケット化して推移的な順序を保証し同スコア帯は選択ソート順で並べる
        const bucketDiff = Math.floor((fuzzyScores.get(b) ?? 0) / 5) - Math.floor((fuzzyScores.get(a) ?? 0) / 5);
        if (bucketDiff !== 0) return bucketDiff;
        return sorter(a, b);
      });
    }
    return filteredByDeprecation.toSorted(sorter);
  }, [
    deprecationStatus,
    installStatus,
    parseQuery.dir,
    parseQuery.q,
    parseQuery.sortKey,
    selectedCategory,
    selectedTags,
    excludedTags,
    tagMode,
    favoritePackageIds,
    visibleItems,
  ]);

  const isFilterActive =
    installStatus !== 'all' ||
    deprecationStatus !== 'active' ||
    selectedCategory !== 'all' ||
    selectedTags.length > 0 ||
    excludedTags.length > 0;
  const updateAvailableCount = useMemo(
    () =>
      pausedPackageUpdatesLoaded
        ? visibleItems.filter((item) => item.installed && !item.isLatest && !pausedPackageIdSet.has(item.id)).length
        : 0,
    [visibleItems, pausedPackageIdSet, pausedPackageUpdatesLoaded],
  );

  const toggleTag = useCallback(
    (tag: string) => {
      const nextTags = selectedTags.includes(tag)
        ? selectedTags.filter((existing) => existing !== tag)
        : [...selectedTags, tag];
      updateUrl({
        tags: nextTags,
        xTags: nextTags.includes(tag) ? excludedTags.filter((existing) => existing !== tag) : excludedTags,
      });
    },
    [excludedTags, selectedTags, updateUrl],
  );

  const clearFilters = useCallback(() => {
    pendingDraftSearchSyncRef.current = '';
    setDraftSearchQuery('');
    updateUrl({ q: '', type: '', tags: [], xTags: [], tagMode: '', installed: '', deprecated: '' });
  }, [updateUrl]);

  const setTagMode = useCallback(
    (mode: 'any' | 'all') => {
      updateUrl({ tagMode: mode === 'any' ? '' : mode });
    },
    [updateUrl],
  );

  const toggleExcludedTag = useCallback(
    (tag: string) => {
      const next = excludedTags.includes(tag)
        ? excludedTags.filter((existing) => existing !== tag)
        : [...excludedTags, tag];
      updateUrl({
        xTags: next,
        tags: next.includes(tag) ? selectedTags.filter((existing) => existing !== tag) : selectedTags,
      });
    },
    [excludedTags, selectedTags, updateUrl],
  );

  const setSortOrder = useCallback(
    (order: HomeSortOrder) => {
      if (order === 'popularity_desc') window.localStorage.removeItem('home-sort-order');
      else window.localStorage.setItem('home-sort-order', order);
      const { sortKey, dir } = sortParamsFromOrder(order);
      updateUrl({ sort: sortKey, dir });
    },
    [updateUrl],
  );

  const openDataDir = useCallback(async () => {
    try {
      const dirs = await ipc.getAppDirs();
      const target = dirs && typeof dirs.aviutl2_data === 'string' ? dirs.aviutl2_data.trim() : '';
      if (!target) {
        setError(t('errors.dataDirUnavailable'));
        return;
      }
      await ipc.openDirectory({ path: target });
      return;
    } catch {
      setError(t('errors.dataDirOpenFailed'));
    }
  }, [t]);

  const launchAviUtl2 = useCallback(async () => {
    try {
      await ipc.launchAviutl2();
      const environmentName = activeProfile?.name || activeProfile?.aviutl2Root || '';
      const profileId = activeProfile?.id || activeProfileId || 'default';
      void appendInstallLogEntry(
        {
          packageId: activeProfile?.id || activeProfileId || 'environment',
          packageName: environmentName,
          action: 'launch',
          fromVersion: '',
          toVersion: '',
          status: 'success',
          environmentName,
        },
        profileId,
      ).catch((logErr: unknown) => {
        notifyInstallLogWarning(formatUnknownError(logErr));
      });
    } catch (launchError) {
      // invokeIpc が Error にラップするため Rust 側のローカライズ済みメッセージを取り出す
      const raw = launchError instanceof Error ? launchError.message : String(launchError ?? '');
      const message = raw
        .replace(/^invokeIpc\.launchAviutl2 failed:\s*/, '')
        .replace(/^"|"$/g, '')
        .trim();
      setError(message || t('errors.launchFailed'));
    }
  }, [activeProfile, activeProfileId, t]);

  const executeCustomShortcut = useCallback(
    async (shortcut: CustomShortcut) => {
      try {
        await runCustomShortcutAction(shortcut);
      } catch (shortcutError) {
        const detail = shortcutError instanceof Error ? shortcutError.message : String(shortcutError ?? '');
        setError(detail || t('errors.launchFailed'));
      }
    },
    [t],
  );

  const toggleSidebar = useCallback(() => setSidebarCollapsed((prev) => !prev), []);
  const routeActionHandlers = useMemo(() => createSidebarRouteActionHandlers(navigate), [navigate]);
  const customShortcutHandlers = useMemo<SidebarActionHandlers>(() => {
    const handlers: SidebarActionHandlers = {};
    customShortcuts.forEach((shortcut) => {
      handlers[`custom:${shortcut.id}`] = () => executeCustomShortcut(shortcut);
    });
    return handlers;
  }, [customShortcuts, executeCustomShortcut]);
  const sidebarActionHandlers = useMemo<SidebarActionHandlers>(
    () => ({
      ...routeActionHandlers,
      ...customShortcutHandlers,
      'launch-aviutl2': launchAviUtl2,
      'open-data-dir': openDataDir,
      'toggle-sidebar': toggleSidebar,
    }),
    [customShortcutHandlers, launchAviUtl2, openDataDir, routeActionHandlers, toggleSidebar],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) return;
      const customMatch = customShortcuts.find((shortcut) => matchesCustomShortcutKey(event, shortcut));
      if (customMatch) {
        event.preventDefault();
        void executeCustomShortcut(customMatch);
        return;
      }
      const shortcutMatch = SIDEBAR_SHORTCUTS.find(
        ({ id, shortcut }) =>
          !hiddenSidebarItemIdSet.has(id) &&
          matchesShortcutKeyBinding(event, resolveSidebarShortcutBinding(id, shortcut, sidebarShortcutOverrides)),
      );
      if (!shortcutMatch) return;

      event.preventDefault();
      void sidebarActionHandlers[shortcutMatch.id]?.();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [customShortcuts, executeCustomShortcut, hiddenSidebarItemIdSet, sidebarActionHandlers, sidebarShortcutOverrides]);

  const enablePortableModeForActiveProfile = useCallback(async () => {
    if (!activeProfile || activeProfile.isPortableMode || portableFixBusy || profileBusy || operationCount > 0) return;
    setPortableFixBusy(true);
    try {
      await updateAviutl2Profile(activeProfile.id, {
        name: activeProfile.name,
        aviutl2Root: activeProfile.aviutl2Root,
        isPortableMode: true,
      });
      await refreshInstalledVersionsForActiveProfile(items, dispatch);
    } catch (fixError) {
      setError(formatUnknownError(fixError) || t('common:errors.unknown'));
    } finally {
      setPortableFixBusy(false);
    }
  }, [activeProfile, dispatch, items, operationCount, portableFixBusy, profileBusy, t]);

  const activePage = useMemo<ActivePage>(() => resolveAppShellActivePage(location.pathname), [location.pathname]);

  const outletContext = useMemo<HomeContextValue>(
    () => ({
      filteredPackages,
      scrollContainerRef,
      saveHomeScrollPosition,
      searchQuery: draftSearchQuery,
      setSearchQuery: setSearchInput,
      selectedCategory,
      clearFilters,
      isFilterActive,
      pausedPackageUpdatesLoaded,
      pausedPackageUpdateIdSet: pausedPackageIdSet,
      updateAvailableCount,
      sortOrder,
      setSortOrder,
      categories,
      allTags,
      searchOperatorSuggestions,
      selectedTags,
      excludedTags,
      tagMode,
      setTagMode,
      toggleExcludedTag,
      installStatus,
      deprecationStatus,
      toggleTag,
      updateUrl,
    }),
    [
      allTags,
      searchOperatorSuggestions,
      categories,
      clearFilters,
      deprecationStatus,
      installStatus,
      filteredPackages,
      isFilterActive,
      pausedPackageUpdatesLoaded,
      pausedPackageIdSet,
      saveHomeScrollPosition,
      scrollContainerRef,
      setSearchInput,
      selectedCategory,
      selectedTags,
      excludedTags,
      tagMode,
      setTagMode,
      toggleExcludedTag,
      draftSearchQuery,
      setSortOrder,
      sortOrder,
      toggleTag,
      updateAvailableCount,
      updateUrl,
    ],
  );

  return {
    error,
    setError,
    isSidebarCollapsed,
    activePage,
    scrollContainerRef,
    outletContext,
    updateAvailableCount,
    sidebarActionHandlers,
    portableModeMismatch,
    portableFixBusy,
    enablePortableModeForActiveProfile,
  };
}
