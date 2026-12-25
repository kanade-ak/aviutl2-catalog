/** 送信バーコンポーネント (送信先明示/単体とまとめ送信/JSON 書き出し対応) */
import { useTranslation } from 'react-i18next';
import Badge from '@/components/ui/Badge';
import Button, { buttonVariants } from '@/components/ui/Button';
import { BookOpen, Check, Copy, FileBraces, FlaskConical, Send, ShieldCheck } from 'lucide-react';
import type { RegisterSubmitBarProps } from '../types';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

const utilityLinkButtonClass = buttonVariants({ variant: 'secondary', size: 'actionSm' });

export default function RegisterSubmitBar({
  catalogSourceLabel,
  submitTarget,
  packageGuideUrl,
  packageSender,
  submitting,
  pendingSubmitCount,
  blockedSubmitCount,
  canSubmitCurrent,
  jsonExportCopied,
  submittingLabel,
  onPackageSenderChange,
  onOpenJsonImport,
  onExportJson,
  onSubmitCurrent,
}: RegisterSubmitBarProps) {
  const { t } = useTranslation(['register', 'common']);
  const hasBlockedDrafts = blockedSubmitCount > 0;
  const canSubmit = pendingSubmitCount > 0 && !hasBlockedDrafts;
  const submitButtonLabel = submitting
    ? submittingLabel || t('submitBar.submitting')
    : hasBlockedDrafts
      ? t('submitBar.blocked', { count: blockedSubmitCount })
      : pendingSubmitCount <= 1
        ? t('common:actions.submit')
        : t('submitBar.submitMany', { count: pendingSubmitCount });

  return (
    <section
      className={cn(
        surface.card,
        'sticky bottom-6 z-20 mb-6 space-y-3 bg-white/85 p-4 backdrop-blur-md dark:bg-slate-900/85',
      )}
    >
      {/* 送信先/形式の明示バッジ (本番誤送信防止) */}
      <div className={cn(layout.rowBetweenWrapGap2, 'border-b border-slate-200/70 pb-2.5 dark:border-slate-800')}>
        <div className={layout.wrapItemsGap2}>
          {submitTarget ? (
            submitTarget.isTestTarget ? (
              <Badge
                shape="rounded"
                size="sm"
                className="gap-1.5 border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-800 dark:border-amber-700/80 dark:bg-amber-900/30 dark:text-amber-200"
              >
                <FlaskConical size={13} />
                <span>
                  テスト送信先 ({submitTarget.kind === 'github-pr' ? 'GitHub PR' : 'HTTP'}): {submitTarget.displayLabel}
                </span>
              </Badge>
            ) : (
              <Badge
                shape="rounded"
                size="sm"
                className="gap-1.5 border-emerald-300 bg-emerald-50 px-2.5 py-1 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200"
              >
                <ShieldCheck size={13} />
                <span>本番送信先: {submitTarget.displayLabel}</span>
              </Badge>
            )
          ) : (
            <Badge
              shape="rounded"
              size="sm"
              className="border-red-300 bg-red-50 px-2.5 py-1 text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-200"
            >
              送信先未設定 (VITE_SUBMIT_ENDPOINT)
            </Badge>
          )}
          <Badge
            shape="rounded"
            size="sm"
            className="border-slate-300 bg-slate-100 px-2 py-1 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            読み取り元 (v1): {catalogSourceLabel || '-'}
          </Badge>
        </div>
      </div>

      <div className={layout.rowBetweenWrapGap4}>
        <div className={layout.wrapItemsGap2}>
          {packageGuideUrl && (
            <a className={utilityLinkButtonClass} href={packageGuideUrl} target="_blank" rel="noreferrer noopener">
              <BookOpen size={16} />
              {t('submitBar.guide')}
            </a>
          )}
          <Button variant="secondary" size="actionSm" type="button" disabled={submitting} onClick={onOpenJsonImport}>
            <FileBraces size={16} />
            {t('submitBar.jsonImport')}
          </Button>
          <Button variant="secondary" size="actionSm" type="button" onClick={onExportJson}>
            {jsonExportCopied ? <Check size={16} /> : <Copy size={16} />}
            {jsonExportCopied ? 'JSONをコピー済み' : 'JSONコピー'}
          </Button>
        </div>
        <div className={layout.wrapItemsGap3}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('hidden md:inline', layout.dividerRightMuted, text.mutedXs, 'text-[11px]')}>
              {t('submitBar.authorHint')}
            </span>
            <input
              type="text"
              value={packageSender}
              onChange={(e) => onPackageSenderChange(e.target.value)}
              placeholder={t('common:labels.senderNickname')}
              className="!w-48 sm:!w-52"
              aria-label={t('common:labels.senderNickname')}
              disabled={submitting}
            />
          </div>
          {(pendingSubmitCount > 1 || hasBlockedDrafts) && canSubmitCurrent && (
            <Button
              variant="secondary"
              size="lg"
              type="button"
              disabled={submitting}
              onClick={onSubmitCurrent}
              title="現在表示中のパッケージだけ送信します"
            >
              <Send size={16} />
              <span>この1件だけ送信</span>
            </Button>
          )}
          <Button
            variant="primary"
            size="lg"
            type="submit"
            className="shadow-md hover:shadow-lg"
            disabled={submitting || !canSubmit}
          >
            {submitting ? (
              <>
                <span className="spinner" />
                {submitButtonLabel}
              </>
            ) : (
              <>
                <Send size={18} />
                {submitButtonLabel}
              </>
            )}
          </Button>
        </div>
      </div>
    </section>
  );
}
