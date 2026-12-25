import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useSidebarVisibility } from '@/utils/sidebarVisibility';
import { toErrorMessage } from '../../model/helpers';

interface UseSidebarSettingsSectionParams {
  setError: (message: string) => void;
}

export default function useSidebarSettingsSection({ setError }: UseSidebarSettingsSectionParams) {
  const { t } = useTranslation(['settings', 'common']);
  const visibility = useSidebarVisibility();

  const onToggleItem = useCallback(
    (itemId: string, visible: boolean) => {
      setError('');
      void visibility.setItemVisible(itemId, visible).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [setError, t, visibility],
  );

  return {
    loaded: visibility.loaded,
    hiddenItemIdSet: visibility.hiddenItemIdSet,
    onToggleItem,
  };
}
