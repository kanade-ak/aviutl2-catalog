import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppWindow, Check, RefreshCw, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { ipc } from '@/utils/invokeIpc';
import { toErrorMessage } from '@/features/settings/model/helpers';
import type { ZoneRunningWindowInfo } from '../model/types';

interface RunningWindowPickerModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (windows: ZoneRunningWindowInfo[], createZoneFromWindow: boolean) => void | Promise<void>;
}

export default function RunningWindowPickerModal({ open, onClose, onSelect }: RunningWindowPickerModalProps) {
  const { t } = useTranslation(['settings', 'common']);
  const [windows, setWindows] = useState<ZoneRunningWindowInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selectedHwnds, setSelectedHwnds] = useState<Set<number>>(() => new Set());
  const [createZone, setCreateZone] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadWindows = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await ipc.listZoneRunningWindows();
      setWindows(list);
      const validHwnds = new Set(list.filter((w) => w.exePath).map((w) => w.hwnd));
      setSelectedHwnds((prev) => {
        const next = new Set<number>();
        for (const hwnd of prev) {
          if (validHwnds.has(hwnd)) next.add(hwnd);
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
    setSelectedHwnds(new Set());
    setCreateZone(true);
    void loadWindows();
  }, [loadWindows, open]);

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
    if (!q) return windows;
    return windows.filter(
      (win) =>
        win.title.toLowerCase().includes(q) ||
        win.exeName.toLowerCase().includes(q) ||
        (win.exePath ?? '').toLowerCase().includes(q),
    );
  }, [query, windows]);

  const selectableFiltered = useMemo(() => filtered.filter((win) => Boolean(win.exePath)), [filtered]);

  const allFilteredSelected = useMemo(
    () => selectableFiltered.length > 0 && selectableFiltered.every((win) => selectedHwnds.has(win.hwnd)),
    [selectableFiltered, selectedHwnds],
  );

  const selectedWindows = useMemo(
    () => windows.filter((win) => Boolean(win.exePath) && selectedHwnds.has(win.hwnd)),
    [selectedHwnds, windows],
  );

  const toggleSelect = useCallback((hwnd: number) => {
    setSelectedHwnds((prev) => {
      const next = new Set(prev);
      if (next.has(hwnd)) next.delete(hwnd);
      else next.add(hwnd);
      return next;
    });
  }, []);

  const toggleSelectAllFiltered = useCallback(() => {
    setSelectedHwnds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const win of selectableFiltered) next.delete(win.hwnd);
      } else {
        for (const win of selectableFiltered) next.add(win.hwnd);
      }
      return next;
    });
  }, [allFilteredSelected, selectableFiltered]);

  const handleConfirm = useCallback(
    async (targets: ZoneRunningWindowInfo[]) => {
      const valid = targets.filter((win) => Boolean(win.exePath));
      if (valid.length === 0 || submitting) return;
      setSubmitting(true);
      setError('');
      try {
        await onSelect(valid, createZone);
        onClose();
      } catch (err) {
        setError(toErrorMessage(err, t('common:errors.unknown')));
      } finally {
        setSubmitting(false);
      }
    },
    [createZone, onClose, onSelect, submitting, t],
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
        aria-label={t('customLaunch.picker.title')}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <AppWindow size={18} className="text-slate-500 dark:text-slate-400" />
            <h3 className={text.headingSmBold}>{t('customLaunch.picker.title')}</h3>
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
                placeholder={t('customLaunch.picker.searchPlaceholder')}
                className="cursor-text pl-9 select-text"
              />
            </div>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              className="shrink-0 cursor-pointer"
              disabled={loading || submitting}
              onClick={() => void loadWindows()}
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
              {t('customLaunch.reload')}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={createZone}
                disabled={submitting}
                onChange={(event) => setCreateZone(event.target.checked)}
              />
              {t('customLaunch.picker.createZone')}
            </label>
            {selectableFiltered.length > 0 ? (
              <button
                type="button"
                disabled={submitting}
                onClick={toggleSelectAllFiltered}
                className="cursor-pointer text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {allFilteredSelected ? t('customLaunch.picker.deselectAll') : t('customLaunch.picker.selectAll')}
              </button>
            ) : null}
          </div>

          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
              {error}
            </div>
          ) : null}
        </div>

        <div className="min-h-[200px] flex-1 overflow-y-auto p-4">
          {loading ? (
            <p className={text.mutedXs}>{t('customLaunch.loading')}</p>
          ) : filtered.length === 0 ? (
            <p className={text.mutedXs}>{t('customLaunch.picker.empty')}</p>
          ) : (
            <ul className="space-y-2">
              {filtered.map((win) => {
                const disabled = !win.exePath;
                const selected = selectedHwnds.has(win.hwnd);
                return (
                  <li key={win.hwnd}>
                    <button
                      type="button"
                      disabled={disabled || submitting}
                      onClick={() => toggleSelect(win.hwnd)}
                      onDoubleClick={() => void handleConfirm([win])}
                      className={cn(
                        surface.panelLgSubtle,
                        'flex w-full items-start gap-3 p-3 text-left transition-colors',
                        disabled
                          ? 'cursor-not-allowed opacity-60'
                          : 'cursor-pointer hover:border-blue-300 dark:hover:border-blue-700',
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
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                            {win.title || win.exeName || `PID ${win.pid}`}
                          </span>
                          {win.exeName ? (
                            <Badge variant="neutral" size="sm" shape="pill" className="font-mono">
                              {win.exeName}
                            </Badge>
                          ) : null}
                          {disabled ? (
                            <Badge variant="danger" size="sm" shape="pill">
                              {t('customLaunch.picker.pathUnavailable')}
                            </Badge>
                          ) : null}
                          {win.isPackagedApp ? (
                            <Badge variant="primary" size="sm" shape="pill">
                              {t('customLaunch.picker.uwpApp')}
                            </Badge>
                          ) : null}
                          {win.isUwpHost ? (
                            <Badge variant="neutral" size="sm" shape="pill">
                              {t('customLaunch.picker.uwpWarning')}
                            </Badge>
                          ) : null}
                        </div>
                        {win.exePath ? (
                          <div className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                            {win.exePath}
                          </div>
                        ) : null}
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {win.monitor} — {win.widthPx}×{win.heightPx}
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
            <span>{t('customLaunch.picker.selectedCount', { count: selectedWindows.length })}</span>
            {selectedWindows.length > 0 ? (
              <button
                type="button"
                className="cursor-pointer text-blue-600 hover:underline dark:text-blue-400"
                disabled={submitting}
                onClick={() => setSelectedHwnds(new Set())}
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
              disabled={selectedWindows.length === 0 || submitting}
              onClick={() => void handleConfirm(selectedWindows)}
            >
              <Check size={14} />
              {selectedWindows.length > 1
                ? t('customLaunch.picker.addCount', { count: selectedWindows.length })
                : t('customLaunch.picker.add')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
