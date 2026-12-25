import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import {
  applySearchSuggestion,
  formatSearchOperatorToken,
  getActiveSearchToken,
  type SearchSuggestibleOperator,
} from '@/utils/query';
import { filterSearchOperatorNames, filterSearchValueSuggestions } from '../../../model/searchSuggestions';
import type { HomeSearchBarProps } from '../../types';

const DEFAULT_VISIBLE_VALUE_COUNT = 16;

export default function HomeSearchBar({
  searchQuery,
  searchOperatorSuggestions,
  showSearchOperatorSuggestions = true,
  onSearchQueryChange,
  catalogStatus,
  catalogRefreshBusy,
  onRefreshCatalog,
}: HomeSearchBarProps) {
  const { t } = useTranslation('home');
  const suggestionPanelId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);
  const [cursorPos, setCursorPos] = useState(searchQuery.length);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [showAllValues, setShowAllValues] = useState(false);

  const operatorLabels = useMemo<Record<SearchSuggestibleOperator, string>>(
    () => ({
      author: t('searchSuggestions.operators.author'),
      tag: t('searchSuggestions.operators.tag'),
      type: t('searchSuggestions.operators.type'),
      license: t('searchSuggestions.operators.license'),
      source: t('searchSuggestions.operators.source'),
      id: t('searchSuggestions.operators.id'),
    }),
    [t],
  );

  const activeToken = useMemo(() => getActiveSearchToken(searchQuery, cursorPos), [cursorPos, searchQuery]);

  const isValueMode = Boolean(activeToken.hasColon && activeToken.field);

  const operatorCandidates = useMemo(() => {
    if (isValueMode) return [];
    // 引用符内やURL入力中は演算子候補を出さない
    if (activeToken.raw.startsWith('"') || activeToken.raw.includes('://')) return [];
    return filterSearchOperatorNames(activeToken.rawField, operatorLabels);
  }, [activeToken.raw, activeToken.rawField, isValueMode, operatorLabels]);

  const allValueCandidates = useMemo(() => {
    if (!isValueMode || !activeToken.field) return [];
    return searchOperatorSuggestions[activeToken.field] ?? [];
  }, [activeToken.field, isValueMode, searchOperatorSuggestions]);

  const matchedValueCandidates = useMemo(() => {
    if (!isValueMode) return [];
    return filterSearchValueSuggestions(allValueCandidates, activeToken.value);
  }, [activeToken.value, allValueCandidates, isValueMode]);

  const isFilteringValues = isValueMode && activeToken.value.trim().length > 0;
  const canCollapseValues =
    isValueMode && !isFilteringValues && matchedValueCandidates.length > DEFAULT_VISIBLE_VALUE_COUNT;
  const visibleValueCandidates = useMemo(() => {
    if (!isValueMode) return [];
    if (canCollapseValues && !showAllValues) {
      return matchedValueCandidates.slice(0, DEFAULT_VISIBLE_VALUE_COUNT);
    }
    return matchedValueCandidates;
  }, [canCollapseValues, isValueMode, matchedValueCandidates, showAllValues]);

  const showSuggestions =
    showSearchOperatorSuggestions && isFocused && !isDismissed && (isValueMode || operatorCandidates.length > 0);
  const activeOptionCount = isValueMode ? visibleValueCandidates.length : operatorCandidates.length;

  useEffect(() => {
    if (!showSuggestions) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current?.contains(event.target as Node | null)) return;
      setIsFocused(false);
      setHighlightedIndex(-1);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [showSuggestions]);

  const commitReplacement = useCallback(
    (replacement: string, appendSpace: boolean) => {
      const { nextQuery, nextCursorPos } = applySearchSuggestion(searchQuery, activeToken, replacement, appendSpace);
      onSearchQueryChange(nextQuery);
      setCursorPos(nextCursorPos);
      setHighlightedIndex(-1);
      setIsDismissed(false);
      setShowAllValues(false);
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        input.setSelectionRange(nextCursorPos, nextCursorPos);
      });
    },
    [activeToken, onSearchQueryChange, searchQuery],
  );

  const handleSelectOperator = useCallback(
    (operator: SearchSuggestibleOperator) => {
      const prefix = `${activeToken.negated ? '-' : ''}${operator}:`;
      commitReplacement(prefix, false);
    },
    [activeToken.negated, commitReplacement],
  );

  const handleSelectValue = useCallback(
    (value: string) => {
      if (!activeToken.field) return;
      const formatted = formatSearchOperatorToken(activeToken.field, value, activeToken.negated);
      commitReplacement(formatted, true);
    },
    [activeToken.field, activeToken.negated, commitReplacement],
  );

  const syncCursorFromInput = useCallback(() => {
    const pos = inputRef.current?.selectionStart;
    if (typeof pos === 'number') {
      setCursorPos(pos);
    }
  }, []);

  const handleInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      // 日本語 IME の変換確定 Enter で候補が誤確定されないようにガード
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;

      if (showSuggestions && activeOptionCount > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev + 1) % activeOptionCount);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev <= 0 ? activeOptionCount - 1 : prev - 1));
          return;
        }
        if (event.key === 'Tab' && (highlightedIndex >= 0 || isValueMode || activeToken.rawField.length > 0)) {
          event.preventDefault();
          const targetIdx = highlightedIndex >= 0 && highlightedIndex < activeOptionCount ? highlightedIndex : 0;
          if (isValueMode) {
            handleSelectValue(visibleValueCandidates[targetIdx].value);
          } else {
            handleSelectOperator(operatorCandidates[targetIdx]);
          }
          return;
        }
        if (event.key === 'Enter' && highlightedIndex >= 0 && highlightedIndex < activeOptionCount) {
          event.preventDefault();
          if (isValueMode) {
            handleSelectValue(visibleValueCandidates[highlightedIndex].value);
          } else {
            handleSelectOperator(operatorCandidates[highlightedIndex]);
          }
          return;
        }
      }

      if (event.key === 'Escape' && showSuggestions) {
        event.preventDefault();
        setIsDismissed(true);
        setHighlightedIndex(-1);
      }
    },
    [
      activeOptionCount,
      activeToken.rawField.length,
      handleSelectOperator,
      handleSelectValue,
      highlightedIndex,
      isValueMode,
      operatorCandidates,
      showSuggestions,
      visibleValueCandidates,
    ],
  );

  return (
    <div className="min-w-[8rem] max-w-2xl flex-1">
      <div className="flex items-center gap-2">
        <div ref={containerRef} className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            aria-expanded={showSuggestions}
            aria-controls={showSuggestions ? suggestionPanelId : undefined}
            aria-autocomplete="list"
            className="w-full rounded-lg border border-slate-200/80 bg-white/95 py-2 pl-10 pr-10 text-sm text-slate-900 shadow-sm outline-none transition-all placeholder-slate-500 focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400"
            value={searchQuery}
            onFocus={(event) => {
              setIsFocused(true);
              setIsDismissed(false);
              setCursorPos(event.currentTarget.selectionStart ?? event.currentTarget.value.length);
            }}
            onBlur={(event) => {
              if (containerRef.current?.contains(event.relatedTarget as Node | null)) return;
              setIsFocused(false);
              setHighlightedIndex(-1);
            }}
            onClick={() => {
              setIsDismissed(false);
              syncCursorFromInput();
            }}
            onKeyUp={syncCursorFromInput}
            onChange={(event) => {
              const next = event.target.value;
              onSearchQueryChange(next);
              setCursorPos(event.target.selectionStart ?? next.length);
              setHighlightedIndex(-1);
              setIsDismissed(false);
              setShowAllValues(false);
            }}
            onKeyDown={handleInputKeyDown}
          />
          {searchQuery ? (
            <button
              onClick={() => {
                onSearchQueryChange('');
                setCursorPos(0);
                setHighlightedIndex(-1);
                setShowAllValues(false);
                inputRef.current?.focus();
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-400 transition-colors hover:bg-slate-200 hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-200"
              type="button"
              aria-label={t('clearSearch')}
            >
              <X size={14} />
            </button>
          ) : null}

          {showSuggestions ? (
            <div
              id={suggestionPanelId}
              tabIndex={-1}
              className="absolute left-0 right-0 top-full z-40 mt-1.5 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-xl backdrop-blur-sm focus:outline-none dark:border-slate-700 dark:bg-slate-900/95"
            >
              {isValueMode && activeToken.field ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                        {activeToken.negated ? `-${activeToken.field}:` : `${activeToken.field}:`}
                      </span>
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {operatorLabels[activeToken.field]}
                      </span>
                      {isFilteringValues ? (
                        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                          {t('searchSuggestions.matchedCount', {
                            query: activeToken.value,
                            matched: matchedValueCandidates.length,
                            total: allValueCandidates.length,
                          })}
                        </span>
                      ) : allValueCandidates.length > DEFAULT_VISIBLE_VALUE_COUNT ? (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">
                          {showAllValues
                            ? t('searchSuggestions.showingAll', { total: allValueCandidates.length })
                            : t('searchSuggestions.showingPopular', {
                                shown: visibleValueCandidates.length,
                                total: allValueCandidates.length,
                              })}
                        </span>
                      ) : null}
                    </div>
                    {canCollapseValues ? (
                      <Button
                        variant="plain"
                        size="none"
                        type="button"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setShowAllValues((prev) => !prev)}
                      >
                        {showAllValues ? (
                          <>
                            <span>{t('searchSuggestions.collapse')}</span>
                            <ChevronUp size={12} />
                          </>
                        ) : (
                          <>
                            <span>{t('searchSuggestions.showAll', { total: matchedValueCandidates.length })}</span>
                            <ChevronDown size={12} />
                          </>
                        )}
                      </Button>
                    ) : null}
                  </div>

                  {visibleValueCandidates.length > 0 ? (
                    <div className="custom-scrollbar mt-2 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto pr-1">
                      {visibleValueCandidates.map((option, index) => {
                        const isHighlighted = index === highlightedIndex;
                        return (
                          <Button
                            key={`${activeToken.field}:${option.value}`}
                            variant="plain"
                            size="none"
                            type="button"
                            className={cn(
                              'inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200 transition-all hover:bg-blue-50 hover:text-blue-700 hover:ring-blue-300 dark:bg-slate-800/80 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-blue-950/50 dark:hover:text-blue-300 dark:hover:ring-blue-700',
                              isHighlighted &&
                                'bg-blue-50 text-blue-700 ring-2 ring-blue-500 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-400',
                            )}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => handleSelectValue(option.value)}
                          >
                            <span className="truncate">{option.label}</span>
                            {option.secondaryLabel ? (
                              <span className="truncate text-[11px] text-slate-400 dark:text-slate-500">
                                {option.secondaryLabel}
                              </span>
                            ) : null}
                            {activeToken.field !== 'id' ? (
                              <span className="shrink-0 text-[10px] text-slate-400 dark:text-slate-500">
                                {option.count}
                              </span>
                            ) : null}
                          </Button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
                      {t('searchSuggestions.noMatches', { query: activeToken.value })}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      {t('searchSuggestions.title')}
                    </span>
                    {activeToken.negated ? (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:bg-red-950/40 dark:text-red-300">
                        {t('searchSuggestions.negatedHint')}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {operatorCandidates.map((operator, index) => {
                      const isHighlighted = index === highlightedIndex;
                      const displayPrefix = `${activeToken.negated ? '-' : ''}${operator}:`;
                      return (
                        <Button
                          key={operator}
                          variant="plain"
                          size="none"
                          type="button"
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200 transition-all hover:bg-blue-50 hover:text-blue-700 hover:ring-blue-300 dark:bg-slate-800/80 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-blue-950/50 dark:hover:text-blue-300 dark:hover:ring-blue-700',
                            isHighlighted &&
                              'bg-blue-50 text-blue-700 ring-2 ring-blue-500 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-400',
                          )}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => handleSelectOperator(operator)}
                        >
                          <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                            {displayPrefix}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">{operatorLabels[operator]}</span>
                        </Button>
                      );
                    })}
                  </div>
                  <p className="mt-2.5 border-t border-slate-100 pt-2 text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
                    {t('searchSuggestions.syntaxHint')}
                  </p>
                </>
              )}
            </div>
          ) : null}
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={onRefreshCatalog}
          disabled={catalogRefreshBusy}
          aria-label={t('refreshCatalog')}
        >
          <RefreshCw size={14} className={catalogRefreshBusy ? 'animate-spin' : ''} />
          {catalogRefreshBusy ? t('refreshingCatalog') : t('refreshCatalog')}
        </Button>
      </div>
      {catalogStatus ? (
        <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{catalogStatus}</p>
      ) : null}
    </div>
  );
}
