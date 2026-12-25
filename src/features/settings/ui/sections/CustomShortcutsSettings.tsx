import { useCallback, useEffect, useMemo, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { Ellipsis, Plus, SquarePlus, Trash2, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ShortcutKeyRecorder from '@/components/ShortcutKeyRecorder';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import Input from '@/components/ui/Input';
import { inputVariants } from '@/components/ui/Input';
import { layout, surface, text } from '@/components/ui/_styles';
import type { ZoneWorkspace } from '@/features/custom-launch/model/types';
import { SIDEBAR_SHORTCUT_ITEMS, resolveSidebarShortcutBinding } from '@/layouts/app-shell/sidebarConfig';
import { cn } from '@/lib/cn';
import {
  formatCustomShortcutKey,
  normalizeCustomShortcutIconNode,
  type CustomShortcut,
  type CustomShortcutActionType,
  type CustomShortcutIconNode,
  type CustomShortcutIconType,
} from '@/utils/customShortcuts';
import { CUSTOM_SHORTCUT_ICON_PRESETS, renderCustomShortcutIcon } from '@/utils/customShortcutIcons';
import { ipc } from '@/utils/invokeIpc';
import {
  DISABLED_SHORTCUT_BINDING,
  formatShortcutKeyBinding,
  isSameShortcutKeyBinding,
  type ShortcutKeyBinding,
} from '@/utils/shortcutKeys';
import { useSidebarShortcutOverrides } from '@/utils/sidebarShortcutOverrides';
import { toErrorMessage } from '../../model/helpers';
import useCustomShortcutsSettings from '../hooks/useCustomShortcutsSettings';

interface KeyBindingDraft {
  keyCode: string;
  keyCtrl: boolean;
  keyAlt: boolean;
  keyShift: boolean;
}

export default function CustomShortcutsSettings() {
  const { t } = useTranslation(['settings', 'nav', 'common']);
  const { loaded, shortcuts, onAdd, onUpdate, onRemove, onImportPng } = useCustomShortcutsSettings();
  const { overrides } = useSidebarShortcutOverrides();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [actionType, setActionType] = useState<CustomShortcutActionType>('url');
  const [actionValue, setActionValue] = useState('');
  const [actionArgs, setActionArgs] = useState('');
  const [workingDir, setWorkingDir] = useState('');
  const [iconType, setIconType] = useState<CustomShortcutIconType>('lucide');
  const [iconValue, setIconValue] = useState('globe');
  const [iconNode, setIconNode] = useState<CustomShortcutIconNode>([]);
  const [keyBinding, setKeyBinding] = useState<KeyBindingDraft | null>(null);
  const [zoneWorkspaces, setZoneWorkspaces] = useState<ZoneWorkspace[]>([]);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const loadWorkspaces = () => {
      void ipc
        .getZoneState()
        .then((state) => {
          if (!cancelled) setZoneWorkspaces(state.workspaces);
          return null;
        })
        .catch(() => undefined);
    };
    loadWorkspaces();
    let unlisten: (() => void) | null = null;
    void listen('zone-state-changed', () => {
      if (!cancelled) loadWorkspaces();
    })
      .then((off) => {
        if (cancelled) off();
        else unlisten = off;
        return null;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  const workspaceNameById = useMemo(
    () => new Map(zoneWorkspaces.map((ws) => [ws.id, ws.name || ws.id])),
    [zoneWorkspaces],
  );

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen<{ iconKey?: string; iconNode?: unknown }>('custom-shortcut-icon-selected', (event) => {
      const iconKey = String(event.payload?.iconKey || '').trim();
      if (!iconKey) return;
      setIconType('lucide');
      setIconValue(iconKey);
      setIconNode(normalizeCustomShortcutIconNode(event.payload?.iconNode));
      setFormError('');
    })
      .then((off) => {
        if (cancelled) off();
        else unlisten = off;
        return null;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  const findConflictName = useCallback(
    (candidate: ShortcutKeyBinding): string | null => {
      if (!candidate.code) return null;
      for (const item of SIDEBAR_SHORTCUT_ITEMS) {
        const resolved = resolveSidebarShortcutBinding(item.id, item.shortcut, overrides);
        if (isSameShortcutKeyBinding(resolved, candidate)) {
          return t(`nav:${item.labelKey}`);
        }
      }
      for (const shortcut of shortcuts) {
        if (editingId && shortcut.id === editingId) continue;
        if (
          isSameShortcutKeyBinding(
            {
              code: shortcut.keyCode,
              ctrl: shortcut.keyCtrl,
              alt: shortcut.keyAlt,
              shift: shortcut.keyShift,
            },
            candidate,
          )
        ) {
          return shortcut.name;
        }
      }
      return null;
    },
    [editingId, overrides, shortcuts, t],
  );

  const handleRecorderChange = useCallback(
    (next: ShortcutKeyBinding) => {
      const conflictName = findConflictName(next);
      if (conflictName) {
        setFormError(
          t('extension.customShortcuts.errors.duplicateKey', {
            key: formatShortcutKeyBinding(next),
            name: conflictName,
          }),
        );
        return;
      }
      setKeyBinding({
        keyCode: next.code,
        keyCtrl: next.ctrl,
        keyAlt: next.alt,
        keyShift: next.shift,
      });
      setFormError('');
    },
    [findConflictName, t],
  );

  const handleRecorderError = useCallback(() => {
    setFormError(t('extension.customShortcuts.errors.modifierRequired'));
  }, [t]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setActionType('url');
    setActionValue('');
    setActionArgs('');
    setWorkingDir('');
    setIconType('lucide');
    setIconValue('globe');
    setIconNode([]);
    setKeyBinding(null);
    setFormError('');
  };

  const browseTarget = async (directory = false) => {
    try {
      const selected = await tauriDialog.open({
        directory,
        multiple: false,
        title: t('extension.customShortcuts.actionLabel'),
        filters:
          !directory && actionType === 'launch'
            ? [{ name: 'Executable', extensions: ['exe', 'bat', 'cmd', 'lnk', 'ps1'] }]
            : undefined,
      });
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path === 'string' && path.trim()) setActionValue(path);
    } catch {
      setFormError(t(directory ? 'errors.directoryPickFailed' : 'errors.filePickFailed'));
    }
  };

  const browseWorkingDir = async () => {
    try {
      const selected = await tauriDialog.open({
        directory: true,
        multiple: false,
        title: t('extension.customShortcuts.workingDirLabel'),
      });
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path === 'string' && path.trim()) setWorkingDir(path);
    } catch {
      setFormError(t('errors.directoryPickFailed'));
    }
  };

  const pickPng = async () => {
    try {
      const selected = await tauriDialog.open({
        multiple: false,
        title: t('extension.customShortcuts.iconPngSelect'),
        filters: [{ name: 'PNG', extensions: ['png'] }],
      });
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path !== 'string' || !path.trim()) return;
      if (!/\.png$/i.test(path.trim())) {
        setFormError(t('extension.customShortcuts.errors.pngOnly'));
        return;
      }
      const imported = await onImportPng(path.trim());
      setIconType('png');
      setIconValue(imported);
      setIconNode([]);
      setFormError('');
    } catch (error: unknown) {
      setFormError(toErrorMessage(error, t('extension.customShortcuts.errors.pngOnly')));
    }
  };

  const startEdit = (shortcut: CustomShortcut) => {
    setEditingId(shortcut.id);
    setName(shortcut.name);
    setActionType(shortcut.actionType);
    setActionValue(shortcut.actionValue);
    setActionArgs(shortcut.actionArgs || '');
    setWorkingDir(shortcut.workingDir || '');
    setIconType(shortcut.iconType);
    setIconValue(shortcut.iconValue);
    setIconNode(shortcut.iconNode || []);
    setKeyBinding(
      shortcut.keyCode
        ? {
            keyCode: shortcut.keyCode,
            keyCtrl: Boolean(shortcut.keyCtrl),
            keyAlt: Boolean(shortcut.keyAlt),
            keyShift: Boolean(shortcut.keyShift),
          }
        : null,
    );
    setFormError('');
  };

  const submit = async () => {
    setFormError('');
    const trimmedName = name.trim();
    const trimmedValue = actionValue.trim();
    if (!trimmedName) {
      setFormError(t('extension.customShortcuts.errors.nameRequired'));
      return;
    }
    if (!trimmedValue) {
      setFormError(
        t(
          actionType === 'customLaunch'
            ? 'extension.customShortcuts.errors.workspaceRequired'
            : 'extension.customShortcuts.errors.actionValueRequired',
        ),
      );
      return;
    }
    if (keyBinding?.keyCode) {
      const candidate: ShortcutKeyBinding = {
        code: keyBinding.keyCode,
        ctrl: keyBinding.keyCtrl,
        alt: keyBinding.keyAlt,
        shift: keyBinding.keyShift,
      };
      const conflictName = findConflictName(candidate);
      if (conflictName) {
        setFormError(
          t('extension.customShortcuts.errors.duplicateKey', {
            key: formatShortcutKeyBinding(candidate),
            name: conflictName,
          }),
        );
        return;
      }
    }
    setBusy(true);
    try {
      const input = {
        name: trimmedName,
        actionType,
        actionValue: trimmedValue,
        actionArgs: actionType === 'launch' ? actionArgs : '',
        workingDir: actionType === 'launch' ? workingDir : '',
        iconType,
        iconValue: iconType === 'png' ? iconValue : iconValue || 'globe',
        iconNode: iconType === 'lucide' ? iconNode : [],
        keyCode: keyBinding?.keyCode ?? '',
        keyCtrl: keyBinding?.keyCtrl ?? false,
        keyAlt: keyBinding?.keyAlt ?? false,
        keyShift: keyBinding?.keyShift ?? false,
      };
      if (editingId) {
        await onUpdate(editingId, input);
      } else {
        await onAdd(input);
      }
      resetForm();
    } catch (error: unknown) {
      setFormError(toErrorMessage(error, t('common:errors.unknown')));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setFormError('');
    try {
      await onRemove(id);
      if (editingId === id) resetForm();
    } catch (error: unknown) {
      setFormError(toErrorMessage(error, t('common:errors.unknown')));
    }
  };

  const recorderBinding = useMemo<ShortcutKeyBinding>(
    () =>
      keyBinding
        ? {
            code: keyBinding.keyCode,
            ctrl: keyBinding.keyCtrl,
            alt: keyBinding.keyAlt,
            shift: keyBinding.keyShift,
          }
        : DISABLED_SHORTCUT_BINDING,
    [keyBinding],
  );

  return (
    <CollapsibleSection
      storageKey="extensions:section:custom-shortcuts"
      icon={SquarePlus}
      title={t('extension.customShortcuts.title')}
    >
      <div className="p-6 space-y-4">
        <p className={text.mutedXs}>{t('extension.customShortcuts.description')}</p>

        {!loaded ? (
          <div className={text.mutedXs}>{t('common:status.preparing')}</div>
        ) : shortcuts.length === 0 ? (
          <div className={text.mutedXs}>{t('extension.customShortcuts.empty')}</div>
        ) : (
          <ul className="space-y-2">
            {shortcuts.map((shortcut) => {
              const isEditing = editingId === shortcut.id;
              return (
                <li
                  key={shortcut.id}
                  className={cn(
                    surface.panelLgSubtle,
                    'flex items-center justify-between gap-3 px-3 py-2 text-sm',
                    isEditing && 'border-blue-400 dark:border-blue-500',
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                    onClick={() => startEdit(shortcut)}
                    aria-pressed={isEditing}
                  >
                    <span className={cn(layout.center, 'h-8 w-8 shrink-0 rounded-lg bg-slate-100 dark:bg-slate-800')}>
                      {renderCustomShortcutIcon(shortcut.iconType, shortcut.iconValue, shortcut.iconNode, 18)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{shortcut.name}</span>
                      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                        {formatCustomShortcutKey(shortcut) || '—'} /{' '}
                        {shortcut.actionType === 'customLaunch'
                          ? (workspaceNameById.get(shortcut.actionValue) ?? shortcut.actionValue)
                          : shortcut.actionValue}
                      </span>
                    </span>
                  </button>
                  <Button
                    variant="danger"
                    size="sm"
                    type="button"
                    className="shrink-0 cursor-pointer"
                    onClick={() => void remove(shortcut.id)}
                  >
                    <Trash2 size={14} /> {t('extension.customShortcuts.delete')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

        <div className={cn(surface.panelLgSubtle, 'space-y-3 p-4')}>
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {editingId ? t('extension.customShortcuts.editTitle') : t('extension.customShortcuts.add')}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="custom-shortcut-name">
              {t('extension.customShortcuts.nameLabel')}
            </label>
            <Input
              id="custom-shortcut-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('extension.customShortcuts.namePlaceholder')}
              className="cursor-text select-text"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="custom-shortcut-action-type">
              {t('extension.customShortcuts.actionLabel')}
            </label>
            <select
              id="custom-shortcut-action-type"
              value={actionType}
              onChange={(event) => {
                const nextType = event.target.value as CustomShortcutActionType;
                setActionType(nextType);
                if (nextType === 'customLaunch') {
                  setActionValue((prev) =>
                    zoneWorkspaces.some((ws) => ws.id === prev) ? prev : (zoneWorkspaces[0]?.id ?? ''),
                  );
                }
              }}
              className={cn(inputVariants(), 'cursor-pointer')}
            >
              <option value="url">{t('extension.customShortcuts.actionType.url')}</option>
              <option value="launch">{t('extension.customShortcuts.actionType.launch')}</option>
              <option value="openPath">{t('extension.customShortcuts.actionType.openPath')}</option>
              <option value="customLaunch">{t('extension.customShortcuts.actionType.customLaunch')}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="custom-shortcut-action-value">
              {t(`extension.customShortcuts.actionValue.${actionType}.label`)}
            </label>
            {actionType === 'customLaunch' ? (
              <div className="space-y-1.5">
                <select
                  id="custom-shortcut-action-value"
                  value={actionValue}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    setActionValue(nextId);
                    if (!name.trim()) {
                      const matched = zoneWorkspaces.find((ws) => ws.id === nextId);
                      if (matched?.name) setName(matched.name);
                    }
                  }}
                  className={cn(inputVariants(), 'cursor-pointer')}
                >
                  <option value="">{t('extension.customShortcuts.actionValue.customLaunch.placeholder')}</option>
                  {zoneWorkspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name || ws.id}
                    </option>
                  ))}
                  {actionValue && !workspaceNameById.has(actionValue) ? (
                    <option value={actionValue}>{actionValue}</option>
                  ) : null}
                </select>
                {zoneWorkspaces.length === 0 ? (
                  <div className={text.mutedXs}>{t('extension.customShortcuts.workspaceEmpty')}</div>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Input
                  id="custom-shortcut-action-value"
                  value={actionValue}
                  onChange={(event) => setActionValue(event.target.value)}
                  placeholder={t(`extension.customShortcuts.actionValue.${actionType}.placeholder`)}
                  className="flex-1 cursor-text select-text"
                />
                {actionType === 'launch' ? (
                  <Button
                    variant="secondary"
                    size="default"
                    type="button"
                    className="shrink-0 cursor-pointer"
                    onClick={() => void browseTarget(false)}
                  >
                    {t('extension.customShortcuts.browse')}
                  </Button>
                ) : null}
                {actionType === 'openPath' ? (
                  <>
                    <Button
                      variant="secondary"
                      size="default"
                      type="button"
                      className="shrink-0 cursor-pointer"
                      onClick={() => void browseTarget(false)}
                    >
                      {t('extension.customShortcuts.browseFile')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="default"
                      type="button"
                      className="shrink-0 cursor-pointer"
                      onClick={() => void browseTarget(true)}
                    >
                      {t('extension.customShortcuts.browseFolder')}
                    </Button>
                  </>
                ) : null}
              </div>
            )}
          </div>

          {actionType === 'launch' ? (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="custom-shortcut-action-args">
                  {t('extension.customShortcuts.actionArgsLabel')}
                </label>
                <Input
                  id="custom-shortcut-action-args"
                  value={actionArgs}
                  onChange={(event) => setActionArgs(event.target.value)}
                  placeholder={t('extension.customShortcuts.actionArgsPlaceholder')}
                  className="cursor-text select-text"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="custom-shortcut-working-dir">
                  {t('extension.customShortcuts.workingDirLabel')}
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id="custom-shortcut-working-dir"
                    value={workingDir}
                    onChange={(event) => setWorkingDir(event.target.value)}
                    placeholder={t('extension.customShortcuts.workingDirPlaceholder')}
                    className="flex-1 cursor-text select-text"
                  />
                  <Button
                    variant="secondary"
                    size="default"
                    type="button"
                    className="shrink-0 cursor-pointer"
                    onClick={() => void browseWorkingDir()}
                  >
                    {t('extension.customShortcuts.browse')}
                  </Button>
                </div>
              </div>
            </>
          ) : null}

          <div className="space-y-1.5">
            <div className="text-xs font-medium">{t('extension.customShortcuts.keyLabel')}</div>
            <div className="flex flex-wrap items-center gap-2">
              <ShortcutKeyRecorder
                binding={recorderBinding}
                onChange={handleRecorderChange}
                onError={handleRecorderError}
                placeholder={t('extension.customShortcuts.keyPlaceholder')}
                recordingText={t('extension.customShortcuts.keyRecording')}
              />
              {keyBinding ? (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  className="cursor-pointer"
                  onClick={() => setKeyBinding(null)}
                >
                  {t('extension.customShortcuts.keyClear')}
                </Button>
              ) : null}
            </div>
            <div className={text.mutedXs}>{t('extension.customShortcuts.keyHint')}</div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium">{t('extension.customShortcuts.iconLabel')}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t('extension.customShortcuts.iconPresetLabel')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CUSTOM_SHORTCUT_ICON_PRESETS.map((preset) => {
                const selected = iconType === 'lucide' && iconNode.length === 0 && iconValue === preset.key;
                const Icon = preset.icon;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    title={preset.key}
                    aria-label={preset.key}
                    aria-pressed={selected}
                    onClick={() => {
                      setIconType('lucide');
                      setIconValue(preset.key);
                      setIconNode([]);
                    }}
                    className={cn(
                      'flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border transition-colors',
                      selected
                        ? 'border-blue-500 bg-blue-50 text-blue-600 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-300'
                        : 'border-slate-200 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
                    )}
                  >
                    <Icon size={18} aria-hidden="true" />
                  </button>
                );
              })}
              {(() => {
                const isPresetSelected =
                  iconType === 'lucide' &&
                  iconNode.length === 0 &&
                  CUSTOM_SHORTCUT_ICON_PRESETS.some((preset) => preset.key === iconValue);
                const otherSelected = iconType === 'lucide' && !isPresetSelected;
                return (
                  <button
                    type="button"
                    title={t('extension.customShortcuts.other')}
                    aria-label={t('extension.customShortcuts.other')}
                    aria-pressed={otherSelected}
                    onClick={() => {
                      setFormError('');
                      void ipc.openIconPickerWindow().catch((error: unknown) => {
                        setFormError(toErrorMessage(error, t('common:errors.unknown')));
                      });
                    }}
                    className={cn(
                      'flex h-9 cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors',
                      otherSelected
                        ? 'border-blue-500 bg-blue-50 text-blue-600 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-300'
                        : 'border-slate-200 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
                    )}
                  >
                    {otherSelected ? (
                      renderCustomShortcutIcon('lucide', iconValue, iconNode, 16)
                    ) : (
                      <Ellipsis size={16} aria-hidden="true" />
                    )}
                    {t('extension.customShortcuts.other')}
                  </button>
                );
              })()}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                type="button"
                className="cursor-pointer"
                onClick={() => void pickPng()}
              >
                <Upload size={14} />{' '}
                {iconType === 'png' && iconValue
                  ? t('extension.customShortcuts.iconPngChange')
                  : t('extension.customShortcuts.iconPngSelect')}
              </Button>
              {iconType === 'png' && iconValue ? (
                <span className="flex min-w-0 items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="shrink-0">{renderCustomShortcutIcon(iconType, iconValue, iconNode, 18)}</span>
                  <span className="truncate">{t('extension.customShortcuts.iconPngPath', { path: iconValue })}</span>
                </span>
              ) : null}
            </div>
          </div>

          {formError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
              {formError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="default"
              type="button"
              className="cursor-pointer"
              disabled={busy}
              onClick={() => void submit()}
            >
              <Plus size={16} />{' '}
              {editingId ? t('extension.customShortcuts.update') : t('extension.customShortcuts.add')}
            </Button>
            {editingId ? (
              <Button variant="secondary" size="default" type="button" className="cursor-pointer" onClick={resetForm}>
                {t('extension.customShortcuts.cancel')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </CollapsibleSection>
  );
}
