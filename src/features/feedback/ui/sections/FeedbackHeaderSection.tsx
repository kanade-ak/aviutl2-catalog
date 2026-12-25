import { Trans, useTranslation } from 'react-i18next';
import { buttonVariants } from '@/components/ui/Button';
import { AlertTriangle, ExternalLink, MessageCircle } from 'lucide-react';
import { text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { FEEDBACK_ISSUES_URL, FEEDBACK_X_HANDLE, FEEDBACK_X_URL } from '../../model/constants';

const dmNoteValues = {
  x: FEEDBACK_X_HANDLE,
};

const dmNoteComponents = {
  x: (
    <a
      href={FEEDBACK_X_URL}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={FEEDBACK_X_HANDLE}
      className="select-text font-mono text-xs font-semibold text-blue-600 underline decoration-blue-400/60 underline-offset-2 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
    >
      {FEEDBACK_X_HANDLE}
    </a>
  ),
};

export default function FeedbackHeaderSection() {
  const { t } = useTranslation('feedback');
  return (
    <div className="space-y-3">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">{t('header.title')}</h2>
          <p className={text.mutedSm}>{t('header.description')}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
            <MessageCircle size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
            <span>
              <Trans i18nKey="header.dmNote" ns="feedback" values={dmNoteValues} components={dmNoteComponents} />
            </span>
          </p>
        </div>
        <a
          href={FEEDBACK_ISSUES_URL}
          target="_blank"
          rel="noreferrer noopener"
          className={cn(buttonVariants({ variant: 'secondary', size: 'actionSm' }), 'shrink-0 cursor-pointer')}
        >
          <ExternalLink size={16} />
          {t('header.issuesLink')}
        </a>
      </div>
      <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
        <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
        <span>{t('header.modifiedNote')}</span>
      </p>
    </div>
  );
}
