import { useState, type ReactNode } from 'react';
import { ChevronDown, History, Loader2, Play, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import RotateCcwClockIcon from '@/components/icons/RotateCcwClockIcon';
import { layout, page, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import type { InstallLogAction, InstallLogEntry } from '@/utils/installer/install-log';
import type { OverwriteBackupManifest } from '@/utils/installer/overwrite-backup';
import useHistoryPage from './hooks/useHistoryPage';

const ACTION_BADGE_VARIANT: Record<InstallLogAction, 'success' | 'primary' | 'neutral' | 'danger'> = {
  install: 'success',
  update: 'primary',
  rollback: 'neutral',
  uninstall: 'danger',
  launch: 'neutral',
};

function formatVersionTransition(fromVersion: string, toVersion: string): string {
  const from = String(fromVersion || '').trim();
  const to = String(toVersion || '').trim();
  if (from && to) return `${from} → ${to}`;
  return from || to;
}

type TimelineBlock =
  | { type: 'launch'; key: string; entry: InstallLogEntry }
  | { type: 'ops'; key: string; entries: InstallLogEntry[] };

// 新しい順の履歴を起動ログ区切りで並べ連続する操作 (インストール/更新など) を 1 グループにまとめる
function buildTimelineBlocks(entries: InstallLogEntry[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  let pendingOps: InstallLogEntry[] = [];
  const flushOps = () => {
    if (pendingOps.length === 0) return;
    blocks.push({ type: 'ops', key: `ops-${pendingOps[0].id}`, entries: pendingOps });
    pendingOps = [];
  };
  for (const entry of entries) {
    if (entry.action === 'launch') {
      flushOps();
      blocks.push({ type: 'launch', key: entry.id, entry });
    } else {
      pendingOps.push(entry);
    }
  }
  flushOps();
  return blocks;
}

function CollapsibleGroup({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full cursor-pointer items-center gap-2 text-left text-xs font-semibold text-slate-600 transition-colors hover:text-slate-800 dark:text-slate-300 dark:hover:text-slate-100"
      >
        <ChevronDown
          size={14}
          className={cn('shrink-0 text-slate-400 transition-transform duration-200', open && 'rotate-180')}
          aria-hidden="true"
        />
        <span>{label}</span>
        <Badge variant="neutral" size="xxs" shape="rounded">
          {count}
        </Badge>
      </button>
      {open ? <div className="space-y-2">{children}</div> : null}
    </div>
  );
}

interface HistoryEntryRowProps {
  entry: InstallLogEntry;
  packageName: string;
  timestamp: string;
  action?: ReactNode;
}

function HistoryEntryRow({ entry, packageName, timestamp, action }: HistoryEntryRowProps) {
  const { t } = useTranslation(['settings', 'common']);
  const transition = formatVersionTransition(entry.fromVersion, entry.toVersion);
  return (
    <li
      className={cn(
        surface.panelLgSubtle,
        'flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between',
      )}
    >
      <div className="min-w-0 space-y-1">
        <div className={cn(layout.wrapItemsGap2, 'text-sm')}>
          <Badge variant={ACTION_BADGE_VARIANT[entry.action] || 'neutral'} size="xxs" shape="rounded">
            {t(`extension.history.action.${entry.action}`)}
          </Badge>
          <span className="truncate font-medium">{packageName}</span>
          {transition ? (
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{transition}</span>
          ) : null}
          {entry.status === 'failed' ? (
            <Badge variant="danger" size="xxs" shape="rounded">
              {t('extension.history.status.failed')}
            </Badge>
          ) : null}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400">{timestamp}</div>
        {entry.status === 'failed' && entry.error ? (
          <div className="break-all text-xs text-red-600 dark:text-red-400">{entry.error}</div>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </li>
  );
}

export default function HistoryPage() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const {
    backupMode,
    activeProfileName,
    logEntries,
    logLoaded,
    rollbackBusyId,
    historyError,
    canRollbackEntry,
    packageNameById,
    installedPackageIds,
    onRollbackEntry,
    onClearLog,
    backupUpdates,
    backupBusyKey,
    onUninstallTracked,
    onRestoreUpdate,
  } = useHistoryPage();

  const formatTimestamp = (value: string): string => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' }).format(date);
  };

  const resolveEntryName = (entry: InstallLogEntry): string => {
    if (entry.action === 'launch') {
      return entry.environmentName || entry.packageName || entry.packageId;
    }
    return packageNameById.get(entry.packageId) || entry.packageName || entry.packageId;
  };

  // バックアップモードON時は起動ログを区切りとして残しつつ ON 中に実行した操作だけを表示する
  const visibleEntries = backupMode
    ? logEntries.filter((entry) => entry.action === 'launch' || entry.backupMode === true)
    : logEntries;
  const hasVisibleOperation = backupMode
    ? visibleEntries.some((entry) => entry.action !== 'launch')
    : visibleEntries.length > 0;
  const timelineBlocks = hasVisibleOperation ? buildTimelineBlocks(visibleEntries) : [];

  const renderRollbackButton = (entry: InstallLogEntry) => {
    if (backupMode || !canRollbackEntry(entry)) return null;
    const busy = rollbackBusyId === entry.id;
    return (
      <Button
        variant="secondary"
        size="sm"
        type="button"
        className="cursor-pointer"
        disabled={Boolean(rollbackBusyId)}
        onClick={() => void onRollbackEntry(entry)}
      >
        {busy ? (
          <>
            <History size={14} /> {t('extension.history.rollbackBusy')}
          </>
        ) : (
          <>
            <RotateCcw size={14} /> {t('extension.history.rollback', { version: entry.fromVersion })}
          </>
        )}
      </Button>
    );
  };

  const renderUninstallButton = (entry: InstallLogEntry) => {
    const busy = backupBusyKey === `uninstall:${entry.packageId}`;
    return (
      <Button
        variant="danger"
        size="sm"
        type="button"
        className="cursor-pointer"
        disabled={Boolean(backupBusyKey)}
        onClick={() => void onUninstallTracked(entry)}
      >
        {busy ? (
          <>
            <Loader2 size={14} className="animate-spin" /> {t('extension.history.backup.uninstallBusy')}
          </>
        ) : (
          <>
            <Trash2 size={14} /> {t('extension.history.backup.uninstall')}
          </>
        )}
      </Button>
    );
  };

  const renderRestoreButton = (manifest?: OverwriteBackupManifest) => {
    if (!manifest) return null;
    const busy = backupBusyKey === `restore:${manifest.backupDir}`;
    return (
      <Button
        variant="secondary"
        size="sm"
        type="button"
        className="cursor-pointer"
        disabled={Boolean(backupBusyKey)}
        onClick={() => void onRestoreUpdate(manifest)}
      >
        {busy ? (
          <>
            <Loader2 size={14} className="animate-spin" /> {t('extension.history.backup.restoreBusy')}
          </>
        ) : (
          <>
            <RotateCcw size={14} /> {t('extension.history.backup.restore')}
          </>
        )}
      </Button>
    );
  };

  const findUpdateManifest = (entry: InstallLogEntry): OverwriteBackupManifest | undefined => {
    if (entry.action !== 'update' || entry.status !== 'success' || entry.backupMode !== true || !entry.backupDir) {
      return undefined;
    }
    return backupUpdates.find(
      (manifest) =>
        manifest.packageId === entry.packageId &&
        manifest.fromVersion === entry.fromVersion &&
        manifest.toVersion === entry.toVersion &&
        manifest.backupDir === entry.backupDir,
    );
  };

  const errorBox = historyError ? (
    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
      {historyError}
    </div>
  ) : null;

  return (
    <div className={cn(page.container3xl, page.selectNone, page.enterFromBottom, 'space-y-7')}>
      <div>
        <h2 className={cn(text.title2xlStrong, 'mb-2')}>{t('historyPage.title')}</h2>
        <p className={text.mutedSm}>{t('historyPage.description')}</p>
        {activeProfileName ? (
          <p className={cn(text.mutedXs, 'mt-1 font-medium')}>
            {t('extension.history.environmentLabel', { name: activeProfileName })}
          </p>
        ) : null}
      </div>

      {backupMode ? <p className={text.mutedSm}>{t('extension.history.backup.description')}</p> : null}
      {errorBox}

      <section className={surface.panelOverflow}>
        <div className={surface.sectionHeader}>
          <RotateCcwClockIcon size={18} className="text-slate-500 dark:text-slate-400" />
          <h3 className={text.headingSmBold}>{t('extension.history.title')}</h3>
        </div>
        <div className="p-6 space-y-4">
          <div className={layout.rowBetweenWrapGap2}>
            <p className={text.mutedXs}>{t('extension.history.description')}</p>
            {logEntries.length > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                className="shrink-0 cursor-pointer"
                disabled={Boolean(rollbackBusyId || backupBusyKey)}
                onClick={() => void onClearLog()}
              >
                {t('extension.history.clear')}
              </Button>
            ) : null}
          </div>

          {!logLoaded ? (
            <div className={text.mutedXs}>{t('common:status.preparing')}</div>
          ) : timelineBlocks.length === 0 ? (
            <div className={text.mutedXs}>{t('extension.history.empty')}</div>
          ) : (
            <div className="space-y-3">
              {timelineBlocks.map((block) => {
                if (block.type === 'launch') {
                  const name = resolveEntryName(block.entry);
                  return (
                    <div
                      key={block.key}
                      className={cn(
                        surface.panelLgSubtle,
                        'flex flex-wrap items-center justify-between gap-2 px-3 py-2',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                        <Play size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
                        <span className="truncate">
                          {name
                            ? t('extension.history.session.launch', { name })
                            : t('extension.history.session.launchUnnamed')}
                        </span>
                      </div>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {formatTimestamp(block.entry.timestamp)}
                      </span>
                    </div>
                  );
                }

                const installEntries = block.entries.filter((entry) => entry.action === 'install');
                const updateEntries = block.entries.filter((entry) => entry.action === 'update');
                const otherEntries = block.entries.filter(
                  (entry) => entry.action !== 'install' && entry.action !== 'update',
                );
                return (
                  <div key={block.key} className={cn(surface.panelLgSubtle, 'space-y-4 p-4')}>
                    {installEntries.length > 0 ? (
                      <CollapsibleGroup label={t('extension.history.tabs.install')} count={installEntries.length}>
                        <ul className="space-y-2">
                          {installEntries.map((entry) => (
                            <HistoryEntryRow
                              key={entry.id}
                              entry={entry}
                              packageName={resolveEntryName(entry)}
                              timestamp={formatTimestamp(entry.timestamp)}
                              action={
                                backupMode && entry.status === 'success' && installedPackageIds.has(entry.packageId)
                                  ? renderUninstallButton(entry)
                                  : null
                              }
                            />
                          ))}
                        </ul>
                      </CollapsibleGroup>
                    ) : null}

                    {updateEntries.length > 0 ? (
                      <CollapsibleGroup label={t('extension.history.tabs.update')} count={updateEntries.length}>
                        <ul className="space-y-2">
                          {updateEntries.map((entry) => (
                            <HistoryEntryRow
                              key={entry.id}
                              entry={entry}
                              packageName={resolveEntryName(entry)}
                              timestamp={formatTimestamp(entry.timestamp)}
                              action={
                                backupMode
                                  ? renderRestoreButton(findUpdateManifest(entry))
                                  : renderRollbackButton(entry)
                              }
                            />
                          ))}
                        </ul>
                      </CollapsibleGroup>
                    ) : null}

                    {otherEntries.length > 0 ? (
                      <CollapsibleGroup label={t('extension.history.tabs.other')} count={otherEntries.length}>
                        <ul className="space-y-2">
                          {otherEntries.map((entry) => (
                            <HistoryEntryRow
                              key={entry.id}
                              entry={entry}
                              packageName={resolveEntryName(entry)}
                              timestamp={formatTimestamp(entry.timestamp)}
                              action={backupMode ? null : renderRollbackButton(entry)}
                            />
                          ))}
                        </ul>
                      </CollapsibleGroup>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
