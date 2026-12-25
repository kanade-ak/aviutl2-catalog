import { memo, useMemo } from 'react';
import { splitTextWithHighlights, type HighlightRange } from '@/utils/searchHighlight';
import { cn } from '@/lib/cn';

interface HighlightedTextProps {
  text: string;
  ranges?: readonly HighlightRange[];
  exactClassName?: string;
  fuzzyClassName?: string;
}

const DEFAULT_EXACT_CLASS = 'rounded-[3px] bg-amber-200/85 text-inherit dark:bg-amber-400/30 dark:text-amber-100';

const DEFAULT_FUZZY_CLASS =
  'bg-transparent text-inherit underline decoration-amber-500/60 decoration-dotted decoration-[1.5px] underline-offset-[3px] dark:decoration-amber-300/65';

const HighlightedText = memo(function HighlightedText({
  text,
  ranges,
  exactClassName,
  fuzzyClassName,
}: HighlightedTextProps) {
  const segments = useMemo(
    () => (ranges && ranges.length > 0 ? splitTextWithHighlights(text, ranges) : null),
    [ranges, text],
  );

  if (!segments) {
    return <>{text}</>;
  }

  let offset = 0;
  return (
    <>
      {segments.map((segment) => {
        const key = `${offset}-${segment.kind}`;
        offset += segment.text.length;
        if (segment.kind === 'plain') {
          return <span key={key}>{segment.text}</span>;
        }
        return (
          <mark
            key={key}
            data-highlight-kind={segment.kind}
            className={cn(
              segment.kind === 'exact'
                ? (exactClassName ?? DEFAULT_EXACT_CLASS)
                : (fuzzyClassName ?? DEFAULT_FUZZY_CLASS),
            )}
          >
            {segment.text}
          </mark>
        );
      })}
    </>
  );
});

export default HighlightedText;
