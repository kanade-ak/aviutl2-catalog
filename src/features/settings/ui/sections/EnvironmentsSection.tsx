import { useState } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { Check, FolderOpen, HardDrive, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PortableMismatchAlert from '@/components/PortableMismatchAlert';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import Input from '@/components/ui/Input';
import Switch from '@/components/ui/Switch';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { ipc, type Aviutl2Profile } from '@/utils/invokeIpc';
import { usePortableDataDirCheck } from '@/utils/usePortableDataDirCheck';
import type { Aviutl2ProfileInput } from '../hooks/useAviutl2Profiles';

export interface EnvironmentsSectionProps {
  profiles: Aviutl2Profile[];
  activeProfileId: string;
  loaded: boolean;
  busy: boolean;
  onSwitch: (id: string) => Promise<boolean | void>;
  onAdd: (input: Aviutl2ProfileInput) => Promise<boolean | void>;
  onUpdate: (id: string, input: Aviutl2ProfileInput) => Promise<boolean | void>;
  onRemove: (id: string) => Promise<boolean | void>;
}

export default function EnvironmentsSection({
  profiles,
  activeProfileId,
  loaded,
  busy,
  onSwitch,
  onAdd,
  onUpdate,
  onRemove,
}: EnvironmentsSectionProps) {
  const { t } = useTranslation(['settings', 'common']);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [root, setRoot] = useState('');
  const [portable, setPortable] = useState(false);
  const [formError, setFormError] = useState('');
  const hasPortableDataDir = usePortableDataDirCheck(root);
  const portableMismatch = hasPortableDataDir && !portable;

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setRoot('');
    setPortable(false);
    setFormError('');
  };

  const startEdit = (profile: Aviutl2Profile) => {
    setEditingId(profile.id);
    setName(profile.name);
    setRoot(profile.aviutl2Root);
    setPortable(Boolean(profile.isPortableMode));
    setFormError('');
  };

  const pickRoot = async () => {
    try {
      const selected = await tauriDialog.open({
        directory: true,
        multiple: false,
        title: t('environments.rootDialogTitle'),
      });
      const value = Array.isArray(selected) ? selected[0] : selected;
      if (typeof value === 'string' && value.trim()) {
        setRoot(value);
        if (await ipc.hasAviutl2PortableDataDir({ root: value }).catch(() => false)) {
          setPortable(true);
        }
        setFormError('');
      }
    } catch {
      setFormError(t('errors.directoryPickFailed'));
    }
  };

  const submit = async () => {
    const trimmedRoot = root.trim();
    if (!trimmedRoot) {
      setFormError(t('environments.rootRequired'));
      return;
    }
    setFormError('');
    const input: Aviutl2ProfileInput = {
      name: name.trim(),
      aviutl2Root: trimmedRoot,
      isPortableMode: portable,
    };
    const ok = editingId ? await onUpdate(editingId, input) : await onAdd(input);
    if (ok !== false) {
      resetForm();
    }
  };

  return (
    <CollapsibleSection
      storageKey="extensions:section:environments"
      icon={HardDrive}
      title={t('sections.environments')}
    >
      <div className="p-6 space-y-5">
        <p className={text.mutedXs}>{t('environments.description')}</p>

        {!loaded ? (
          <div className={text.mutedXs}>{t('common:status.preparing')}</div>
        ) : profiles.length === 0 ? (
          <div className={text.mutedXs}>{t('environments.empty')}</div>
        ) : (
          <div className="space-y-3">
            {profiles.map((profile) => {
              const isActive = profile.id === activeProfileId;
              return (
                <div
                  key={profile.id}
                  className={cn(surface.panelLgSubtle, 'p-4', isActive && 'border-blue-300 dark:border-blue-700')}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className={cn(layout.wrapItemsGap2, 'text-sm font-semibold')}>
                        <span className="truncate">{profile.name}</span>
                        {isActive ? (
                          <Badge variant="primary" size="sm" shape="pill">
                            {t('environments.active')}
                          </Badge>
                        ) : null}
                        {profile.isPortableMode ? (
                          <Badge variant="neutral" size="sm" shape="pill">
                            {t('environments.portableBadge')}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="break-all font-mono text-xs text-slate-500 select-text dark:text-slate-400">
                        {profile.aviutl2Root}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {!isActive ? (
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          className="cursor-pointer"
                          disabled={busy}
                          onClick={() => void onSwitch(profile.id)}
                        >
                          <Check size={14} /> {t('environments.use')}
                        </Button>
                      ) : null}
                      <Button
                        variant="secondary"
                        size="sm"
                        type="button"
                        className="cursor-pointer"
                        disabled={busy}
                        onClick={() => startEdit(profile)}
                      >
                        <Pencil size={14} /> {t('environments.edit')}
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        type="button"
                        className="cursor-pointer"
                        disabled={busy || isActive}
                        title={isActive ? t('environments.activeCannotRemove') : undefined}
                        onClick={() => void onRemove(profile.id)}
                      >
                        <Trash2 size={14} /> {t('environments.delete')}
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className={cn(surface.panelLgSubtle, 'space-y-4 p-4')}>
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">
              {editingId ? t('environments.editTitle') : t('environments.addTitle')}
            </h4>
            {editingId ? (
              <Button variant="ghost" size="sm" type="button" className="cursor-pointer" onClick={resetForm}>
                <X size={14} /> {t('environments.cancel')}
              </Button>
            ) : null}
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="settings-environment-name">
              {t('environments.nameLabel')}
            </label>
            <Input
              id="settings-environment-name"
              name="environmentName"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="cursor-text select-text"
              placeholder={t('environments.namePlaceholder')}
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="settings-environment-root">
              {t('environments.rootLabel')}
            </label>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                id="settings-environment-root"
                name="environmentRoot"
                value={root}
                onChange={(event) => setRoot(event.target.value)}
                className="flex-1 cursor-text select-text"
                placeholder={t('environments.rootPlaceholder')}
              />
              <Button
                variant="secondary"
                size="default"
                type="button"
                className="cursor-pointer"
                onClick={() => void pickRoot()}
              >
                <FolderOpen size={16} />
                {t('common:actions.browse')}
              </Button>
            </div>
          </div>

          <div className={cn(layout.rowBetween, 'gap-4')}>
            <div className="flex-1 text-sm font-medium">{t('environments.portableLabel')}</div>
            <Switch
              checked={portable}
              onCheckedChange={(next) => setPortable(Boolean(next))}
              className="shrink-0 cursor-pointer"
              aria-label={t('environments.portableLabel')}
            />
          </div>
          {portableMismatch ? (
            <PortableMismatchAlert
              message={t('app.portableMode.mismatchWarning')}
              actionLabel={t('app.portableMode.switchToPortable')}
              onSwitch={() => setPortable(true)}
            />
          ) : null}

          {formError ? <div className="text-xs text-red-600 dark:text-red-400">{formError}</div> : null}

          <div className="flex justify-end">
            <Button
              variant="primary"
              size="default"
              type="button"
              className="cursor-pointer"
              disabled={busy}
              onClick={() => void submit()}
            >
              {editingId ? <Check size={16} /> : <Plus size={16} />}
              {editingId ? t('environments.save') : t('environments.add')}
            </Button>
          </div>
        </div>
      </div>
    </CollapsibleSection>
  );
}
