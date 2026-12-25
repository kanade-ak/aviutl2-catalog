import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, LayoutGrid, RefreshCw, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { ipc } from '@/utils/invokeIpc';
import { toErrorMessage } from '@/features/settings/model/helpers';
import type { Zone, ZoneInstalledAppInfo } from '../model/types';

type AppCategoryFilter = 'all' | 'packaged' | 'desktop';

interface InstalledAppPickerModalProps {
  open: boolean;
  zones: readonly Zone[];
  onClose: () => void;
  onSelect: (apps: ZoneInstalledAppInfo[], zoneId: string) => void | Promise<void>;
}

function monitorLabel(zone: Zone): string {
  return zone.monitor || `display-${zone.monitorIndex}`;
}

export default function InstalledAppPickerModal({ open, zones, onClose, onSelect }: InstalledAppPickerModalProps) {
  const { t } = useTranslation(['settings', 'common']);
  const [apps, setApps] = useState<ZoneInstalledAppInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<AppCategoryFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [zoneId, setZoneId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const firstZoneIdRef = useRef(zones[0]?.id ?? '');
  firstZoneIdRef.current = zones[0]?.id ?? '';

  const loadApps = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await ipc.listZoneInstalledApps();
      setApps(list);
      const validIds = new Set(list.map((app) => app.id));
      setSelectedIds((prev) => {
        const next = new Set<string>();
        for (const id of prev) {
          if (validIds.has(id)) next.add(id);
        }
        return next;
      });
    } catch (err) {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCategory('all');
    setSelectedIds(new Set());
    setZoneId(firstZoneIdRef.current);
    void loadApps();
  }, [loadApps, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open, submitting]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return apps.filter((app) => {
      if (category === 'packaged' && !app.isPackagedApp) return false;
      if (category === 'desktop' && app.isPackagedApp) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.processName.toLowerCase().includes(q) ||
        app.launchPath.toLowerCase().includes(q)
      );
    });
  }, [apps, category, query]);

  const selectedApps = useMemo(() => apps.filter((app) => selectedIds.has(app.id)), [apps, selectedIds]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleConfirm = useCallback(
    async (targets: ZoneInstalledAppInfo[]) => {
      if (targets.length === 0 || submitting) return;
      setSubmitting(true);
      setError('');
      try {
        await onSelect(targets, zoneId);
        onClose();
      } catch (err) {
        setError(toErrorMessage(err, t('common:errors.unknown')));
      } finally {
        setSubmitting(false);
      }
    },
    [onClose, onSelect, submitting, t, zoneId],
  );

  if (!open) return null;

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('customLaunch.installedPicker.title')}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <LayoutGrid size={18} className="text-slate-500 dark:text-slate-400" />
            <h3 className={text.headingSmBold}>{t('customLaunch.installedPicker.title')}</h3>
          </div>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="cursor-pointer"
            disabled={submitting}
            onClick={onClose}
            aria-label={t('customLaunch.picker.cancel')}
          >
            <X size={16} />
          </Button>
        </div>

        <div className="space-y-3 border-b border-slate-200 px-5 py-3 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search
                size={15}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('customLaunch.installedPicker.searchPlaceholder')}
                className="cursor-text pl-9 select-text"
              />
            </div>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              className="shrink-0 cursor-pointer"
              disabled={loading || submitting}
              onClick={() => void loadApps()}
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
              {t('customLaunch.reload')}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', t('customLaunch.installedPicker.filterAll')],
                  ['packaged', t('customLaunch.installedPicker.filterPackaged')],
                  ['desktop', t('customLaunch.installedPicker.filterDesktop')],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  disabled={submitting}
                  onClick={() => setCategory(key)}
                  className={cn(
                    'cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                    category === key
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-300'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
                  )}
                >
                  {label}
                </button>
              ))}
              <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">
                {t('customLaunch.installedPicker.count', { shown: filtered.length, total: apps.length })}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400">{t('customLaunch.item.zoneLabel')}</span>
              <select
                aria-label={t('customLaunch.item.zoneLabel')}
                className="h-8 max-w-[220px] rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                value={zoneId}
                disabled={submitting}
                onChange={(event) => setZoneId(event.target.value)}
              >
                <option value="">{t('customLaunch.item.zoneUnselected')}</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name} — {monitorLabel(z)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
              {error}
            </div>
          ) : null}
        </div>

        <div className="min-h-[220px] flex-1 overflow-y-auto p-4">
          {loading ? (
            <p className={text.mutedXs}>{t('customLaunch.loading')}</p>
          ) : filtered.length === 0 ? (
            <p className={text.mutedXs}>{t('customLaunch.installedPicker.empty')}</p>
          ) : (
            <ul className="space-y-2">
              {filtered.map((app) => {
                const selected = selectedIds.has(app.id);
                return (
                  <li key={app.id}>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => toggleSelect(app.id)}
                      onDoubleClick={() => void handleConfirm([app])}
                      className={cn(
                        surface.panelLgSubtle,
                        'flex w-full cursor-pointer items-start gap-3 p-3 text-left transition-colors hover:border-blue-300 dark:hover:border-blue-700',
                        selected && 'border-blue-500 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/40',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                          selected
                            ? 'border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-500'
                            : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800',
                        )}
                      >
                        {selected ? <Check size={12} /> : null}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{app.name}</span>
                          {app.processName ? (
                            <Badge variant="neutral" size="sm" shape="pill" className="font-mono">
                              {app.processName}
                            </Badge>
                          ) : null}
                          {app.isPackagedApp ? (
                            <Badge variant="primary" size="sm" shape="pill">
                              {t('customLaunch.picker.uwpApp')}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                          {app.launchPath}
                          {app.args.length > 0 ? ` ${app.args.join(' ')}` : ''}
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-700">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{t('customLaunch.picker.selectedCount', { count: selectedApps.length })}</span>
            {selectedApps.length > 0 ? (
              <button
                type="button"
                className="cursor-pointer text-blue-600 hover:underline dark:text-blue-400"
                disabled={submitting}
                onClick={() => setSelectedIds(new Set())}
              >
                {t('customLaunch.picker.clearSelection')}
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              type="button"
              className="cursor-pointer"
              disabled={submitting}
              onClick={onClose}
            >
              {t('customLaunch.picker.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              type="button"
              className="cursor-pointer"
              disabled={selectedApps.length === 0 || submitting}
              onClick={() => void handleConfirm(selectedApps)}
            >
              <Check size={14} />
              {selectedApps.length > 1
                ? t('customLaunch.picker.addCount', { count: selectedApps.length })
                : t('customLaunch.picker.add')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
