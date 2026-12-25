import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ErrorDialog from '@/components/ErrorDialog';
import { Alert } from '@/components/ui/Alert';
import {
  BackupSettingsSection,
  BuiltinShortcutKeysSettings,
  CatalogSourceSection,
  CustomShortcutsSettings,
  DownloadRestrictionSettingsSection,
  EnvironmentsSection,
  HiddenItemsSettingsSection,
  PackageListSettingsSection,
  RegisterSettingsSection,
  SidebarOrderSettings,
} from '@/features/settings/ui/sections';
import useAviutl2Profiles from '@/features/settings/ui/hooks/useAviutl2Profiles';
import useCatalogSourceSettings from '@/features/settings/ui/hooks/useCatalogSourceSettings';
import useExtensionSettingsSection from '@/features/settings/ui/hooks/useExtensionSettingsSection';
import { useCatalog, useCatalogDispatch } from '@/utils/catalogStore';
import { page, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

export default function ExtensionsPage() {
  const { t } = useTranslation(['settings', 'common']);
  const { items } = useCatalog();
  const dispatch = useCatalogDispatch();
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const successTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  const showSuccess = useCallback((message: string) => {
    setSuccess(message);
    if (successTimerRef.current !== null) {
      window.clearTimeout(successTimerRef.current);
    }
    successTimerRef.current = window.setTimeout(() => {
      setSuccess('');
      successTimerRef.current = null;
    }, 3000);
  }, []);

  const environments = useAviutl2Profiles({
    items,
    dispatch,
    onActiveProfileChanged: useCallback(() => undefined, []),
    onError: useCallback((message: string) => setError(message), []),
    onSuccess: showSuccess,
  });
  const section = useExtensionSettingsSection({
    catalogItems: items,
    setError: useCallback((message: string) => setError(message), []),
  });
  const catalogSource = useCatalogSourceSettings();

  return (
    <>
      <div className={cn(page.container3xl, page.selectNone, page.enterFromBottom, 'space-y-7')}>
        <div>
          <h2 className={cn(text.title2xlStrong, 'mb-2')}>{t('extensionsPage.title')}</h2>
          <p className={text.mutedSm}>{t('extensionsPage.description')}</p>
        </div>

        {success ? (
          <Alert variant="success" className="w-full rounded-xl px-5 py-3 text-center font-medium">
            {success}
          </Alert>
        ) : null}

        <EnvironmentsSection
          profiles={environments.profiles}
          activeProfileId={environments.activeProfileId}
          loaded={environments.loaded}
          busy={environments.busy}
          onSwitch={environments.switchProfile}
          onAdd={environments.addProfile}
          onUpdate={environments.updateProfile}
          onRemove={environments.removeProfile}
        />
        <BackupSettingsSection {...section} />
        <SidebarOrderSettings />
        <CustomShortcutsSettings />
        <BuiltinShortcutKeysSettings />
        <PackageListSettingsSection {...section} />
        <RegisterSettingsSection {...section} />
        <CatalogSourceSection controller={catalogSource} />
        <DownloadRestrictionSettingsSection {...section} />
        <HiddenItemsSettingsSection {...section} />
      </div>
      <ErrorDialog open={Boolean(error)} message={error} onClose={() => setError('')} />
    </>
  );
}
