import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import FeedbackSuccessDialog from './components/FeedbackSuccessDialog';
import useFeedbackDiagnostics from './hooks/useFeedbackDiagnostics';
import useFeedbackForms from './hooks/useFeedbackForms';
import useFeedbackSubmit from './hooks/useFeedbackSubmit';
import BugReportFormSection from './sections/BugReportFormSection';
import FeedbackErrorSection from './sections/FeedbackErrorSection';
import FeedbackHeaderSection from './sections/FeedbackHeaderSection';
import FeedbackSubmitBar from './sections/FeedbackSubmitBar';
import { page, surface } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

export default function FeedbackPage() {
  const { t } = useTranslation(['feedback', 'common']);
  const { bug, onBugChange } = useFeedbackForms();
  const diagnostics = useFeedbackDiagnostics('bug');
  const submit = useFeedbackSubmit({
    bug,
    device: diagnostics.device,
    installedPackages: diagnostics.installedPackages,
    installedPackageGroups: diagnostics.installedPackageGroups,
    appVersion: diagnostics.appVersion,
  });

  useEffect(() => {
    document.body.classList.add('route-submit');
    return () => {
      document.body.classList.remove('route-submit');
    };
  }, []);

  const successPrimaryText = submit.successDialog.message || t('common:submit.successDefault');

  return (
    <div className={cn(page.container3xl, page.selectNone, page.enterFromBottom, 'space-y-8')}>
      <FeedbackSuccessDialog
        dialog={submit.successDialog}
        primaryText={successPrimaryText}
        onClose={submit.closeSuccessDialog}
      />
      <FeedbackHeaderSection />
      <FeedbackErrorSection message={submit.error} />

      <section className={surface.panelOverflow}>
        <div className="p-6">
          <form className="space-y-6" onSubmit={submit.onSubmit}>
            <BugReportFormSection
              bug={bug}
              loadingDiag={diagnostics.loading}
              appVersion={diagnostics.appVersion}
              pluginsCount={diagnostics.installedPackages.length}
              installedPackageGroups={diagnostics.installedPackageGroups}
              device={diagnostics.device}
              onBugChange={onBugChange}
            />
            <FeedbackSubmitBar submitting={submit.submitting} />
          </form>
        </div>
      </section>
    </div>
  );
}
