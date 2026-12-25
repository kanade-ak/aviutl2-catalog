import { useTranslation } from 'react-i18next';
import usePackageMarkdown from './usePackageMarkdown';

interface UsePackageDescriptionParams {
  descriptionSource: string;
  baseUrl: string;
  githubRef?: string;
  forceInline?: boolean;
}

export default function usePackageDescription({
  descriptionSource,
  baseUrl,
  githubRef,
  forceInline = false,
}: UsePackageDescriptionParams) {
  const { t } = useTranslation('package');
  const { html, loading, error } = usePackageMarkdown({
    markdownSource: descriptionSource,
    baseUrl,
    githubRef,
    loadFailedMessage: t('descriptionErrors.loadFailed'),
    forceInline,
  });

  return {
    descriptionHtml: html,
    descriptionLoading: loading,
    descriptionError: error,
  };
}
