import { useRef, useEffect, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CarouselImage } from '../../model/types';
import { cn } from '@/lib/cn';
import { layout } from '@/components/ui/_styles';

interface ImageCarouselProps {
  images?: CarouselImage[];
}

export default function ImageCarousel({ images = [] }: ImageCarouselProps) {
  const { t } = useTranslation('package');
  const ref = useRef<HTMLDivElement | null>(null);
  const [index, setIndex] = useState(0);

  // 画像配列の変更/縮小時に index を即座に範囲内へクランプする
  useEffect(() => {
    setIndex((prev) => {
      if (images.length < 1) return 0;
      const clamped = Math.min(Math.max(prev, 0), images.length - 1);
      if (clamped !== prev) {
        const el = ref.current;
        const target = el?.children[clamped] as HTMLElement | undefined;
        if (el && target) {
          el.scrollTo({ left: target.offsetLeft, behavior: 'auto' });
        }
      }
      return clamped;
    });
  }, [images.length]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      if (images.length < 1) {
        setIndex(0);
        return;
      }
      // gap を含む実際のスライド位置から最も近いスライドを算出する
      let closestIdx = 0;
      let minDistance = Number.POSITIVE_INFINITY;
      const count = Math.min(el.children.length, images.length);
      for (let i = 0; i < count; i += 1) {
        const child = el.children[i] as HTMLElement | undefined;
        if (!child) continue;
        const distance = Math.abs(child.offsetLeft - el.scrollLeft);
        if (distance < minDistance) {
          minDistance = distance;
          closestIdx = i;
        }
      }
      setIndex(closestIdx);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [images.length]);

  function scrollTo(i: number) {
    const el = ref.current;
    if (!el || images.length < 1) return;
    const clamped = Math.min(Math.max(i, 0), images.length - 1);
    const target = el.children[clamped] as HTMLElement | undefined;
    if (target) {
      el.scrollTo({ left: target.offsetLeft, behavior: 'smooth' });
    } else {
      el.scrollTo({ left: clamped * el.clientWidth, behavior: 'smooth' });
    }
    setIndex(clamped);
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowRight') scrollTo(Math.min(index + 1, images.length - 1));
    if (e.key === 'ArrowLeft') scrollTo(Math.max(index - 1, 0));
  }

  if (!images.length) return null;
  const hasPrev = index > 0;
  const hasNext = index < images.length - 1;

  return (
    <div
      className="relative"
      onKeyDown={onKey}
      tabIndex={0}
      role="region"
      aria-label={t('carousel.region')}
      aria-roledescription="carousel"
    >
      <div className="flex overflow-x-auto scroll-smooth snap-x snap-mandatory gap-4" ref={ref}>
        {images.map((img, i) => (
          <img
            key={i}
            src={img.src}
            alt={img.alt || ''}
            className="w-full flex-none snap-center rounded-2xl border border-slate-200 dark:border-slate-800 object-contain"
          />
        ))}
      </div>
      {hasPrev && (
        <button
          className="absolute left-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-white/80 text-slate-700 shadow-md hover:bg-white dark:bg-slate-900/80 dark:text-slate-100"
          onClick={() => scrollTo(index - 1)}
          aria-label={t('carousel.previous')}
          type="button"
        >
          <ChevronLeft size={18} className="mx-auto" />
        </button>
      )}
      {hasNext && (
        <button
          className="absolute right-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-white/80 text-slate-700 shadow-md hover:bg-white dark:bg-slate-900/80 dark:text-slate-100"
          onClick={() => scrollTo(index + 1)}
          aria-label={t('carousel.next')}
          type="button"
        >
          <ChevronRight size={18} className="mx-auto" />
        </button>
      )}
      <div
        className={cn(
          layout.inlineGap2,
          'absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1',
        )}
        role="tablist"
      >
        {images.map((_, i) => (
          <button
            key={i}
            className={cn('h-1.5 w-1.5 rounded-full', i === index ? 'bg-white' : 'bg-white/40')}
            aria-selected={i === index}
            aria-label={t('carousel.slide', { current: i + 1, total: images.length })}
            role="tab"
            onClick={() => scrollTo(i)}
            type="button"
          />
        ))}
      </div>
    </div>
  );
}
