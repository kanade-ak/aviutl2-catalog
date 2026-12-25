import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getInstalledVersionLabel } from '@/utils/detectResult';
import PackageCardActionSection from './sections/PackageCardActionSection';
import PackageCardMetaSection from './sections/PackageCardMetaSection';
import PackageCardThumbnailSection from './sections/PackageCardThumbnailSection';
import type { PackageCardViewProps } from './types';
import { cn } from '@/lib/cn';

export default function PackageCardView({
  item,
  thumbnail,
  category,
  categoryLabel,
  lastUpdated,
  isInstalled,
  hasUpdate,
  isPauseStateLoaded,
  isUpdatePaused,
  canInstall,
  busyAction,
  isBusy,
  progress,
  onOpenDetail,
  onDownload,
  onUpdate,
  onRemove,
  isFavorite = false,
  useClassicCard,
  canOpenDistributionSite,
  onToggleFavorite,
  onOpenDistributionSite,
  onHidePackage,
  onHideAuthor,
  onFilterByAuthor,
  searchHighlight,
  preview,
}: PackageCardViewProps) {
  const { t } = useTranslation('package');
  const [menuOpen, setMenuOpen] = useState(false);
  const installedVersionLabel = getInstalledVersionLabel(
    item.installedVersion,
    item.detectedResult,
    t('sidebar.versionUnknown'),
  );

  useEffect(() => {
    if (useClassicCard && menuOpen) {
      setMenuOpen(false);
    }
  }, [menuOpen, useClassicCard]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen]);

  const toggleMenu = useCallback(() => setMenuOpen((prev) => !prev), []);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  return (
    <article
      className={cn(
        'group relative flex flex-row min-w-[480px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl hover:shadow-xl hover:shadow-blue-900/5 dark:hover:shadow-black/40 hover:border-blue-300/50 dark:hover:border-slate-600 transition-all duration-300 ease-out',
        'h-52',
        menuOpen ? 'z-40 transition-none' : 'hover:-translate-y-0.5',
      )}
    >
      <button
        type="button"
        aria-label={t('card.openDetails', { name: item.name })}
        className="absolute inset-0 z-0 rounded-2xl cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
        onClick={onOpenDetail}
      />
      <div className={cn('pointer-events-none relative flex min-w-0 flex-1 flex-col p-4', menuOpen ? 'z-40' : 'z-10')}>
        <PackageCardMetaSection
          item={item}
          categoryLabel={categoryLabel}
          lastUpdated={lastUpdated}
          tags={item.tags}
          useClassicCard={useClassicCard}
          isFavorite={isFavorite}
          menuOpen={menuOpen}
          canOpenDistributionSite={canOpenDistributionSite}
          onToggleFavorite={onToggleFavorite}
          onToggleMenu={toggleMenu}
          onCloseMenu={closeMenu}
          onOpenDistributionSite={onOpenDistributionSite}
          onHidePackage={onHidePackage}
          onHideAuthor={onHideAuthor}
          onFilterByAuthor={onFilterByAuthor}
          searchHighlight={searchHighlight}
          preview={preview}
        />
        <PackageCardActionSection
          isInstalled={isInstalled}
          hasUpdate={hasUpdate}
          isPauseStateLoaded={isPauseStateLoaded}
          isUpdatePaused={isUpdatePaused}
          canInstall={canInstall}
          busyAction={busyAction}
          isBusy={isBusy}
          progress={progress}
          installedVersionLabel={installedVersionLabel}
          onDownload={onDownload}
          onUpdate={onUpdate}
          onRemove={onRemove}
          preview={preview}
        />
      </div>

      <div className="pointer-events-none relative z-10">
        <PackageCardThumbnailSection
          thumbnail={thumbnail}
          itemName={item.name}
          category={category}
          categoryLabel={categoryLabel}
          showCategoryOverlay={useClassicCard}
        />
      </div>

      <div className="absolute inset-0 rounded-2xl ring-1 ring-inset ring-transparent group-hover:ring-blue-500/20 dark:group-hover:ring-blue-400/20 pointer-events-none transition-all"></div>
    </article>
  );
}
