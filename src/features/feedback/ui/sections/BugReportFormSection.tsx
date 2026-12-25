import { Trans, useTranslation } from 'react-i18next';
import { BUG_FIELDS } from '../../model/fieldNames';
import FeedbackVisibilityBadge from '../components/FeedbackVisibilityBadge';
import FeedbackBasicFieldsSection from './FeedbackBasicFieldsSection';
import FeedbackEnvironmentSection from './FeedbackEnvironmentSection';
import type { BugReportFormSectionProps } from '../types';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

const publicVisibilityTransComponents = { strong: <strong /> };

export default function BugReportFormSection({
  bug,
  loadingDiag,
  appVersion,
  pluginsCount,
  installedPackageGroups,
  device,
  onBugChange,
}: BugReportFormSectionProps) {
  const { t } = useTranslation('feedback');
  return (
    <>
      <div
        className={cn(
          surface.infoBox,
          'border-blue-100 bg-blue-50 text-blue-800 dark:border-blue-900/30 dark:bg-blue-900/10 dark:text-blue-200',
        )}
      >
        <div className={layout.headerInlineStrong}>
          <FeedbackVisibilityBadge type="public" />
          <span>{t('visibility.publicTitle')}</span>
        </div>
        <div className={text.mutedXsRelaxedFaded}>
          <Trans i18nKey="visibility.publicDescription" ns="feedback" components={publicVisibilityTransComponents} />
        </div>
      </div>

      <FeedbackBasicFieldsSection
        idPrefix="bug"
        names={BUG_FIELDS}
        values={bug}
        onChange={onBugChange}
        titlePlaceholder={t('fields.bugTitlePlaceholder')}
        detailPlaceholder={t('fields.bugDetailPlaceholder')}
        contactPlaceholder={t('fields.bugContactPlaceholder')}
      />

      <div className={surface.sectionTopBorder}>
        <FeedbackEnvironmentSection
          bug={bug}
          loading={loadingDiag}
          appVersion={appVersion}
          pluginsCount={pluginsCount}
          installedPackageGroups={installedPackageGroups}
          device={device}
          onBugChange={onBugChange}
        />
      </div>
    </>
  );
}
