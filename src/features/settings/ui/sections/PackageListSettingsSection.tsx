import { LayoutGrid } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import { text } from '@/components/ui/_styles';
import type useExtensionSettingsSection from '../hooks/useExtensionSettingsSection';
import SettingToggleRow from './SettingToggleRow';

type PackageListSettingsSectionProps = Pick<
  ReturnType<typeof useExtensionSettingsSection>,
  'extension' | 'onToggleUseClassicPackageCard' | 'onToggleShowSearchOperatorSuggestions'
>;

export default function PackageListSettingsSection({
  extension,
  onToggleUseClassicPackageCard,
  onToggleShowSearchOperatorSuggestions,
}: PackageListSettingsSectionProps) {
  const { t } = useTranslation(['settings', 'common']);

  return (
    <CollapsibleSection
      storageKey="extensions:section:packageList"
      icon={LayoutGrid}
      title={t('extension.packageList.title')}
    >
      <div className="p-6 space-y-6">
        <p className={text.mutedXs}>{t('extension.packageList.description')}</p>

        <SettingToggleRow
          title={t('extension.packageList.useClassicCard.title')}
          description={t('extension.packageList.useClassicCard.description')}
          checked={extension.useClassicPackageCard}
          onToggle={() => onToggleUseClassicPackageCard(!extension.useClassicPackageCard)}
        />

        <SettingToggleRow
          title={t('extension.packageList.showSearchOperatorSuggestions.title')}
          description={t('extension.packageList.showSearchOperatorSuggestions.description')}
          checked={extension.showSearchOperatorSuggestions}
          onToggle={() => onToggleShowSearchOperatorSuggestions(!extension.showSearchOperatorSuggestions)}
        />
      </div>
    </CollapsibleSection>
  );
}
