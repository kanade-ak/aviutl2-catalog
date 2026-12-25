import { useTranslation } from 'react-i18next';
import { Smartphone } from 'lucide-react';
import { BUG_FIELDS } from '../../model/fieldNames';
import FeedbackToggleSwitch from '../components/FeedbackToggleSwitch';
import type { FeedbackEnvironmentSectionProps } from '../types';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { packageTypeKeyToTranslationKey } from '@/utils/query';

const envMetaBaseClass = 'mt-2 ml-1 space-y-1 border-l-2 border-slate-200 pl-2';
const envMetaTextClass = 'text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400';

export default function FeedbackEnvironmentSection({
  bug,
  loading,
  appVersion,
  pluginsCount,
  installedPackageGroups,
  device,
  onBugChange,
}: FeedbackEnvironmentSectionProps) {
  const { t } = useTranslation(['feedback', 'common']);
  return (
    <div className="space-y-4">
      <div className={text.inlineHeadingSm}>
        <Smartphone size={16} className="text-slate-500" />
        {t('feedback:environment.title')}
      </div>
      {loading ? (
        <div className={layout.pulseXs}>{t('feedback:shared.loading')}</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className={cn(surface.softSelectable, 'cursor-default')}>
            <label className={cn(layout.inlineGap3, 'cursor-pointer')}>
              <FeedbackToggleSwitch name={BUG_FIELDS.includeApp} checked={bug.includeApp} onChange={onBugChange} />
              <span className={text.labelSm}>{t('feedback:environment.includeApp')}</span>
            </label>
            {bug.includeApp ? (
              <div className={cn(envMetaBaseClass, envMetaTextClass)}>
                <div>Version: {appVersion || t('feedback:environment.unknownVersion')}</div>
                <div>{t('feedback:environment.packages', { count: pluginsCount })}</div>
                {installedPackageGroups.length > 0 ? (
                  <div className="custom-scrollbar mt-1.5 max-h-48 space-y-2 overflow-y-auto pr-1">
                    {installedPackageGroups.map((group) => (
                      <div key={group.typeKey} className="space-y-0.5">
                        <div className={text.semiboldMuted}>
                          [{t(`common:packageTypes.${packageTypeKeyToTranslationKey(group.typeKey)}`)}]
                        </div>
                        <ul className="space-y-0.5 pl-1">
                          {group.items.map((item) => (
                            <li key={item.id} className="flex items-baseline justify-between gap-2" title={item.entry}>
                              <span className="min-w-0 truncate">{item.name}</span>
                              {item.version ? (
                                <span className="shrink-0 font-mono text-[11px] opacity-80">{item.version}</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <label className={surface.softSelectable}>
            <div className={layout.inlineGap3}>
              <FeedbackToggleSwitch
                name={BUG_FIELDS.includeDevice}
                checked={bug.includeDevice}
                onChange={onBugChange}
              />
              <span className={text.labelSm}>{t('feedback:environment.includeDevice')}</span>
            </div>
            {bug.includeDevice ? (
              <div className={cn(envMetaBaseClass, envMetaTextClass, 'overflow-x-auto')}>
                {device?.os ? (
                  <div className="mb-1">
                    <div className={text.semiboldMuted}>[OS]</div>
                    <div>
                      {device.os.name} {device.os.version} ({device.os.arch})
                    </div>
                  </div>
                ) : null}
                {device?.cpu ? (
                  <div className="mb-1">
                    <div className={text.semiboldMuted}>[CPU]</div>
                    <div className="truncate" title={device.cpu.model}>
                      {device.cpu.model}
                    </div>
                    <div>
                      {t('feedback:environment.cores')}: {device.cpu.cores} / {t('feedback:environment.logical')}:{' '}
                      {device.cpu.logicalProcessors}
                    </div>
                    {device.cpu.maxClockMHz ? (
                      <div>
                        {t('feedback:environment.maxClock')}: {device.cpu.maxClockMHz} MHz
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {device?.gpu ? (
                  <div>
                    <div className={text.semiboldMuted}>[GPU]</div>
                    <div className="truncate" title={device.gpu.name}>
                      {device.gpu.name || device.gpu.vendor}
                    </div>
                    <div className="truncate" title={device.gpu.driver}>
                      {t('feedback:environment.driver')}: {device.gpu.driver}
                    </div>
                  </div>
                ) : null}
                {!device ? <div>{t('feedback:environment.unavailable')}</div> : null}
              </div>
            ) : null}
          </label>
        </div>
      )}
    </div>
  );
}
