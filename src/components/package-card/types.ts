import type { PackageItem } from '@/utils/catalogStore';
import type { InstallerRunnableItem } from '@/utils/installer/types';
import type { ParsedSearchQuery } from '@/utils/query';
import type { PackageSearchHighlightResult } from '@/utils/searchHighlight';
import type { PackageInstallBusyAction } from '@/utils/usePackageInstallerActions';

export type PackageCardItem = Pick<
  PackageItem,
  | 'id'
  | 'name'
  | 'author'
  | 'packageType'
  | 'typeLabel'
  | 'tags'
  | 'summary'
  | 'thumbnailUrl'
  | 'updatedAt'
  | 'installed'
  | 'deprecation'
> &
  Partial<
    Pick<
      PackageItem,
      | 'isLatest'
      | 'installedVersion'
      | 'detectedResult'
      | 'latestVersion'
      | 'packagePageUrl'
      | 'niconiCommonsId'
      | 'originalAuthor'
      | 'licenses'
      | 'versions'
      | 'installationSource'
      | 'githubRepoKeys'
      | 'urlKeys'
      | 'sourceKeys'
      | 'fileKeys'
    >
  > &
  InstallerRunnableItem;

export interface PackageCardPreviewOptions {
  badgeLabel?: string;
  subBadgeLabel?: string;
  subBadgeTone?: 'info' | 'warning';
  editHref?: string;
  editLabel?: string;
  editTitle?: string;
  onOpenPreview?: () => void;
}

export interface PackageCardProps {
  item: PackageCardItem;
  isPauseStateLoaded?: boolean;
  isUpdatePaused?: boolean;
  listSearch?: string;
  onBeforeOpenDetail?: () => void;
  isFavorite?: boolean;
  useClassicCard?: boolean;
  onToggleFavorite?: () => void;
  onFilterByAuthor?: (author: string) => void;
  highlightQuery?: ParsedSearchQuery;
  preview?: PackageCardPreviewOptions;
}

export type PackageCardBusyAction = PackageInstallBusyAction;

export type PackageCardActionHandler = () => Promise<void>;

export interface PackageCardProgressView {
  ratio: number;
  label: string;
}

export interface UsePackageCardActionsResult {
  error: string;
  setError: (value: string) => void;
  busyAction: PackageCardBusyAction;
  isBusy: boolean;
  progress: PackageCardProgressView;
  noticeModal: {
    open: boolean;
    title: string;
    html: string;
  };
  closeNoticeModal: () => void;
  confirmNoticeModal: () => Promise<void>;
  onDownload: PackageCardActionHandler;
  onUpdate: PackageCardActionHandler;
  onRemove: PackageCardActionHandler;
}

export interface PackageCardViewProps {
  item: PackageCardItem;
  thumbnail: string;
  category: string;
  categoryLabel: string;
  lastUpdated: string;
  isInstalled: boolean;
  hasUpdate: boolean;
  isPauseStateLoaded: boolean;
  isUpdatePaused: boolean;
  canInstall: boolean;
  busyAction: PackageCardBusyAction;
  isBusy: boolean;
  progress: PackageCardProgressView;
  onOpenDetail: () => void;
  onDownload: PackageCardActionHandler;
  onUpdate: PackageCardActionHandler;
  onRemove: PackageCardActionHandler;
  isFavorite?: boolean;
  useClassicCard: boolean;
  canOpenDistributionSite: boolean;
  onToggleFavorite?: () => void;
  onOpenDistributionSite?: () => void;
  onHidePackage?: () => void;
  onHideAuthor?: () => void;
  onFilterByAuthor?: (author: string) => void;
  searchHighlight?: PackageSearchHighlightResult;
  preview?: PackageCardPreviewOptions;
}
