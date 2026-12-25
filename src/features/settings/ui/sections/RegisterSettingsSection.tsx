import { useCallback, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, PlusCircle, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import { layout, surface, text } from '@/components/ui/_styles';
import { filterSearchValueSuggestions } from '@/features/home/model/searchSuggestions';
import { cn } from '@/lib/cn';
import type { RegisterTagSuggestionsPosition } from '@/utils/extensionSettings';
import { normalize } from '@/utils/text';
import type useExtensionSettingsSection from '../hooks/useExtensionSettingsSection';
import SettingToggleRow from './SettingToggleRow';

const DEFAULT_VISIBLE_AUTHOR_CANDIDATES = 16;

type RegisterSettingsSectionProps = Pick<
  ReturnType<typeof useExtensionSettingsSection>,
  | 'extension'
  | 'registerAuthorCandidates'
  | 'onRegisterTagSuggestionsPositionChange'
  | 'onToggleRegisterShowPendingPreviewInHome'
  | 'onRegisterTargetAuthorsChange'
  | 'onToggleRegisterShowOtherPackages'
>;

export default function RegisterSettingsSection({
  extension,
  registerAuthorCandidates,
  onRegisterTagSuggestionsPositionChange,
  onToggleRegisterShowPendingPreviewInHome,
  onRegisterTargetAuthorsChange,
  onToggleRegisterShowOtherPackages,
}: RegisterSettingsSectionProps) {
  const { t } = useTranslation(['settings', 'common']);
  const currentPosition: RegisterTagSuggestionsPosition = extension.registerTagSuggestionsPosition;
  const [authorQuery, setAuthorQuery] = useState('');
  const [showAllAuthors, setShowAllAuthors] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const authorInputRef = useRef<HTMLInputElement | null>(null);

  const selectedAuthors = extension.registerTargetAuthors;
  const selectedAuthorKeySet = extension.registerTargetAuthorKeySet;

  const isFilteringAuthors = authorQuery.trim().length > 0;
  const matchedAuthorCandidates = useMemo(
    () => filterSearchValueSuggestions(registerAuthorCandidates, authorQuery),
    [authorQuery, registerAuthorCandidates],
  );
  const canCollapseAuthors = !isFilteringAuthors && matchedAuthorCandidates.length > DEFAULT_VISIBLE_AUTHOR_CANDIDATES;
  const visibleAuthorCandidates = useMemo(
    () =>
      canCollapseAuthors && !showAllAuthors
        ? matchedAuthorCandidates.slice(0, DEFAULT_VISIBLE_AUTHOR_CANDIDATES)
        : matchedAuthorCandidates,
    [canCollapseAuthors, matchedAuthorCandidates, showAllAuthors],
  );

  const toggleAuthor = useCallback(
    (rawAuthor: string) => {
      const trimmed = rawAuthor.trim();
      if (!trimmed) return;
      const key = normalize(trimmed);
      const exists = selectedAuthorKeySet.has(key);
      const next = exists ? selectedAuthors.filter((entry) => normalize(entry) !== key) : [...selectedAuthors, trimmed];
      onRegisterTargetAuthorsChange(next);
      if (isFilteringAuthors) {
        setAuthorQuery('');
        setHighlightedIndex(-1);
        requestAnimationFrame(() => authorInputRef.current?.focus());
      }
    },
    [isFilteringAuthors, onRegisterTargetAuthorsChange, selectedAuthorKeySet, selectedAuthors],
  );

  const addAuthorFromInput = useCallback(
    (rawInput: string) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return;
      const key = normalize(trimmed);
      if (!selectedAuthorKeySet.has(key)) {
        onRegisterTargetAuthorsChange([...selectedAuthors, trimmed]);
      }
      setAuthorQuery('');
      setHighlightedIndex(-1);
    },
    [onRegisterTargetAuthorsChange, selectedAuthorKeySet, selectedAuthors],
  );

  const removeAuthor = useCallback(
    (target: string) => {
      const key = normalize(target);
      onRegisterTargetAuthorsChange(selectedAuthors.filter((entry) => normalize(entry) !== key));
    },
    [onRegisterTargetAuthorsChange, selectedAuthors],
  );

  const handleAuthorInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (isFilteringAuthors && visibleAuthorCandidates.length > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev + 1) % visibleAuthorCandidates.length);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev <= 0 ? visibleAuthorCandidates.length - 1 : prev - 1));
          return;
        }
      }
      if (event.key === 'Escape') {
        if (highlightedIndex >= 0) {
          event.preventDefault();
          setHighlightedIndex(-1);
        } else if (authorQuery) {
          event.preventDefault();
          setAuthorQuery('');
        }
        return;
      }
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (isFilteringAuthors && highlightedIndex >= 0 && highlightedIndex < visibleAuthorCandidates.length) {
        toggleAuthor(visibleAuthorCandidates[highlightedIndex].value);
        return;
      }
      addAuthorFromInput(authorQuery);
    },
    [addAuthorFromInput, authorQuery, highlightedIndex, isFilteringAuthors, toggleAuthor, visibleAuthorCandidates],
  );

  const options: Array<{ value: RegisterTagSuggestionsPosition; label: string; icon: typeof ArrowUp }> = [
    { value: 'top', label: t('extension.register.tagSuggestionsPosition.top'), icon: ArrowUp },
    { value: 'bottom', label: t('extension.register.tagSuggestionsPosition.bottom'), icon: ArrowDown },
  ];

  return (
    <CollapsibleSection
      storageKey="extensions:section:register"
      icon={PlusCircle}
      title={t('extension.register.title')}
    >
      <div className="p-6 space-y-6">
        <p className={text.mutedXs}>{t('extension.register.description')}</p>

        <SettingToggleRow
          title={t('extension.register.showPendingPreviewInHome.title')}
          description={t('extension.register.showPendingPreviewInHome.description')}
          checked={extension.registerShowPendingPreviewInHome}
          onToggle={() => onToggleRegisterShowPendingPreviewInHome(!extension.registerShowPendingPreviewInHome)}
        />

        <div className={cn(surface.sectionTopBorder, layout.rowBetweenWrapGap3, 'items-start pt-5 sm:items-center')}>
          <div className="flex-1 space-y-0.5">
            <div className="text-sm font-medium">{t('extension.register.tagSuggestionsPosition.title')}</div>
            <div className={text.mutedXs}>{t('extension.register.tagSuggestionsPosition.description')}</div>
          </div>
          <div
            role="radiogroup"
            aria-label={t('extension.register.tagSuggestionsPosition.title')}
            className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-700 dark:bg-slate-800/80"
          >
            {options.map((option) => {
              const Icon = option.icon;
              const selected = currentPosition === option.value;
              return (
                <Button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  variant="plain"
                  size="none"
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                    selected
                      ? 'bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100',
                  )}
                  onClick={() => {
                    if (!selected) {
                      onRegisterTagSuggestionsPositionChange(option.value);
                    }
                  }}
                >
                  <Icon size={14} />
                  <span>{option.label}</span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className={cn(surface.sectionTopBorder, 'space-y-3 pt-5')}>
          <div className={layout.rowBetweenWrapGap2}>
            <div className="space-y-0.5">
              <div className="text-sm font-medium">{t('extension.register.targetAuthors.title')}</div>
              <div className={text.mutedXs}>{t('extension.register.targetAuthors.description')}</div>
            </div>
            {selectedAuthors.length > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                className="shrink-0 cursor-pointer"
                onClick={() => onRegisterTargetAuthorsChange([])}
              >
                {t('extension.register.targetAuthors.clearAll')}
              </Button>
            ) : null}
          </div>

          <div
            className={cn(
              surface.panelLg,
              'flex min-h-[42px] flex-wrap items-center gap-2 p-1.5 shadow-sm transition focus-within:ring-2 focus-within:ring-blue-500',
            )}
          >
            {selectedAuthors.map((author) => (
              <span
                key={author}
                className={cn(
                  layout.inlineGap1,
                  'rounded-md bg-blue-50 px-2 py-1 text-sm font-medium text-blue-700 ring-1 ring-blue-200 dark:bg-blue-900/30 dark:text-blue-200 dark:ring-blue-800/70',
                )}
              >
                <span className="max-w-[180px] truncate">{author}</span>
                <Button
                  variant="plain"
                  size="iconXs"
                  radius="full"
                  type="button"
                  className="ml-0.5 cursor-pointer text-blue-500 transition-colors hover:bg-blue-100 hover:text-blue-700 dark:text-blue-300 dark:hover:bg-blue-800/60 dark:hover:text-blue-100"
                  onClick={() => removeAuthor(author)}
                  aria-label={t('extension.register.targetAuthors.removeAria', { author })}
                >
                  <X size={12} />
                </Button>
              </span>
            ))}
            <div className="relative flex min-w-[160px] flex-1 items-center">
              <Search size={14} className="pointer-events-none absolute left-2 text-slate-400" aria-hidden="true" />
              <input
                ref={authorInputRef}
                type="text"
                value={authorQuery}
                onChange={(event) => {
                  setAuthorQuery(event.target.value);
                  setHighlightedIndex(-1);
                }}
                onKeyDown={handleAuthorInputKeyDown}
                placeholder={t('extension.register.targetAuthors.searchPlaceholder')}
                aria-label={t('extension.register.targetAuthors.title')}
                className="w-full rounded-md border-0 bg-transparent py-1 pl-7 pr-2 text-sm text-slate-900 shadow-none placeholder:text-slate-400 focus:outline-none focus:ring-0 dark:text-slate-100"
              />
            </div>
          </div>

          {registerAuthorCandidates.length > 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white/70 p-3 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    {t('extension.register.targetAuthors.candidatesLabel')}
                  </span>
                  {isFilteringAuthors ? (
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                      {t('extension.register.targetAuthors.matchedCount', {
                        query: authorQuery.trim(),
                        matched: matchedAuthorCandidates.length,
                        total: registerAuthorCandidates.length,
                      })}
                    </span>
                  ) : registerAuthorCandidates.length > DEFAULT_VISIBLE_AUTHOR_CANDIDATES ? (
                    <span className="text-[11px] text-slate-400 dark:text-slate-500">
                      {showAllAuthors
                        ? t('extension.register.targetAuthors.showingAll', { total: registerAuthorCandidates.length })
                        : t('extension.register.targetAuthors.showingPopular', {
                            shown: visibleAuthorCandidates.length,
                            total: registerAuthorCandidates.length,
                          })}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5">
                  {isFilteringAuthors ? (
                    <Button
                      variant="plain"
                      size="none"
                      type="button"
                      className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      onClick={() => {
                        setAuthorQuery('');
                        setHighlightedIndex(-1);
                        authorInputRef.current?.focus();
                      }}
                    >
                      {t('extension.register.targetAuthors.clearSearch')}
                    </Button>
                  ) : null}
                  {canCollapseAuthors ? (
                    <Button
                      variant="plain"
                      size="none"
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                      onClick={() => setShowAllAuthors((prev) => !prev)}
                    >
                      {showAllAuthors ? (
                        <>
                          <span>{t('extension.register.targetAuthors.collapse')}</span>
                          <ChevronUp size={12} />
                        </>
                      ) : (
                        <>
                          <span>
                            {t('extension.register.targetAuthors.showAll', { total: registerAuthorCandidates.length })}
                          </span>
                          <ChevronDown size={12} />
                        </>
                      )}
                    </Button>
                  ) : null}
                </div>
              </div>

              {visibleAuthorCandidates.length > 0 ? (
                <div
                  className={cn(
                    'mt-2 flex flex-wrap gap-1.5',
                    (showAllAuthors || isFilteringAuthors) && 'custom-scrollbar max-h-48 overflow-y-auto pr-1',
                  )}
                >
                  {visibleAuthorCandidates.map((option, index) => {
                    const isSelected = selectedAuthorKeySet.has(normalize(option.value));
                    const isHighlighted = isFilteringAuthors && index === highlightedIndex;
                    return (
                      <Button
                        key={option.value}
                        variant="plain"
                        size="none"
                        type="button"
                        className={cn(
                          layout.inlineGap1,
                          'max-w-full cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium transition-all',
                          isSelected
                            ? 'bg-blue-100 text-blue-700 ring-1 ring-blue-500/30 dark:bg-blue-900/40 dark:text-blue-300 dark:ring-blue-500/50'
                            : 'bg-slate-50 text-slate-700 ring-1 ring-slate-200 hover:bg-blue-50 hover:text-blue-700 hover:ring-blue-300 dark:bg-slate-800/80 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-blue-950/50 dark:hover:text-blue-300 dark:hover:ring-blue-700',
                          isHighlighted && 'ring-2 ring-blue-500 dark:ring-blue-400',
                        )}
                        onClick={() => toggleAuthor(option.value)}
                      >
                        <span className="truncate">{option.label}</span>
                        <span className="shrink-0 text-[10px] opacity-70">{option.count}</span>
                        {isSelected ? <Check size={12} className="shrink-0" /> : null}
                      </Button>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
                  {t('extension.register.targetAuthors.noMatches', { query: authorQuery.trim() })}
                </p>
              )}
            </div>
          ) : null}
        </div>

        <div className={cn(surface.sectionTopBorder, 'pt-5')}>
          <SettingToggleRow
            title={t('extension.register.showOtherPackages.title')}
            description={t('extension.register.showOtherPackages.description')}
            checked={extension.registerShowOtherPackages}
            onToggle={() => onToggleRegisterShowOtherPackages(!extension.registerShowOtherPackages)}
          />
        </div>
      </div>
    </CollapsibleSection>
  );
}
