import { EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import { surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import type useExtensionSettingsSection from '../hooks/useExtensionSettingsSection';

type HiddenItemsSettingsSectionProps = Pick<
  ReturnType<typeof useExtensionSettingsSection>,
  'extension' | 'packageNameById' | 'onUnblockPackage' | 'onUnblockAuthor'
>;

export default function HiddenItemsSettingsSection({
  extension,
  packageNameById,
  onUnblockPackage,
  onUnblockAuthor,
}: HiddenItemsSettingsSectionProps) {
  const { t } = useTranslation(['settings', 'common']);

  return (
    <CollapsibleSection storageKey="extensions:section:hidden" icon={EyeOff} title={t('extension.block.title')}>
      <div className="p-6 space-y-6">
        <p className={text.mutedXs}>{t('extension.block.description')}</p>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {t('extension.block.blockedAuthors')}
          </div>
          {extension.blockedAuthors.length === 0 ? (
            <div className={text.mutedXs}>{t('extension.block.noBlockedAuthors')}</div>
          ) : (
            <ul className="space-y-2">
              {extension.blockedAuthors.map((author) => (
                <li
                  key={author}
                  className={cn(surface.panelLgSubtle, 'flex items-center justify-between gap-3 px-3 py-2 text-sm')}
                >
                  <span className="min-w-0 truncate">{author}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    className="shrink-0 cursor-pointer"
                    onClick={() => onUnblockAuthor(author)}
                  >
                    {t('extension.block.unblock')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {t('extension.block.blockedPackages')}
          </div>
          {extension.blockedPackageIds.length === 0 ? (
            <div className={text.mutedXs}>{t('extension.block.noBlockedPackages')}</div>
          ) : (
            <ul className="space-y-2">
              {extension.blockedPackageIds.map((packageId) => (
                <li
                  key={packageId}
                  className={cn(surface.panelLgSubtle, 'flex items-center justify-between gap-3 px-3 py-2 text-sm')}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{packageNameById.get(packageId) || packageId}</span>
                    <span className="block truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                      {packageId}
                    </span>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    className="shrink-0 cursor-pointer"
                    onClick={() => onUnblockPackage(packageId)}
                  >
                    {t('extension.block.unblock')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </CollapsibleSection>
  );
}
