import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { safeLog } from '../../model/helpers';
import type { SetupConfig } from '../../model/types';
import { loadSetupConfig } from '@/utils/catalogClient';

// 参照を安定させ setupConfig 未取得時に毎レンダー新しい配列を作らないようにする
const EMPTY_REQUIRED_PLUGIN_IDS: string[] = [];

export default function useInitSetupConfig() {
  const { t } = useTranslation('initSetup');
  const [setupConfig, setSetupConfig] = useState<SetupConfig | null>(null);
  const [setupError, setSetupError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { corePackageId, requiredPluginIds } = await loadSetupConfig({ timeoutMs: 10000 });
        if (cancelled) return;
        setSetupConfig({ corePackageId, requiredPluginIds });
        setSetupError('');
      } catch (fetchError) {
        if (!cancelled) {
          const detail = fetchError instanceof Error ? fetchError.message : String(fetchError);
          setSetupConfig(null);
          setSetupError(`${t('errors.networkRequired')}${detail ? ` (${detail})` : ''}`);
        }
        await safeLog('[init-window] setup config load failed', fetchError);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [t]);

  const requiredPluginIds = setupConfig?.requiredPluginIds ?? EMPTY_REQUIRED_PLUGIN_IDS;
  const corePackageId = setupConfig?.corePackageId ?? '';

  return {
    setupConfig,
    setupError,
    requiredPluginIds,
    corePackageId,
  };
}
