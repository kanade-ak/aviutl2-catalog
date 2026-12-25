import { useState } from 'react';
import { Tags, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { layout } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import type { HomeTagFiltersProps } from '../../types';

export default function HomeTagFilters({
  selectedTags,
  excludedTags,
  tagMode,
  setTagMode,
  onToggleExcludedTag,
  sortedSelectedTags,
  sortedAllTags,
  isFilterExpanded,
  onToggleTag,
  onClearTags,
}: HomeTagFiltersProps) {
  const { t } = useTranslation('home');
  const [tagQuery, setTagQuery] = useState('');
  const visibleTags = tagQuery.trim()
    ? sortedAllTags.filter((tag) => tag.toLocaleLowerCase().includes(tagQuery.trim().toLocaleLowerCase()))
    : sortedAllTags;

  return (
    <>
      {!isFilterExpanded && (selectedTags.length > 0 || excludedTags.length > 0) ? (
        <div className={cn(layout.wrapItemsGap2, 'mt-4 animate-in slide-in-from-top-1')}>
          <span className="text-sm font-medium text-slate-400">{t('filters.selected')}</span>
          {sortedSelectedTags.map((tag) => (
            <button
              key={tag}
              onClick={() => onToggleTag(tag)}
              className={cn(
                layout.inlineGap1_5,
                'cursor-pointer rounded-md border border-blue-100 bg-blue-50 px-3 py-1 text-sm text-blue-600 transition-colors hover:bg-blue-100 dark:border-blue-800/50 dark:bg-blue-900/20 dark:text-blue-300 dark:hover:bg-blue-900/40',
              )}
              type="button"
            >
              {tag}
              <X size={14} />
            </button>
          ))}
          {excludedTags.map((tag) => (
            <button
              key={tag}
              onClick={() => onToggleExcludedTag(tag)}
              className="cursor-pointer rounded-md border border-red-100 bg-red-50 px-3 py-1 text-sm text-red-600 dark:border-red-800/50 dark:bg-red-900/20 dark:text-red-300"
              type="button"
            >
              {t('filters.excludePrefix')} {tag}
              <X size={14} className="ml-1 inline" />
            </button>
          ))}
          <button
            onClick={onClearTags}
            className="ml-2 cursor-pointer text-sm text-slate-400 underline decoration-slate-300 underline-offset-2 hover:text-slate-600 dark:hover:text-slate-300"
            type="button"
          >
            {t('filters.clearAll')}
          </button>
        </div>
      ) : null}

      {isFilterExpanded ? (
        <div className="mt-4 animate-in fade-in slide-in-from-top-2 border-t border-slate-100 pt-4 duration-200 dark:border-slate-800">
          <div className={cn(layout.rowBetweenWrapGap2, 'mb-3')}>
            <div className={cn(layout.inlineGap1_5, 'text-slate-500 dark:text-slate-400')}>
              <Tags size={14} />
              <span className="text-sm font-bold uppercase tracking-wider">{t('filters.allTags')}</span>
            </div>
            <div className="flex items-center gap-2" role="group" aria-label={t('filters.tagMode')}>
              <button
                type="button"
                className={cn(
                  'rounded-md px-2 py-1 text-xs',
                  tagMode === 'any' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800',
                )}
                aria-pressed={tagMode === 'any'}
                onClick={() => setTagMode('any')}
              >
                {t('filters.tagModeAny')}
              </button>
              <button
                type="button"
                className={cn(
                  'rounded-md px-2 py-1 text-xs',
                  tagMode === 'all' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800',
                )}
                aria-pressed={tagMode === 'all'}
                onClick={() => setTagMode('all')}
              >
                {t('filters.tagModeAll')}
              </button>
            </div>
          </div>
          <input
            type="search"
            value={tagQuery}
            onChange={(event) => setTagQuery(event.target.value)}
            placeholder={t('filters.searchTags')}
            aria-label={t('filters.searchTags')}
            className="mb-3 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
          <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">{t('filters.tagExcludeHint')}</p>
          <div className="custom-scrollbar flex max-h-[60vh] flex-wrap gap-2 overflow-y-auto pr-2">
            {visibleTags.map((tag) => {
              const selected = selectedTags.includes(tag);
              const excluded = excludedTags.includes(tag);
              return (
                <button
                  key={tag}
                  onClick={(event) => {
                    if (event.shiftKey) onToggleExcludedTag(tag);
                    else onToggleTag(tag);
                  }}
                  className={cn(
                    'cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-all',
                    selected
                      ? 'border-blue-600 bg-blue-600 text-white shadow-md shadow-blue-500/20'
                      : excluded
                        ? 'border-red-600 bg-red-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:bg-slate-700/50',
                  )}
                  type="button"
                  aria-pressed={selected || excluded}
                  title={t('filters.tagExcludeHint')}
                >
                  {excluded ? `${t('filters.excludePrefix')} ` : ''}
                  {tag}
                </button>
              );
            })}
          </div>
          {selectedTags.length > 0 || excludedTags.length > 0 ? (
            <button
              onClick={onClearTags}
              className="mt-3 cursor-pointer text-sm font-medium text-red-500 hover:text-red-600"
              type="button"
            >
              {t('filters.clearSelection')}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
