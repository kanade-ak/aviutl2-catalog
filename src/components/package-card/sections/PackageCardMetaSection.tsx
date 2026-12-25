import { memo } from 'react';
import { Calendar, ExternalLink, EyeOff, MoreVertical, Star, User, UserX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Badge from '@/components/ui/Badge';
import DeprecatedPackageChip from '@/components/DeprecatedPackageChip';
import HighlightedText from '@/components/HighlightedText';
import type { PackageSearchHighlightResult } from '@/utils/searchHighlight';
import type { PackageCardItem, PackageCardPreviewOptions } from '../types';
import { cn } from '@/lib/cn';
import { text } from '@/components/ui/_styles';

interface PackageCardMetaSectionProps {
  item: PackageCardItem;
  categoryLabel: string;
  lastUpdated: string;
  tags: string[];
  useClassicCard: boolean;
  isFavorite: boolean;
  menuOpen: boolean;
  canOpenDistributionSite: boolean;
  onToggleFavorite?: () => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onOpenDistributionSite?: () => void;
  onHidePackage?: () => void;
  onHideAuthor?: () => void;
  onFilterByAuthor?: (author: string) => void;
  searchHighlight?: PackageSearchHighlightResult;
  preview?: PackageCardPreviewOptions;
}

function PackageCardMetaSection({
  item,
  categoryLabel,
  lastUpdated,
  tags,
  useClassicCard,
  isFavorite,
  menuOpen,
  canOpenDistributionSite,
  onToggleFavorite,
  onToggleMenu,
  onCloseMenu,
  onOpenDistributionSite,
  onHidePackage,
  onHideAuthor,
  onFilterByAuthor,
  searchHighlight,
  preview,
}: PackageCardMetaSectionProps) {
  const { t } = useTranslation('package');
  const deprecatedNameClass = item.deprecation
    ? 'text-yellow-600 dark:text-yellow-300 group-hover:text-yellow-500 dark:group-hover:text-yellow-200'
    : '';
  const authorName = String(item.author || '').trim();
  const hasHideActions = Boolean(onHidePackage || (onHideAuthor && authorName));
  const hasDistributionSiteAction = Boolean(canOpenDistributionSite && onOpenDistributionSite);
  const hasMenuActions = !useClassicCard && !preview && (hasDistributionSiteAction || hasHideActions);
  const showHeaderControls = !useClassicCard && !preview && (Boolean(onToggleFavorite) || hasMenuActions);
  const matchBadges = searchHighlight?.matchBadges ?? [];
  const hasMatchBadges = matchBadges.length > 0;

  return (
    <>
      <div className="mb-1">
        <div className="flex items-start justify-between gap-2">
          <h3
            className={cn(
              'min-w-0 flex-1 truncate font-bold text-xl tracking-tight text-slate-800 transition-colors group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400',
              useClassicCard && 'pr-2',
              deprecatedNameClass,
            )}
            title={item.name}
          >
            <HighlightedText text={item.name} ranges={searchHighlight?.nameRanges} />
          </h3>
          {showHeaderControls ? (
            <div className="pointer-events-auto relative z-40 -mt-0.5 -mr-1 flex shrink-0 items-center gap-0.5">
              {onToggleFavorite ? (
                <button
                  type="button"
                  className={cn(
                    'grid h-7 w-7 cursor-pointer place-items-center rounded-lg transition-colors',
                    isFavorite
                      ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-900/20'
                      : 'text-slate-400 hover:bg-slate-100 hover:text-amber-500 dark:hover:bg-slate-800',
                  )}
                  aria-pressed={isFavorite}
                  aria-label={t(isFavorite ? 'card.unfavorite' : 'card.favorite')}
                  title={t(isFavorite ? 'card.unfavorite' : 'card.favorite')}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleFavorite();
                  }}
                >
                  <Star size={16} className={isFavorite ? 'fill-amber-400' : ''} />
                </button>
              ) : null}
              {hasMenuActions ? (
                <div className="relative">
                  <button
                    type="button"
                    className={cn(
                      'grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200',
                      menuOpen && 'relative z-40 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
                    )}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-label={t('card.openMenu')}
                    title={t('card.openMenu')}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleMenu();
                    }}
                  >
                    <MoreVertical size={16} />
                  </button>
                  {menuOpen ? (
                    <>
                      <button
                        type="button"
                        aria-label={t('card.closeMenu')}
                        className="fixed inset-0 z-30 cursor-default"
                        onClick={(event) => {
                          event.stopPropagation();
                          onCloseMenu();
                        }}
                      />
                      <div
                        role="menu"
                        className="absolute right-0 top-full z-40 mt-1 w-56 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-800"
                      >
                        {hasDistributionSiteAction && onOpenDistributionSite ? (
                          <>
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700/70"
                              onClick={(event) => {
                                event.stopPropagation();
                                onCloseMenu();
                                onOpenDistributionSite();
                              }}
                            >
                              <ExternalLink size={14} className="shrink-0 text-slate-400" />
                              <span className="truncate">{t('card.openDistributionSite')}</span>
                            </button>
                            {hasHideActions ? (
                              <div className="my-1 border-t border-slate-100 dark:border-slate-700/70" />
                            ) : null}
                          </>
                        ) : null}
                        {onHidePackage ? (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700/70"
                            onClick={(event) => {
                              event.stopPropagation();
                              onCloseMenu();
                              onHidePackage();
                            }}
                          >
                            <EyeOff size={14} className="shrink-0 text-slate-400" />
                            <span className="truncate">{t('block.hidePackage')}</span>
                          </button>
                        ) : null}
                        {onHideAuthor && authorName ? (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                            onClick={(event) => {
                              event.stopPropagation();
                              onCloseMenu();
                              onHideAuthor();
                            }}
                          >
                            <UserX size={14} className="shrink-0" />
                            <span className="truncate">{t('block.hideAuthor', { author: authorName })}</span>
                          </button>
                        ) : null}
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        {item.deprecation ? (
          <div className="mt-1 mb-1">
            <DeprecatedPackageChip message={item.deprecation.message} />
          </div>
        ) : null}

        {useClassicCard ? (
          <div className={cn(text.mutedSm, 'mt-0.5 mb-1 flex items-center gap-3 font-medium')}>
            <div className="flex min-w-0 items-center gap-1">
              <User size={14} className="shrink-0 text-slate-400" />
              <span className="truncate">
                {authorName ? <HighlightedText text={authorName} ranges={searchHighlight?.authorRanges} /> : '?'}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Calendar size={14} className="text-slate-400" />
              <span>{lastUpdated}</span>
            </div>
          </div>
        ) : (
          <div className="mt-1 mb-1 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span
              className={cn(
                'shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold',
                searchHighlight?.categoryMatchedByAlias
                  ? 'border-amber-300/90 bg-amber-100/90 text-amber-900 dark:border-amber-500/50 dark:bg-amber-400/20 dark:text-amber-100'
                  : 'border-slate-200/80 bg-slate-100/80 text-slate-600 dark:border-slate-700/80 dark:bg-slate-800 dark:text-slate-300',
              )}
            >
              <HighlightedText text={categoryLabel} ranges={searchHighlight?.categoryRanges} />
            </span>
            {authorName && onFilterByAuthor && !preview ? (
              <button
                type="button"
                className="pointer-events-auto relative z-20 -mx-0.5 inline-flex min-w-0 cursor-pointer items-center gap-1 rounded px-0.5 transition-colors hover:text-blue-600 hover:underline dark:hover:text-blue-400"
                title={t('card.filterByAuthor', { author: authorName })}
                aria-label={t('card.filterByAuthor', { author: authorName })}
                onClick={(event) => {
                  event.stopPropagation();
                  onFilterByAuthor(authorName);
                }}
              >
                <User size={13} className="shrink-0 text-slate-400" />
                <span className="truncate">
                  <HighlightedText text={authorName} ranges={searchHighlight?.authorRanges} />
                </span>
              </button>
            ) : (
              <div className="flex min-w-0 items-center gap-1">
                <User size={13} className="shrink-0 text-slate-400" />
                <span className="truncate">
                  {authorName ? <HighlightedText text={authorName} ranges={searchHighlight?.authorRanges} /> : '?'}
                </span>
              </div>
            )}
            <div className="flex shrink-0 items-center gap-1">
              <Calendar size={13} className="text-slate-400" />
              <span>{lastUpdated}</span>
            </div>
          </div>
        )}
      </div>

      <p
        className={cn(
          'text-[15px] text-slate-500 dark:text-slate-400/90 leading-normal mb-auto',
          hasMatchBadges ? 'line-clamp-2' : 'line-clamp-3',
        )}
      >
        <HighlightedText text={item.summary || ''} ranges={searchHighlight?.summaryRanges} />
      </p>

      {hasMatchBadges ? (
        <div className="mt-1 flex min-w-0 items-center gap-1 overflow-hidden">
          {matchBadges.map((badge) => (
            <span
              key={`${badge.kind}:${badge.value}`}
              data-match-badge-kind={badge.kind}
              title={`${t(`card.matchBadges.${badge.kind}`)}: ${badge.value}`}
              className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-blue-200/80 bg-blue-50/90 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300"
            >
              <span className="shrink-0 font-semibold">{t(`card.matchBadges.${badge.kind}`)}:</span>
              <span className="truncate font-mono">
                <HighlightedText text={badge.value} ranges={badge.valueRanges} />
              </span>
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1 mt-1.5 mb-1">
        {tags.slice(0, 3).map((tag, index) => (
          <Badge
            key={`${tag}-${index}`}
            variant="neutral"
            shape="rounded"
            size="xxs"
            className="px-1.5 py-0.5 text-[10px] font-medium"
          >
            <HighlightedText text={tag} ranges={searchHighlight?.visibleTagRanges[index]} />
          </Badge>
        ))}
        {tags.length > 3 ? (
          <Badge
            variant="neutral"
            shape="rounded"
            size="xxs"
            className="px-1.5 py-0.5 text-[10px] font-medium text-slate-400 dark:text-slate-500"
          >
            +{tags.length - 3}
          </Badge>
        ) : null}
      </div>
    </>
  );
}

export default memo(PackageCardMetaSection);
