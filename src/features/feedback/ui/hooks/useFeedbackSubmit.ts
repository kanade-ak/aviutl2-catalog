import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { EMPTY_SUCCESS_DIALOG } from '../../model/constants';
import { buildGitHubIssueUrl, toErrorMessage } from '../../model/helpers';
import type {
  BugFormState,
  DeviceInfo,
  FeedbackInstalledPackageGroup,
  FeedbackSuccessDialogState,
} from '../../model/types';
import { useTranslation } from 'react-i18next';
import { openExternalLink } from '@/utils/externalLink';

interface UseFeedbackSubmitParams {
  bug: BugFormState;
  device: DeviceInfo | null;
  installedPackages: string[];
  installedPackageGroups: FeedbackInstalledPackageGroup[];
  appVersion: string;
}

export default function useFeedbackSubmit({
  bug,
  device,
  installedPackages,
  installedPackageGroups,
  appVersion,
}: UseFeedbackSubmitParams) {
  const { t } = useTranslation('feedback');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successDialog, setSuccessDialog] = useState<FeedbackSuccessDialogState>(EMPTY_SUCCESS_DIALOG);

  const closeSuccessDialog = useCallback(() => {
    setSuccessDialog(EMPTY_SUCCESS_DIALOG);
  }, []);

  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setError('');

      if (!bug.title.trim() || !bug.detail.trim()) {
        setError(t('errors.requiredFields'));
        return;
      }

      try {
        setSubmitting(true);
        const issueUrl = buildGitHubIssueUrl(bug, { device, installedPackages, installedPackageGroups, appVersion });
        await openExternalLink(issueUrl);
        setSuccessDialog({
          open: true,
          message: t('messages.bugOpenedGitHub'),
          url: issueUrl,
        });
      } catch (submitError) {
        console.error(submitError);
        setError(toErrorMessage(submitError));
      } finally {
        setSubmitting(false);
      }
    },
    [appVersion, bug, device, installedPackageGroups, installedPackages, t],
  );

  return {
    submitting,
    error,
    successDialog,
    closeSuccessDialog,
    onSubmit,
  };
}
