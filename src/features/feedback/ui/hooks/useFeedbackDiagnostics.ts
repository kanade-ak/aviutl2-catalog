import { useEffect, useMemo, useState } from 'react';
import * as tauriApp from '@tauri-apps/api/app';
import { groupAndSortInstalledPackages } from '../../model/helpers';
import type { DeviceInfo, FeedbackDiagnosticsState, FeedbackMode } from '../../model/types';
import { useCatalog } from '@/utils/catalogStore';
import { collectDeviceInfo } from '@/utils/diagnostics/collector';
import { loadInstalledMap } from '@/utils/installed-map';

async function loadAppVersion() {
  try {
    return String((await tauriApp.getVersion()) || '');
  } catch {
    return '';
  }
}

export default function useFeedbackDiagnostics(mode: FeedbackMode): FeedbackDiagnosticsState {
  const { items: catalogItems } = useCatalog();
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [installedMap, setInstalledMap] = useState<Record<string, string> | null>(null);
  const [appLog] = useState('');
  const [appVersion, setAppVersion] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (mode !== 'bug') {
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    const setIfActive = <T>(setter: (value: T) => void, value: T) => {
      if (cancelled) return;
      setter(value);
    };

    const loadDiagnostics = async () => {
      setLoading(true);
      const deviceInfo: DeviceInfo | null = await collectDeviceInfo().catch(() => null);
      setIfActive(setDevice, deviceInfo);

      const version = await loadAppVersion();
      setIfActive(setAppVersion, version);

      const loadedInstalledMap = await loadInstalledMap().catch(() => null);
      setIfActive(setInstalledMap, loadedInstalledMap);

      setIfActive(setLoading, false);
    };

    void loadDiagnostics();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const installedPackageGroups = useMemo(
    () => groupAndSortInstalledPackages(installedMap, catalogItems),
    [catalogItems, installedMap],
  );

  const installedPackages = useMemo(
    () => installedPackageGroups.flatMap((group) => group.items.map((item) => item.entry)),
    [installedPackageGroups],
  );

  return {
    device,
    installedPackages,
    installedPackageGroups,
    appLog,
    appVersion,
    loading,
  };
}
