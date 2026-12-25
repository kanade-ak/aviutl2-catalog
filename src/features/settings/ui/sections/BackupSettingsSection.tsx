import { useEffect, useState } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import * as tauriPath from '@tauri-apps/api/path';
import { Archive, FolderOpen, RotateCcw, Save } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import Input from '@/components/ui/Input';
import Label from '@/components/ui/Label';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { useAviutl2ProfilesStore } from '@/utils/aviutl2Profiles';
import { ipc } from '@/utils/invokeIpc';
import type useExtensionSettingsSection from '../hooks/useExtensionSettingsSection';
import SettingToggleRow from './SettingToggleRow';

type BackupSettingsSectionProps = Pick<
  ReturnType<typeof useExtensionSettingsSection>,
  'extension' | 'onToggleBackupMode' | 'onBackupDirChange'
>;

export default function BackupSettingsSection({
  extension,
  onToggleBackupMode,
  onBackupDirChange,
}: BackupSettingsSectionProps) {
  const { t } = useTranslation(['settings', 'common']);
  const { activeProfileId } = useAviutl2ProfilesStore();
  const [draft, setDraft] = useState(extension.backupDir);
  const [defaultDir, setDefaultDir] = useState('');

  useEffect(() => {
    setDraft(extension.backupDir);
  }, [extension.backupDir]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const dirs = await ipc.getAppDirs();
        const dataDir = typeof dirs?.aviutl2_data === 'string' ? dirs.aviutl2_data.trim() : '';
        if (!dataDir) return;
        const resolved = await tauriPath.join(dataDir, '.backup');
        if (!cancelled) setDefaultDir(resolved);
      } catch {
        // 既定パスの表示に失敗しても設定自体は使える
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProfileId]);

  const commit = (value: string) => {
    const next = value.trim();
    setDraft(next);
    if (next !== extension.backupDir) onBackupDirChange(next);
  };

  const browse = async () => {
    try {
      const selected = await tauriDialog.open({
        directory: true,
        multiple: false,
        title: t('extension.backup.dir.dialogTitle'),
      });
      const value = Array.isArray(selected) ? selected[0] : selected;
      if (typeof value === 'string' && value.trim()) commit(value);
    } catch {}
  };

  return (
    <CollapsibleSection storageKey="extensions:section:backup" icon={Archive} title={t('extension.backup.title')}>
      <div className="p-6 space-y-6">
        <p className={text.mutedXs}>{t('extension.backup.description')}</p>

        <SettingToggleRow
          title={t('extension.backup.mode.title')}
          description={t('extension.backup.mode.description')}
          checked={extension.backupMode}
          onToggle={() => onToggleBackupMode(!extension.backupMode)}
        />

        <div className={cn(surface.sectionTopBorder, 'space-y-3 pt-4')}>
          <div>
            <Label spacing="default" htmlFor="extension-backup-dir">
              {t('extension.backup.dir.title')}
            </Label>
            <p className={text.mutedXs}>{t('extension.backup.dir.description')}</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              id="extension-backup-dir"
              name="backupDir"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => commit(draft)}
              className="flex-1 cursor-text select-text"
              placeholder={defaultDir || t('extension.backup.dir.placeholder')}
            />
            <div className={layout.wrapGap2}>
              <Button
                variant="secondary"
                size="default"
                type="button"
                className="cursor-pointer"
                onClick={() => void browse()}
              >
                <FolderOpen size={16} />
                {t('common:actions.browse')}
              </Button>
              <Button
                variant="secondary"
                size="default"
                type="button"
                className="cursor-pointer"
                disabled={draft.trim() === extension.backupDir.trim()}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commit(draft)}
              >
                <Save size={16} />
                {t('extension.backup.dir.save')}
              </Button>
              <Button
                variant="secondary"
                size="default"
                type="button"
                className="cursor-pointer"
                disabled={!extension.backupDir}
                title={t('extension.backup.dir.reset')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commit('')}
              >
                <RotateCcw size={16} />
              </Button>
            </div>
          </div>
          <div className={text.mutedXs}>
            {t('extension.backup.dir.defaultPath')}{' '}
            {defaultDir ? <span className="font-mono select-text">{defaultDir}</span> : 'data\\.backup'}
          </div>
        </div>
      </div>
    </CollapsibleSection>
  );
}
