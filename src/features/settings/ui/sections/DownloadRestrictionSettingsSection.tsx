import { useEffect, useState } from 'react';
import { Download, RotateCcw, Save } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import Input from '@/components/ui/Input';
import Label from '@/components/ui/Label';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import {
  DEFAULT_MAX_EXTRACT_SIZE_MB,
  MAX_MAX_EXTRACT_SIZE_MB,
  MIN_MAX_EXTRACT_SIZE_MB,
  DEFAULT_MAX_DOWNLOAD_SIZE_MB,
  MIN_MAX_DOWNLOAD_SIZE_MB,
  MAX_MAX_DOWNLOAD_SIZE_MB,
} from '@/utils/extensionSettings';
import type useExtensionSettingsSection from '../hooks/useExtensionSettingsSection';
import SettingToggleRow from './SettingToggleRow';

type DownloadRestrictionSettingsSectionProps = Pick<
  ReturnType<typeof useExtensionSettingsSection>,
  | 'extension'
  | 'onToggleAllowAviutlRoom'
  | 'onToggleAllowDirectUrl'
  | 'onToggleAllowGoogleDrive'
  | 'onToggleAllowBooth'
  | 'onToggleHideDownloadRestrictedPackages'
  | 'onToggleConfirmDeepLinkInstall'
  | 'onMaxExtractSizeMbChange'
  | 'onMaxDownloadSizeMbChange'
>;

function parseValidExtractSizeMb(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < MIN_MAX_EXTRACT_SIZE_MB || parsed > MAX_MAX_EXTRACT_SIZE_MB) {
    return null;
  }
  return parsed;
}

function formatGigabytesApprox(mb: number): string {
  const gb = mb / 1024;
  return Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`;
}

export default function DownloadRestrictionSettingsSection({
  extension,
  onToggleAllowAviutlRoom,
  onToggleAllowDirectUrl,
  onToggleAllowGoogleDrive,
  onToggleAllowBooth,
  onToggleHideDownloadRestrictedPackages,
  onToggleConfirmDeepLinkInstall,
  onMaxExtractSizeMbChange,
  onMaxDownloadSizeMbChange,
}: DownloadRestrictionSettingsSectionProps) {
  const { t } = useTranslation(['settings', 'common']);
  const [extractLimitDraft, setExtractLimitDraft] = useState(String(extension.maxExtractSizeMb));
  const [extractLimitError, setExtractLimitError] = useState('');
  const [downloadLimitDraft, setDownloadLimitDraft] = useState(String(extension.maxDownloadSizeMb));
  const [downloadLimitError, setDownloadLimitError] = useState('');

  useEffect(() => {
    setDownloadLimitDraft(String(extension.maxDownloadSizeMb));
    setDownloadLimitError('');
  }, [extension.maxDownloadSizeMb]);

  useEffect(() => {
    setExtractLimitDraft(String(extension.maxExtractSizeMb));
    setExtractLimitError('');
  }, [extension.maxExtractSizeMb]);

  const parsedDraft = parseValidExtractSizeMb(extractLimitDraft);
  const isDirty = parsedDraft !== null && parsedDraft !== extension.maxExtractSizeMb;

  const commitExtractLimit = (raw: string) => {
    const valid = parseValidExtractSizeMb(raw);
    if (valid === null) {
      setExtractLimitError(
        t('extension.download.maxExtractSize.invalidRange', {
          min: MIN_MAX_EXTRACT_SIZE_MB,
          max: MAX_MAX_EXTRACT_SIZE_MB,
        }),
      );
      return;
    }
    setExtractLimitError('');
    setExtractLimitDraft(String(valid));
    if (valid !== extension.maxExtractSizeMb) {
      onMaxExtractSizeMbChange(valid);
    }
  };

  const commitDownloadLimit = () => {
    const value = Number.parseInt(downloadLimitDraft.trim(), 10);
    if (
      !/^\d+$/.test(downloadLimitDraft.trim()) ||
      value < MIN_MAX_DOWNLOAD_SIZE_MB ||
      value > MAX_MAX_DOWNLOAD_SIZE_MB
    ) {
      setDownloadLimitError(
        t('extension.download.maxDownloadSize.invalidRange', {
          min: MIN_MAX_DOWNLOAD_SIZE_MB,
          max: MAX_MAX_DOWNLOAD_SIZE_MB,
        }),
      );
      return;
    }
    setDownloadLimitError('');
    if (value !== extension.maxDownloadSizeMb) onMaxDownloadSizeMbChange(value);
  };

  const resetExtractLimit = () => {
    setExtractLimitError('');
    setExtractLimitDraft(String(DEFAULT_MAX_EXTRACT_SIZE_MB));
    if (extension.maxExtractSizeMb !== DEFAULT_MAX_EXTRACT_SIZE_MB) {
      onMaxExtractSizeMbChange(DEFAULT_MAX_EXTRACT_SIZE_MB);
    }
  };

  return (
    <CollapsibleSection storageKey="extensions:section:download" icon={Download} title={t('extension.download.title')}>
      <div className="p-6 space-y-6">
        <p className={text.mutedXs}>{t('extension.download.description')}</p>

        <div className="space-y-4">
          <SettingToggleRow
            title={t('extension.download.allowAviutlRoom.title')}
            description={t('extension.download.allowAviutlRoom.description')}
            checked={extension.allowAviutlRoomDownloads}
            onToggle={() => onToggleAllowAviutlRoom(!extension.allowAviutlRoomDownloads)}
          />
          <SettingToggleRow
            title={t('extension.download.allowDirectUrl.title')}
            description={t('extension.download.allowDirectUrl.description')}
            checked={extension.allowDirectUrlDownloads}
            onToggle={() => onToggleAllowDirectUrl(!extension.allowDirectUrlDownloads)}
          />
          <SettingToggleRow
            title={t('extension.download.allowGoogleDrive.title')}
            description={t('extension.download.allowGoogleDrive.description')}
            checked={extension.allowGoogleDriveDownloads}
            onToggle={() => onToggleAllowGoogleDrive(!extension.allowGoogleDriveDownloads)}
          />
          <SettingToggleRow
            title={t('extension.download.allowBooth.title')}
            description={t('extension.download.allowBooth.description')}
            checked={extension.allowBoothDownloads}
            onToggle={() => onToggleAllowBooth(!extension.allowBoothDownloads)}
          />
        </div>

        <div className={cn(surface.sectionTopBorder, 'space-y-4 pt-4')}>
          <SettingToggleRow
            title={t('extension.download.hideRestrictedPackages.title')}
            description={t('extension.download.hideRestrictedPackages.description')}
            checked={extension.hideDownloadRestrictedPackages}
            onToggle={() => onToggleHideDownloadRestrictedPackages(!extension.hideDownloadRestrictedPackages)}
          />
          <SettingToggleRow
            title={t('extension.download.confirmDeepLinkInstall.title')}
            description={t('extension.download.confirmDeepLinkInstall.description')}
            checked={extension.confirmDeepLinkInstall}
            onToggle={() => onToggleConfirmDeepLinkInstall(!extension.confirmDeepLinkInstall)}
          />
        </div>

        <div className={cn(surface.sectionTopBorder, 'space-y-3 pt-4')}>
          <div>
            <Label spacing="default" htmlFor="extension-max-extract-size-mb">
              {t('extension.download.maxExtractSize.title')}
            </Label>
            <p className={text.mutedXs}>
              {t('extension.download.maxExtractSize.description', {
                min: MIN_MAX_EXTRACT_SIZE_MB,
                max: MAX_MAX_EXTRACT_SIZE_MB,
                defaultMb: DEFAULT_MAX_EXTRACT_SIZE_MB,
              })}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 sm:w-56">
              <Input
                id="extension-max-extract-size-mb"
                name="maxExtractSizeMb"
                type="number"
                inputMode="numeric"
                min={MIN_MAX_EXTRACT_SIZE_MB}
                max={MAX_MAX_EXTRACT_SIZE_MB}
                step={64}
                value={extractLimitDraft}
                onChange={(event) => {
                  setExtractLimitDraft(event.target.value);
                  if (extractLimitError) setExtractLimitError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitExtractLimit(extractLimitDraft);
                  }
                }}
                onBlur={() => {
                  if (extractLimitDraft.trim() !== String(extension.maxExtractSizeMb)) {
                    commitExtractLimit(extractLimitDraft);
                  }
                }}
                className="flex-1 cursor-text select-text"
              />
              <span className="shrink-0 text-sm font-medium text-slate-600 dark:text-slate-300">MB</span>
            </div>
            <div className={layout.wrapGap2}>
              <Button
                variant="secondary"
                size="default"
                type="button"
                className="cursor-pointer"
                disabled={!isDirty}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commitExtractLimit(extractLimitDraft)}
              >
                <Save size={16} />
                {t('extension.download.maxExtractSize.save')}
              </Button>
              <Button
                variant="secondary"
                size="default"
                type="button"
                className="cursor-pointer"
                disabled={extension.maxExtractSizeMb === DEFAULT_MAX_EXTRACT_SIZE_MB}
                title={t('extension.download.maxExtractSize.reset')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={resetExtractLimit}
              >
                <RotateCcw size={16} />
              </Button>
            </div>
          </div>
          {extractLimitError ? (
            <p className="text-xs text-red-600 dark:text-red-400">{extractLimitError}</p>
          ) : (
            <p className={text.mutedXs}>
              {t('extension.download.maxExtractSize.currentHint', {
                mb: extension.maxExtractSizeMb,
                gb: formatGigabytesApprox(extension.maxExtractSizeMb),
              })}
            </p>
          )}
        </div>

        <div className={cn(surface.sectionTopBorder, 'space-y-3 pt-4')}>
          <div>
            <Label spacing="default" htmlFor="extension-max-download-size-mb">
              {t('extension.download.maxDownloadSize.title')}
            </Label>
            <p className={text.mutedXs}>
              {t('extension.download.maxDownloadSize.description', {
                min: MIN_MAX_DOWNLOAD_SIZE_MB,
                max: MAX_MAX_DOWNLOAD_SIZE_MB,
                defaultMb: DEFAULT_MAX_DOWNLOAD_SIZE_MB,
              })}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 sm:w-56">
              <Input
                id="extension-max-download-size-mb"
                type="number"
                min={MIN_MAX_DOWNLOAD_SIZE_MB}
                max={MAX_MAX_DOWNLOAD_SIZE_MB}
                value={downloadLimitDraft}
                onChange={(event) => {
                  setDownloadLimitDraft(event.target.value);
                  setDownloadLimitError('');
                }}
                onBlur={commitDownloadLimit}
                className="flex-1 cursor-text select-text"
              />
              <span className="text-sm font-medium text-slate-600 dark:text-slate-300">MB</span>
            </div>
            <Button variant="secondary" type="button" onClick={commitDownloadLimit}>
              <Save size={16} />
              {t('extension.download.maxDownloadSize.save')}
            </Button>
          </div>
          {downloadLimitError ? <p className="text-xs text-red-600 dark:text-red-400">{downloadLimitError}</p> : null}
        </div>
      </div>
    </CollapsibleSection>
  );
}
