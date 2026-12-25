import { PanelLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { surface, text } from '@/components/ui/_styles';
import { SIDEBAR_VISIBILITY_GROUPS } from '@/layouts/app-shell/sidebarConfig';
import type useSidebarSettingsSection from '../hooks/useSidebarSettingsSection';
import SettingToggleRow from './SettingToggleRow';

type SidebarSettingsSectionProps = ReturnType<typeof useSidebarSettingsSection>;

export default function SidebarSettingsSection({ loaded, hiddenItemIdSet, onToggleItem }: SidebarSettingsSectionProps) {
  const { t } = useTranslation(['settings', 'nav', 'common']);

  return (
    <section className={surface.panelOverflow}>
      <div className={surface.sectionHeader}>
        <PanelLeft size={18} className="text-slate-500 dark:text-slate-400" />
        <h3 className={text.headingSmBold}>{t('sections.sidebar')}</h3>
      </div>
      <div className="p-6 space-y-6">
        <p className={text.mutedXs}>{t('sidebar.description')}</p>

        {!loaded ? (
          <div className={text.mutedXs}>{t('common:status.preparing')}</div>
        ) : (
          SIDEBAR_VISIBILITY_GROUPS.map((group) => (
            <div key={group.id} className="space-y-3">
              <h4 className="text-sm font-semibold">{t(`nav:${group.labelKey}`)}</h4>
              <div className="space-y-3">
                {group.items.map((item) => {
                  const isVisible = !hiddenItemIdSet.has(item.id);
                  return (
                    <div key={item.id} className="border-b border-slate-200 pb-3 dark:border-slate-800">
                      <SettingToggleRow
                        title={t(`nav:${item.labelKey}`)}
                        checked={isVisible}
                        onToggle={() => onToggleItem(item.id, !isVisible)}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
