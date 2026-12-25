import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import PackageNoticeModal from '@/components/PackageNoticeModal';
import {
  buildPackageDetailHref,
  buildPackageListSearch,
  resolvePackageTypeLabel,
} from '@/features/package/model/helpers';
import { HOME_SEARCH_RESTORE_STATE } from '@/layouts/app-shell/types';
import { useExtensionSettings } from '@/utils/extensionSettings';
import { canOpenExternalLink, openExternalLink } from '@/utils/externalLink';
import type { DownloadSourceCategory } from '@/utils/installer/policy';
import { formatSearchOperatorToken } from '@/utils/query';
import { analyzePackageSearchHighlight } from '@/utils/searchHighlight';
import { formatDate } from '@/utils/text';
import ErrorDialog from '../ErrorDialog';
import { pickThumbnail } from './helpers';
import usePackageCardActions from './usePackageCardActions';
import PackageCardView from './PackageCardView';
import type { PackageCardProps } from './types';

async function noopAction() {
  return undefined;
}

export default function PackageCard({
  item,
  isPauseStateLoaded = true,
  isUpdatePaused = false,
  listSearch = '',
  onBeforeOpenDetail,
  isFavorite = false,
  useClassicCard,
  onToggleFavorite,
  onFilterByAuthor,
  highlightQuery,
  preview,
}: PackageCardProps) {
  const { t } = useTranslation(['package', 'common', 'settings']);
  const navigate = useNavigate();
  const extension = useExtensionSettings();
  const {
    error,
    setError,
    busyAction,
    isBusy,
    progress,
    noticeModal,
    closeNoticeModal,
    confirmNoticeModal,
    onDownload,
    onUpdate,
    onRemove,
  } = usePackageCardActions(item);

  const isPreviewMode = Boolean(preview);
  const effectiveUseClassicCard = useClassicCard ?? extension.useClassicPackageCard;
  const thumbnail = pickThumbnail(item);
  const isInstalled = isPreviewMode ? false : Boolean(item.installed);
  const hasUpdate = isPreviewMode ? false : isInstalled && !item.isLatest;
  const showPausedUpdateState = isPreviewMode ? false : isPauseStateLoaded && hasUpdate && isUpdatePaused;
  const canInstall = isPreviewMode ? false : Boolean(item.id);
  const lastUpdated = item.updatedAt ? formatDate(item.updatedAt).replace(/-/g, '/') : '?';
  const categoryLabel = resolvePackageTypeLabel(item.packageType, t, t('common:packageTypes.other'), item.typeLabel);
  const canOpenDistributionSite = !isPreviewMode && canOpenExternalLink(item.packagePageUrl);

  const resolveSourceLabel = useCallback(
    (category: DownloadSourceCategory): string => {
      if (category === 'github') return 'GitHub';
      if (category === 'aviutlRoom') return t('settings:extension.download.allowAviutlRoom.title');
      if (category === 'directUrl') return t('settings:extension.download.allowDirectUrl.title');
      if (category === 'googleDrive') return t('settings:extension.download.allowGoogleDrive.title');
      return t('settings:extension.download.allowBooth.title');
    },
    [t],
  );

  const searchHighlight = useMemo(
    () =>
      !isPreviewMode && highlightQuery && highlightQuery.clauses.length > 0
        ? analyzePackageSearchHighlight(item, highlightQuery, categoryLabel, { resolveSourceLabel })
        : undefined,
    [categoryLabel, highlightQuery, isPreviewMode, item, resolveSourceLabel],
  );

  const openDetail = () => {
    onBeforeOpenDetail?.();
    if (preview?.onOpenPreview) {
      preview.onOpenPreview();
      return;
    }
    navigate(buildPackageDetailHref(item.id, listSearch));
  };

  const handleOpenDistributionSite = useCallback(() => {
    if (!item.packagePageUrl) return;
    void openExternalLink(item.packagePageUrl).catch(() => {
      setError(t('common:errors.unknown'));
    });
  }, [item.packagePageUrl, setError, t]);

  const handleHidePackage = useCallback(() => {
    if (!item.id) return;
    void extension.setPackageBlocked(item.id, true).catch(() => {
      setError(t('common:errors.unknown'));
    });
  }, [extension, item.id, setError, t]);

  const handleHideAuthor = useCallback(() => {
    const author = String(item.author || '').trim();
    if (!author) return;
    void extension.setAuthorBlocked(author, true).catch(() => {
      setError(t('common:errors.unknown'));
    });
  }, [extension, item.author, setError, t]);

  const handleFilterByAuthor = useCallback(
    (author: string) => {
      const trimmed = author.trim();
      if (!trimmed) return;
      const authorQuery = formatSearchOperatorToken('author', trimmed);
      if (onFilterByAuthor) {
        onFilterByAuthor(authorQuery);
        return;
      }
      const search = buildPackageListSearch('', { q: authorQuery, tags: [] });
      navigate(search ? `/${search}` : '/', { state: HOME_SEARCH_RESTORE_STATE });
    },
    [navigate, onFilterByAuthor],
  );

  return (
    <>
      <PackageCardView
        item={item}
        thumbnail={thumbnail}
        category={item.packageType}
        categoryLabel={categoryLabel}
        lastUpdated={lastUpdated}
        isInstalled={isInstalled}
        hasUpdate={hasUpdate}
        isPauseStateLoaded={isPauseStateLoaded}
        isUpdatePaused={showPausedUpdateState}
        canInstall={canInstall}
        busyAction={isPreviewMode ? 'idle' : busyAction}
        isBusy={isPreviewMode ? false : isBusy}
        progress={progress}
        onOpenDetail={openDetail}
        onDownload={isPreviewMode ? noopAction : onDownload}
        onUpdate={isPreviewMode ? noopAction : onUpdate}
        onRemove={isPreviewMode ? noopAction : onRemove}
        isFavorite={isFavorite}
        useClassicCard={effectiveUseClassicCard}
        canOpenDistributionSite={canOpenDistributionSite}
        onToggleFavorite={isPreviewMode || effectiveUseClassicCard ? undefined : onToggleFavorite}
        onOpenDistributionSite={
          isPreviewMode || effectiveUseClassicCard || !canOpenDistributionSite ? undefined : handleOpenDistributionSite
        }
        onHidePackage={isPreviewMode || effectiveUseClassicCard || !item.id ? undefined : handleHidePackage}
        onHideAuthor={isPreviewMode || effectiveUseClassicCard || !item.author?.trim() ? undefined : handleHideAuthor}
        onFilterByAuthor={isPreviewMode || effectiveUseClassicCard ? undefined : handleFilterByAuthor}
        searchHighlight={searchHighlight}
        preview={preview}
      />
      {!isPreviewMode ? (
        <>
          <ErrorDialog open={Boolean(error)} message={error} onClose={() => setError('')} />
          <PackageNoticeModal
            open={noticeModal.open}
            title={noticeModal.title}
            html={noticeModal.html}
            onConfirm={() => {
              void confirmNoticeModal();
            }}
            onClose={closeNoticeModal}
          />
        </>
      ) : null}
    </>
  );
}
