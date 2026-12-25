import Badge from '@/components/ui/Badge';
import Button, { buttonVariants } from '@/components/ui/Button';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  Pencil,
  RefreshCw,
  Trash2,
  UserX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import ProgressCircle from '@/components/ProgressCircle';
import { getInstalledVersionLabel } from '@/utils/detectResult';
import type { PackageSidebarSectionProps } from '../../types';
import { cn } from '@/lib/cn';
import { layout, surface, text } from '@/components/ui/_styles';

type PackageSidebarActionsCardProps = Pick<
  PackageSidebarSectionProps,
  | 'item'
  | 'canInstall'
  | 'busyAction'
  | 'isBusy'
  | 'progress'
  | 'rollbackTarget'
  | 'blockedByPolicy'
  | 'policyBlockedMessage'
  | 'isPackageBlocked'
  | 'isAuthorBlocked'
  | 'onDownload'
  | 'onUpdate'
  | 'onRemove'
  | 'onRollback'
  | 'onHidePackage'
  | 'onHideAuthor'
  | 'onUnblockPackage'
  | 'onUnblockAuthor'
  | 'previewActions'
>;

const blockButtonClass = cn(
  layout.center,
  'h-8 w-full gap-1.5 rounded-lg text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer',
);

export default function PackageSidebarActionsCard({
  item,
  canInstall,
  busyAction,
  isBusy,
  progress,
  rollbackTarget,
  blockedByPolicy,
  policyBlockedMessage,
  isPackageBlocked,
  isAuthorBlocked,
  onDownload,
  onUpdate,
  onRemove,
  onRollback,
  onHidePackage,
  onHideAuthor,
  onUnblockPackage,
  onUnblockAuthor,
  previewActions,
}: PackageSidebarActionsCardProps) {
  const { t } = useTranslation('package');

  if (previewActions) {
    return (
      <div className={cn(surface.cardSection, 'space-y-3')}>
        <Link
          to={previewActions.editHref}
          className={cn(buttonVariants({ variant: 'primary', size: 'default', radius: 'xl' }), 'w-full justify-center')}
        >
          <Pencil size={16} />
          <span>{previewActions.editLabel}</span>
        </Link>
        {previewActions.livePackageHref ? (
          <Link
            to={previewActions.livePackageHref}
            className={cn(
              buttonVariants({ variant: 'secondary', size: 'default', radius: 'xl' }),
              'w-full justify-center',
            )}
          >
            <ExternalLink size={16} />
            <span>{previewActions.livePackageLabel || t('preview.openLivePackage')}</span>
          </Link>
        ) : null}
        <p className={text.mutedXs}>{t('preview.actionsDisabledHint')}</p>
      </div>
    );
  }

  const downloading = busyAction === 'download';
  const updating = busyAction === 'update';
  const removing = busyAction === 'remove';
  const rollingBack = busyAction === 'rollback';
  const primaryDisabled = isBusy || !canInstall || blockedByPolicy;
  const installedVersionLabel = getInstalledVersionLabel(
    item.installedVersion,
    item.detectedResult,
    t('sidebar.versionUnknown'),
  );

  return (
    <div className={cn(surface.cardSection, 'space-y-3')}>
      {isPackageBlocked || isAuthorBlocked ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
          {isPackageBlocked ? t('block.hiddenNotice') : t('block.hiddenByAuthor', { author: item.author || '' })}
        </div>
      ) : null}

      {item.installed ? (
        <>
          {item.isLatest ? (
            <Badge variant="success" shape="pill" size="sm" className={cn(layout.inlineGap2, 'font-bold')}>
              <CheckCircle2 size={14} /> {t('actions.latest')}
              {installedVersionLabel ? `（${installedVersionLabel}）` : ''}
            </Badge>
          ) : (
            <button
              className={cn(
                layout.center,
                'h-10 px-4 bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800/50 hover:bg-amber-100 dark:hover:bg-amber-900/30 text-sm font-bold rounded-lg transition-colors gap-2 w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-60',
              )}
              onClick={() => void onUpdate()}
              disabled={primaryDisabled}
              type="button"
            >
              {updating ? (
                <span className={layout.inlineGap2}>
                  <ProgressCircle
                    value={progress.ratio}
                    size={20}
                    strokeWidth={3}
                    className="text-amber-600 dark:text-amber-400"
                    ariaLabel={`${progress.label} ${progress.percent}%`}
                  />
                  {progress.label} {`${progress.percent}%`}
                </span>
              ) : (
                <>
                  <RefreshCw size={18} /> {t('actions.update')}
                </>
              )}
            </button>
          )}
          {rollbackTarget && !updating ? (
            <Button
              variant="secondary"
              size="default"
              radius="xl"
              className="w-full cursor-pointer disabled:cursor-not-allowed"
              onClick={() => void onRollback(rollbackTarget)}
              disabled={isBusy}
              type="button"
              title={t('rollback.label')}
            >
              {rollingBack ? (
                <span className={layout.inlineGap2}>
                  <ProgressCircle
                    value={progress.ratio}
                    size={18}
                    strokeWidth={3}
                    ariaLabel={`${progress.label} ${progress.percent}%`}
                  />
                  {t('rollback.busy')} {`${progress.percent}%`}
                </span>
              ) : (
                <>
                  <History size={18} /> {t('rollback.button', { version: rollbackTarget })}
                </>
              )}
            </Button>
          ) : null}
          {!updating && !rollingBack ? (
            <Button
              variant="danger"
              size="default"
              radius="xl"
              className="w-full cursor-pointer disabled:cursor-not-allowed"
              onClick={() => void onRemove()}
              disabled={isBusy}
              type="button"
            >
              {removing ? (
                t('actions.removing')
              ) : (
                <>
                  <Trash2 size={18} /> {t('actions.remove')}
                </>
              )}
            </Button>
          ) : null}
        </>
      ) : (
        <Button
          variant="primary"
          size="default"
          radius="xl"
          className="w-full cursor-pointer disabled:cursor-not-allowed"
          onClick={() => void onDownload()}
          disabled={primaryDisabled}
          type="button"
        >
          {downloading ? (
            <span className={layout.inlineGap2}>
              <ProgressCircle
                value={progress.ratio}
                size={20}
                strokeWidth={3}
                ariaLabel={`${progress.label} ${progress.percent}%`}
              />
              {progress.label} {`${progress.percent}%`}
            </span>
          ) : (
            <>
              <Download size={18} /> {t('actions.install')}
            </>
          )}
        </Button>
      )}

      {blockedByPolicy ? (
        <div className={cn(text.mutedXs, 'text-amber-600 dark:text-amber-400')}>{policyBlockedMessage}</div>
      ) : null}

      <div className="space-y-1 border-t border-slate-200 pt-3 dark:border-slate-800">
        {isPackageBlocked ? (
          <button type="button" className={blockButtonClass} onClick={onUnblockPackage}>
            <Eye size={14} /> {t('block.unhidePackage')}
          </button>
        ) : (
          <button type="button" className={blockButtonClass} onClick={onHidePackage}>
            <EyeOff size={14} /> {t('block.hidePackage')}
          </button>
        )}
        {item.author ? (
          isAuthorBlocked ? (
            <button type="button" className={blockButtonClass} onClick={onUnblockAuthor}>
              <Eye size={14} /> {t('block.unhideAuthor')}
            </button>
          ) : (
            <button type="button" className={blockButtonClass} onClick={onHideAuthor}>
              <UserX size={14} /> {t('block.hideAuthor', { author: item.author })}
            </button>
          )
        ) : null}
      </div>
    </div>
  );
}
