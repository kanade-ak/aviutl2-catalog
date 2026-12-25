import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import { Check, ChevronDown, ChevronUp, X } from 'lucide-react';
import { normalizeArrayText } from '../../model/helpers';
import { cn } from '@/lib/cn';
import { normalize } from '@/utils/text';
import { layout, surface, text } from '@/components/ui/_styles';

interface SelectableChipInputProps {
  label: string;
  inputId: string;
  inputName: string;
  values: string[];
  suggestions?: string[];
  suggestionsLabel?: string;
  onChange?: (next: string[]) => void;
  inputAriaLabel?: string;
  placeholder?: string;
  required?: boolean;
  multiple?: boolean;
  commitOnBlur?: boolean;
  helperText?: string;
  filterSuggestions?: boolean;
  defaultVisibleCount?: number;
  suggestionsPosition?: 'top' | 'bottom';
}

function areSameValues(a: string[], b: string[]) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function extractActiveToken(rawInput: string): string {
  const parts = String(rawInput || '').split(/[,、]/);
  return (parts.at(-1) ?? '').trim();
}

function extractLeadingTokens(rawInput: string): string[] {
  const parts = String(rawInput || '').split(/[,、]/);
  if (parts.length <= 1) return [];
  return parts
    .slice(0, -1)
    .map((part) => part.trim())
    .filter(Boolean);
}

const SelectableChipInput = memo(function SelectableChipInput({
  label,
  inputId,
  inputName,
  values,
  suggestions = [],
  suggestionsLabel,
  onChange,
  inputAriaLabel,
  placeholder,
  required = false,
  multiple = true,
  commitOnBlur = false,
  helperText,
  filterSuggestions = false,
  defaultVisibleCount,
  suggestionsPosition = 'bottom',
}: SelectableChipInputProps) {
  const { t } = useTranslation('register');
  const [selectedValues, setSelectedValues] = useState(() => normalizeArrayText(values));
  const [inputValue, setInputValue] = useState('');
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const normalized = normalizeArrayText(values);
    setSelectedValues(normalized);
    setInputValue('');
    setHighlightedIndex(-1);
  }, [values]);

  const activeToken = useMemo(
    () => (filterSuggestions ? extractActiveToken(inputValue) : ''),
    [filterSuggestions, inputValue],
  );
  const normalizedQuery = useMemo(() => normalize(activeToken), [activeToken]);
  const isFiltering = filterSuggestions && normalizedQuery.length > 0;

  const matchedSuggestions = useMemo(() => {
    if (!isFiltering) return suggestions;
    const exact: string[] = [];
    const prefix: string[] = [];
    const partial: string[] = [];
    for (const suggestion of suggestions) {
      const normalizedItem = normalize(suggestion);
      if (!normalizedItem.includes(normalizedQuery)) continue;
      if (normalizedItem === normalizedQuery) {
        exact.push(suggestion);
      } else if (normalizedItem.startsWith(normalizedQuery)) {
        prefix.push(suggestion);
      } else {
        partial.push(suggestion);
      }
    }
    return [...exact, ...prefix, ...partial];
  }, [isFiltering, normalizedQuery, suggestions]);

  const canCollapse = Boolean(
    defaultVisibleCount && defaultVisibleCount > 0 && !isFiltering && matchedSuggestions.length > defaultVisibleCount,
  );

  const visibleSuggestions = useMemo(() => {
    if (canCollapse && !showAllSuggestions && defaultVisibleCount) {
      return matchedSuggestions.slice(0, defaultVisibleCount);
    }
    return matchedSuggestions;
  }, [canCollapse, defaultVisibleCount, matchedSuggestions, showAllSuggestions]);

  const emitChange = useCallback(
    (next: string[]) => {
      const normalized = normalizeArrayText(next);
      setSelectedValues(normalized);
      onChange?.(normalized);
    },
    [onChange],
  );

  const handleAddFromInput = useCallback(
    (rawText: string) => {
      const parts = String(rawText || '')
        .split(/[,、]/)
        .map((value) => value.trim())
        .filter(Boolean);
      if (!parts.length) {
        setInputValue('');
        setHighlightedIndex(-1);
        return;
      }

      const next = multiple
        ? [...selectedValues, ...parts.filter((value) => !selectedValues.includes(value))]
        : [parts[0]];

      if (!areSameValues(selectedValues, next)) {
        emitChange(next);
      }
      setInputValue('');
      setHighlightedIndex(-1);
    },
    [emitChange, multiple, selectedValues],
  );

  const handleToggleSuggestion = useCallback(
    (value: string) => {
      if (multiple) {
        const leadingTokens = isFiltering ? extractLeadingTokens(inputValue) : [];
        const baseSelected =
          leadingTokens.length > 0
            ? [...selectedValues, ...leadingTokens.filter((token) => !selectedValues.includes(token))]
            : selectedValues;
        const next = baseSelected.includes(value)
          ? baseSelected.filter((entry) => entry !== value)
          : [...baseSelected, value];
        emitChange(next);
        if (isFiltering) {
          setInputValue('');
          setHighlightedIndex(-1);
          requestAnimationFrame(() => inputRef.current?.focus());
        }
        return;
      }

      const next = selectedValues[0] === value ? [] : [value];
      emitChange(next);
      setInputValue('');
      setHighlightedIndex(-1);
    },
    [emitChange, inputValue, isFiltering, multiple, selectedValues],
  );

  const handleRemoveValue = useCallback(
    (value: string) => {
      emitChange(selectedValues.filter((entry) => entry !== value));
    },
    [emitChange, selectedValues],
  );

  const handleInputChange = useCallback((nextValue: string) => {
    setInputValue(nextValue);
    setHighlightedIndex(-1);
  }, []);

  const handleInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      // 日本語 IME の変換確定 Enter で途中入力が確定されないようにガード
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;

      if (isFiltering && visibleSuggestions.length > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev + 1) % visibleSuggestions.length);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev <= 0 ? visibleSuggestions.length - 1 : prev - 1));
          return;
        }
      }

      if (event.key === 'Escape' && filterSuggestions) {
        if (highlightedIndex >= 0) {
          event.preventDefault();
          setHighlightedIndex(-1);
        } else if (inputValue) {
          event.preventDefault();
          setInputValue('');
        }
        return;
      }

      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (isFiltering && highlightedIndex >= 0 && highlightedIndex < visibleSuggestions.length) {
        handleToggleSuggestion(visibleSuggestions[highlightedIndex]);
        return;
      }
      handleAddFromInput(inputValue);
    },
    [
      filterSuggestions,
      handleAddFromInput,
      handleToggleSuggestion,
      highlightedIndex,
      inputValue,
      isFiltering,
      visibleSuggestions,
    ],
  );

  const handleInputBlur = useCallback(() => {
    if (!commitOnBlur || !inputValue.trim()) return;
    handleAddFromInput(inputValue);
  }, [commitOnBlur, handleAddFromInput, inputValue]);

  const inputPlaceholder =
    selectedValues.length === 0 ? placeholder : filterSuggestions ? '続けて入力して絞り込み...' : '';

  const suggestionsPanel =
    suggestions.length > 0 ? (
      <div className="rounded-xl border border-dashed border-slate-200 bg-white/70 p-3 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">{suggestionsLabel}</span>
            {isFiltering ? (
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                「{activeToken}」に一致: {matchedSuggestions.length} / {suggestions.length}件
              </span>
            ) : defaultVisibleCount && suggestions.length > defaultVisibleCount ? (
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                {showAllSuggestions
                  ? `全 ${suggestions.length}件（使用頻度順）`
                  : `よく使う ${visibleSuggestions.length} / 全 ${suggestions.length}件`}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5">
            {isFiltering ? (
              <Button
                variant="plain"
                size="none"
                type="button"
                className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                onClick={() => {
                  setInputValue('');
                  setHighlightedIndex(-1);
                  inputRef.current?.focus();
                }}
              >
                絞り込み解除
              </Button>
            ) : null}
            {canCollapse ? (
              <Button
                variant="plain"
                size="none"
                type="button"
                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                onClick={() => setShowAllSuggestions((prev) => !prev)}
              >
                {showAllSuggestions ? (
                  <>
                    <span>折りたたむ</span>
                    <ChevronUp size={12} />
                  </>
                ) : (
                  <>
                    <span>すべて表示 ({suggestions.length})</span>
                    <ChevronDown size={12} />
                  </>
                )}
              </Button>
            ) : null}
          </div>
        </div>
        {visibleSuggestions.length > 0 ? (
          <div
            className={cn(
              'mt-2 flex flex-wrap gap-2',
              (showAllSuggestions || isFiltering) && 'max-h-48 overflow-y-auto pr-1',
            )}
          >
            {visibleSuggestions.map((value, index) => {
              const isSelected = selectedValues.includes(value);
              const isHighlighted = isFiltering && index === highlightedIndex;
              return (
                <Button
                  variant="plain"
                  size="none"
                  type="button"
                  key={value}
                  className={cn(
                    layout.inlineGap1,
                    'cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium transition-all',
                    isSelected
                      ? 'bg-blue-100 text-blue-700 ring-1 ring-blue-500/20 dark:bg-blue-900/30 dark:text-blue-300 dark:ring-blue-500/40'
                      : 'bg-slate-50 text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 hover:text-slate-900 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-700/80 dark:hover:text-slate-100',
                    isHighlighted && 'ring-2 ring-blue-500 dark:ring-blue-400',
                  )}
                  onMouseDown={commitOnBlur ? (event) => event.preventDefault() : undefined}
                  onClick={() => handleToggleSuggestion(value)}
                >
                  <span>{value}</span>
                  {isSelected ? <Check size={12} /> : null}
                </Button>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
            「{activeToken}」に一致する既存タグはありません（Enter で新規タグとして追加できます）
          </p>
        )}
      </div>
    ) : null;

  return (
    <div className="space-y-2">
      <label className={text.labelSm} htmlFor={inputId}>
        {label}
        {required ? <span className="text-red-500"> *</span> : null}
      </label>
      {helperText ? <p className={text.mutedXs}>{helperText}</p> : null}
      {suggestionsPosition === 'top' ? suggestionsPanel : null}
      <div
        className={cn(
          surface.panelLg,
          'flex min-h-[42px] flex-wrap items-center gap-2 p-1.5 shadow-sm transition focus-within:ring-2 focus-within:ring-blue-500',
        )}
      >
        {selectedValues.map((value) => (
          <span
            key={value}
            className={cn(
              layout.inlineGap1,
              'animate-in fade-in zoom-in duration-200 rounded-md bg-slate-100 px-2 py-1 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-200/70 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600/80',
            )}
          >
            <span className="max-w-[160px] truncate">{value}</span>
            <Button
              variant="plain"
              size="iconXs"
              radius="full"
              type="button"
              className="ml-0.5 cursor-pointer text-slate-400 transition-colors hover:bg-slate-300/70 hover:text-slate-700 dark:hover:bg-slate-500/70 dark:hover:text-slate-100"
              onClick={(event) => {
                event.stopPropagation();
                handleRemoveValue(value);
              }}
              aria-label={t('actions.removeValue', { value })}
            >
              <X size={12} />
            </Button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={inputId}
          name={inputName}
          className="min-w-[140px] flex-1 rounded-md border-0 bg-white p-1 text-sm text-slate-900 shadow-none placeholder:text-slate-400 focus:outline-none focus:ring-0 dark:bg-slate-800 dark:text-slate-100"
          value={inputValue}
          onChange={(event) => handleInputChange(event.target.value)}
          onKeyDown={handleInputKeyDown}
          onBlur={handleInputBlur}
          aria-label={inputAriaLabel || t('actions.inputValue', { label })}
          placeholder={inputPlaceholder}
          required={required && selectedValues.length === 0}
        />
      </div>
      {suggestionsPosition !== 'top' ? suggestionsPanel : null}
    </div>
  );
});

export default SelectableChipInput;
