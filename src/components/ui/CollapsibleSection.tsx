import { useCallback, useId, useState, type ComponentType, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

export interface CollapsibleSectionProps {
  storageKey: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

function readOpenState(storageKey: string, defaultOpen: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {}
  return defaultOpen;
}

export default function CollapsibleSection({
  storageKey,
  icon: Icon,
  title,
  defaultOpen = true,
  children,
}: CollapsibleSectionProps) {
  const contentId = useId();
  const [open, setOpen] = useState(() => readOpenState(storageKey, defaultOpen));

  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(storageKey, String(next));
      } catch {}
      return next;
    });
  }, [storageKey]);

  return (
    <section className={surface.panelOverflow}>
      <button
        type="button"
        className={cn(
          surface.sectionHeader,
          'w-full cursor-pointer text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/60',
        )}
        aria-expanded={open}
        aria-controls={contentId}
        onClick={toggle}
      >
        <Icon size={18} className="shrink-0 text-slate-500 dark:text-slate-400" />
        <span className={cn(text.headingSmBold, 'flex-1')}>{title}</span>
        <ChevronDown
          size={18}
          className={cn(
            'shrink-0 text-slate-400 transition-transform duration-200 dark:text-slate-500',
            open && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </button>
      <div id={contentId} hidden={!open}>
        {children}
      </div>
    </section>
  );
}
