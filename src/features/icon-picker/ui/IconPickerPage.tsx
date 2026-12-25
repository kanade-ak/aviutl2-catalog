import { useMemo, useState, type CSSProperties } from 'react';
import { emit } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Input from '@/components/ui/Input';
import { text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

type IconModule = {
  default: LucideIcon;
  __iconNode?: Array<[string, Record<string, string>]>;
};

const GRID_STYLE: CSSProperties = { gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))' };
const ITEM_STYLE: CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: '64px' };

interface IconEntry {
  slug: string;
  Icon: LucideIcon;
  iconNode: Array<[string, Record<string, string>]>;
}

const ICON_MODULES = import.meta.glob<IconModule>('/node_modules/lucide-react/dist/esm/icons/*.js', {
  eager: true,
});

const ALL_ICONS: readonly IconEntry[] = Object.entries(ICON_MODULES)
  .flatMap(([path, module]) => {
    const iconNode = module.__iconNode;
    if (!Array.isArray(iconNode) || iconNode.length === 0) return [];
    const slug = path.split('/').pop()?.replace(/\.js$/, '') ?? '';
    if (!slug) return [];
    return [{ slug, Icon: module.default, iconNode }];
  })
  .toSorted((a, b) => a.slug.localeCompare(b.slug));

async function selectIcon(entry: IconEntry): Promise<void> {
  await emit('custom-shortcut-icon-selected', { iconKey: entry.slug, iconNode: entry.iconNode });
  try {
    await getCurrentWindow().close();
  } catch {}
}

export default function IconPickerPage() {
  const { t } = useTranslation(['settings', 'common']);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_ICONS;
    return ALL_ICONS.filter((entry) => entry.slug.toLowerCase().includes(q));
  }, [query]);

  return (
    <div className="flex h-screen flex-col bg-slate-50 font-sans text-slate-800 dark:bg-slate-950 dark:text-slate-100">
      <div className="shrink-0 space-y-2 border-b border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3">
          <h1 className={text.headingSmBold}>{t('extension.customShortcuts.iconPicker.title')}</h1>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {t('extension.customShortcuts.iconPicker.count', {
              shown: filtered.length,
              total: ALL_ICONS.length,
            })}
          </span>
        </div>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('extension.customShortcuts.iconPicker.searchPlaceholder')}
          className="cursor-text select-text"
        />
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {filtered.length === 0 ? (
          <div className={text.mutedSm}>{t('extension.customShortcuts.iconPicker.empty')}</div>
        ) : (
          <div className="grid gap-2" style={GRID_STYLE}>
            {filtered.map((entry) => {
              const Icon = entry.Icon;
              return (
                <button
                  key={entry.slug}
                  type="button"
                  title={entry.slug}
                  aria-label={entry.slug}
                  onClick={() => void selectIcon(entry)}
                  className={cn(
                    'flex h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-1 text-slate-600 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:bg-blue-900/30 dark:hover:text-blue-300',
                  )}
                  style={ITEM_STYLE}
                >
                  <Icon size={22} aria-hidden="true" />
                  <span className="w-full truncate text-center text-[10px] leading-none">{entry.slug}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
