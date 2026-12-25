import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePendingDraftPreviews } from '@/features/register/model/draftPreview';
import { refreshCatalogInStore } from '@/utils/catalogRefresh';
import { useCatalog, useCatalogDispatch } from '@/utils/catalogStore';
import { formatUnknownError } from '@/utils/errors';
import { useExtensionSettings } from '@/utils/extensionSettings';
import { toggleFavoritePackage, useFavoritePackageIds } from '@/utils/favorites';
import { parseSearchQuery } from '@/utils/query';
import useHomePage from './hooks/useHomePage';
import { EmptyStateSection, FiltersSection, PackageGridSection, PendingDraftPreviewSection } from './sections';

export default function HomePage() {
  const state = useHomePage();
  const { t, i18n } = useTranslation('home');
  const catalog = useCatalog();
  const dispatch = useCatalogDispatch();
  const allCatalogItems = catalog.items;
  const [catalogRefreshBusy, setCatalogRefreshBusy] = useState(false);
  const [catalogRefreshError, setCatalogRefreshError] = useState('');
  const { registerShowPendingPreviewInHome, useClassicPackageCard, showSearchOperatorSuggestions } =
    useExtensionSettings();
  const pendingDraftPreviews = usePendingDraftPreviews(allCatalogItems, registerShowPendingPreviewInHome);
  const favoritePackageIds = useFavoritePackageIds();
  const parsedHighlightQuery = useMemo(() => parseSearchQuery(state.searchQuery), [state.searchQuery]);
  const filteredCount = state.filteredPackages.length;
  const onRefreshCatalog = useCallback(() => {
    if (catalogRefreshBusy) return;
    setCatalogRefreshBusy(true);
    setCatalogRefreshError('');
    void refreshCatalogInStore(dispatch)
      .catch((error) => setCatalogRefreshError(formatUnknownError(error)))
      .finally(() => setCatalogRefreshBusy(false));
  }, [catalogRefreshBusy, dispatch]);
  const sourceLabel = catalog.catalogSource?.sourceId || '';
  const fetchedLabel = catalog.catalogFetchedAt ? new Date(catalog.catalogFetchedAt).toLocaleString(i18n.language) : '';
  const catalogStatus = catalogRefreshError
    ? catalogRefreshError
    : catalog.catalogCacheSource === 'cache'
      ? t('catalogCacheStatus', { source: sourceLabel, date: fetchedLabel || t('unknownDate') })
      : sourceLabel;

  return (
    <div className="flex h-full min-h-0 flex-col select-none">
      <FiltersSection
        searchQuery={state.searchQuery}
        searchOperatorSuggestions={state.searchOperatorSuggestions}
        showSearchOperatorSuggestions={showSearchOperatorSuggestions}
        catalogStatus={catalogStatus}
        catalogRefreshBusy={catalogRefreshBusy}
        onRefreshCatalog={onRefreshCatalog}
        categories={state.categories}
        selectedCategory={state.selectedCategory}
        filteredCount={filteredCount}
        installStatus={state.installStatus}
        hideFavoritesFilter={useClassicPackageCard}
        deprecationStatus={state.deprecationStatus}
        selectedTags={state.selectedTags}
        excludedTags={state.excludedTags}
        tagMode={state.tagMode}
        setTagMode={state.setTagMode}
        onToggleExcludedTag={state.toggleExcludedTag}
        sortedSelectedTags={state.sortedSelectedTags}
        sortedAllTags={state.sortedAllTags}
        isFilterExpanded={state.isFilterExpanded}
        isInstallMenuOpen={state.isInstallMenuOpen}
        isDeprecationMenuOpen={state.isDeprecationMenuOpen}
        isSortMenuOpen={state.isSortMenuOpen}
        sortOrder={state.sortOrder}
        onSearchQueryChange={state.setSearchQuery}
        onCategoryChange={state.setCategory}
        onToggleInstallMenu={state.toggleInstallMenu}
        onCloseInstallMenu={state.closeInstallMenu}
        onSelectInstallStatus={state.selectInstallStatus}
        onToggleDeprecationMenu={state.toggleDeprecationMenu}
        onCloseDeprecationMenu={state.closeDeprecationMenu}
        onSelectDeprecationStatus={state.selectDeprecationStatus}
        onToggleFilterExpanded={state.toggleFilterExpanded}
        onToggleSortMenu={state.toggleSortMenu}
        onCloseSortMenu={state.closeSortMenu}
        onSelectSortOrder={state.selectSortOrder}
        onToggleTag={state.toggleTag}
        onClearTags={state.clearTags}
      />

      <div
        ref={state.scrollContainerRef}
        className="min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-6 scroll-smooth [scrollbar-gutter:stable]"
      >
        <PendingDraftPreviewSection
          previews={pendingDraftPreviews}
          listSearch={state.listSearch}
          onBeforeOpenDetail={state.saveHomeScrollPosition}
        />

        {filteredCount > 0 ? (
          <PackageGridSection
            filteredPackages={state.filteredPackages}
            pausedPackageUpdatesLoaded={state.pausedPackageUpdatesLoaded}
            pausedPackageUpdateIds={state.pausedPackageUpdateIdSet}
            favoritePackageIds={favoritePackageIds}
            useClassicPackageCard={useClassicPackageCard}
            onToggleFavorite={toggleFavoritePackage}
            onFilterByAuthor={state.setSearchQuery}
            highlightQuery={parsedHighlightQuery}
            listSearch={state.listSearch}
            onBeforeOpenDetail={state.saveHomeScrollPosition}
          />
        ) : (
          <EmptyStateSection onClearConditions={state.clearConditions} />
        )}
      </div>
    </div>
  );
}
