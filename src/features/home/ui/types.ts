import type { SearchOperatorSuggestionsMap } from '../model/searchSuggestions';
import type { PackageItem } from '@/utils/catalogStore';
import type {
  HomeContextValue,
  HomeDeprecationStatus,
  HomeInstallStatus,
  HomeSortOrder,
  HomeTagMode,
} from '@/layouts/app-shell/types';
import type { PackageTypeFilterKey, ParsedSearchQuery } from '@/utils/query';

export type { HomeContextValue, HomeDeprecationStatus, HomeInstallStatus, HomeSortOrder };

export interface FiltersSectionProps {
  searchQuery: string;
  searchOperatorSuggestions: SearchOperatorSuggestionsMap;
  showSearchOperatorSuggestions?: boolean;
  catalogStatus: string;
  catalogRefreshBusy: boolean;
  onRefreshCatalog: () => void;
  categories: readonly PackageTypeFilterKey[];
  selectedCategory: PackageTypeFilterKey;
  filteredCount: number;
  installStatus: HomeInstallStatus;
  hideFavoritesFilter?: boolean;
  deprecationStatus: HomeDeprecationStatus;
  selectedTags: string[];
  excludedTags: string[];
  tagMode: HomeTagMode;
  setTagMode: (mode: HomeTagMode) => void;
  onToggleExcludedTag: (tag: string) => void;
  sortedSelectedTags: string[];
  sortedAllTags: string[];
  isFilterExpanded: boolean;
  isInstallMenuOpen: boolean;
  isDeprecationMenuOpen: boolean;
  isSortMenuOpen: boolean;
  sortOrder: HomeSortOrder;
  onSearchQueryChange: (next: string) => void;
  onCategoryChange: (category: PackageTypeFilterKey) => void;
  onToggleInstallMenu: () => void;
  onCloseInstallMenu: () => void;
  onSelectInstallStatus: (status: HomeInstallStatus) => void;
  onToggleDeprecationMenu: () => void;
  onCloseDeprecationMenu: () => void;
  onSelectDeprecationStatus: (status: HomeDeprecationStatus) => void;
  onToggleFilterExpanded: () => void;
  onToggleSortMenu: () => void;
  onCloseSortMenu: () => void;
  onSelectSortOrder: (order: HomeSortOrder) => void;
  onToggleTag: (tag: string) => void;
  onClearTags: () => void;
}

export type HomeSearchBarProps = Pick<
  FiltersSectionProps,
  | 'searchQuery'
  | 'searchOperatorSuggestions'
  | 'showSearchOperatorSuggestions'
  | 'onSearchQueryChange'
  | 'catalogStatus'
  | 'catalogRefreshBusy'
  | 'onRefreshCatalog'
>;

export type HomeQuickFiltersRowProps = Pick<
  FiltersSectionProps,
  | 'installStatus'
  | 'hideFavoritesFilter'
  | 'deprecationStatus'
  | 'selectedTags'
  | 'isFilterExpanded'
  | 'isInstallMenuOpen'
  | 'isDeprecationMenuOpen'
  | 'onToggleInstallMenu'
  | 'onCloseInstallMenu'
  | 'onSelectInstallStatus'
  | 'onToggleDeprecationMenu'
  | 'onCloseDeprecationMenu'
  | 'onSelectDeprecationStatus'
  | 'onToggleFilterExpanded'
>;

export type HomeCategorySortRowProps = Pick<
  FiltersSectionProps,
  | 'categories'
  | 'selectedCategory'
  | 'filteredCount'
  | 'isSortMenuOpen'
  | 'sortOrder'
  | 'onCategoryChange'
  | 'onToggleSortMenu'
  | 'onCloseSortMenu'
  | 'onSelectSortOrder'
>;

export type HomeTagFiltersProps = Pick<
  FiltersSectionProps,
  | 'selectedTags'
  | 'excludedTags'
  | 'tagMode'
  | 'setTagMode'
  | 'onToggleExcludedTag'
  | 'sortedSelectedTags'
  | 'sortedAllTags'
  | 'isFilterExpanded'
  | 'onToggleTag'
  | 'onClearTags'
>;

export interface PackageGridSectionProps {
  filteredPackages: PackageItem[];
  pausedPackageUpdatesLoaded: boolean;
  pausedPackageUpdateIds: ReadonlySet<string>;
  favoritePackageIds: ReadonlySet<string>;
  useClassicPackageCard: boolean;
  onToggleFavorite: (packageId: string) => void;
  onFilterByAuthor: (author: string) => void;
  highlightQuery?: ParsedSearchQuery;
  listSearch: string;
  onBeforeOpenDetail: () => void;
}

export interface EmptyStateSectionProps {
  onClearConditions: () => void;
}
