import { Info, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AppInfoSectionProps } from '../types';
import Button from '@/components/ui/Button';
import { surface, text } from '@/components/ui/_styles';
import { useAppUpdate } from '@/features/app-update/AppUpdateProvider';

const infoRowClass = 'flex justify-between items-center text-sm';

export default function AppInfoSection({ appVersion }: AppInfoSectionProps) {
  const { t } = useTranslation('settings');
  const { updateBusy, checkStatus, checkError, checkNow } = useAppUpdate();
  const checking = checkStatus === 'checking';
  const statusMessage = checking
    ? t('appInfo.checking')
    : checkStatus === 'upToDate'
      ? t('appInfo.upToDate')
      : checkStatus === 'error'
        ? checkError || t('appInfo.checkFailed')
        : '';

  return (
    <section className={surface.panelOverflow}>
      <div className={surface.sectionHeader}>
        <Info size={18} className="text-slate-500 dark:text-slate-400" />
        <h3 className={text.headingSmBold}>{t('sections.appInfo')}</h3>
      </div>
      <div className="p-5 space-y-4">
        <div className={infoRowClass}>
          <span className="text-slate-500 dark:text-slate-400">{t('appInfo.version')}</span>
          <span className="font-medium">{appVersion || '-'}</span>
        </div>
        <div className="space-y-2">
          <Button variant="secondary" size="sm" disabled={checking || updateBusy} onClick={() => void checkNow()}>
            <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
            {t('appInfo.checkUpdates')}
          </Button>
          {statusMessage ? (
            <p
              className={checkStatus === 'error' ? 'text-xs text-red-600 dark:text-red-400' : text.mutedXs}
              role="status"
            >
              {statusMessage}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <div className={infoRowClass}>
            <span className="text-slate-500 dark:text-slate-400">{t('appInfo.license')}</span>
            <span className="font-medium">MIT License</span>
          </div>
          <p className={text.mutedXsRelaxed}>{t('appInfo.licenseBody')}</p>
        </div>
      </div>
    </section>
  );
}
