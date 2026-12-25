import { useEffect, useRef } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { i18n } from '@/i18n';
import type { PackageItem } from '@/utils/catalogStore';
import { ensureExtensionSettingsLoaded, getConfirmDeepLinkInstallSync } from '@/utils/extensionSettings';

interface UsePackageAutoInstallParams {
  item: PackageItem | undefined;
  locationSearch: string;
  canInstall: boolean;
  downloading: boolean;
  onDownload: () => Promise<void>;
}

export default function usePackageAutoInstall({
  item,
  locationSearch,
  canInstall,
  downloading,
  onDownload,
}: UsePackageAutoInstallParams) {
  const autoInstallRef = useRef('');

  useEffect(() => {
    if (!item) return;
    const params = new URLSearchParams(locationSearch);
    const installRequested = params.get('install') === 'true';
    if (!installRequested) return;
    if (item.installed) return;
    if (!canInstall || downloading) return;
    const key = `${item.id}|${locationSearch}`;
    if (autoInstallRef.current === key) return;
    autoInstallRef.current = key;

    let cancelled = false;
    void (async () => {
      await ensureExtensionSettingsLoaded();
      if (cancelled) return;
      if (getConfirmDeepLinkInstallSync()) {
        const packageLabel = item.name ? `${item.name} (${item.id})` : item.id;
        const confirmed = await tauriDialog.confirm(
          i18n.t('package:deepLink.confirmInstallMessage', { package: packageLabel }),
          {
            title: i18n.t('package:deepLink.confirmInstallTitle'),
            kind: 'info',
          },
        );
        if (!confirmed || cancelled) return;
      }
      await onDownload();
    })();

    return () => {
      cancelled = true;
    };
  }, [item, locationSearch, canInstall, downloading, onDownload]);
}
