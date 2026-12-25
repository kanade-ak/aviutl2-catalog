import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { AppWindow, FolderOpen, LayoutGrid, Monitor, Play, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ErrorDialog from '@/components/ErrorDialog';
import { Alert } from '@/components/ui/Alert';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { page, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { formatCommandLineArgs, splitCommandLineArgs } from '@/utils/customShortcuts';
import { ipc } from '@/utils/invokeIpc';
import { toErrorMessage } from '@/features/settings/model/helpers';
import InstalledAppPickerModal from './InstalledAppPickerModal';
import RunningWindowPickerModal from './RunningWindowPickerModal';
import type {
  Zone,
  ZoneBrowserKind,
  ZoneHotkeyStatus,
  ZoneInstalledAppInfo,
  ZoneLaunchItem,
  ZoneLaunchResult,
  ZoneLaunchTarget,
  ZoneMonitorInfo,
  ZoneRunningWindowInfo,
  ZoneWorkspace,
} from '../model/types';

function newId(): string {
  return crypto.randomUUID();
}

function toPercent(v: number): string {
  return `${Math.round(v * 100)}%`;
}

function percentText(zone: Zone): string {
  return `x ${toPercent(zone.rect.x)} / y ${toPercent(zone.rect.y)} / w ${toPercent(zone.rect.w)} / h ${toPercent(zone.rect.h)}`;
}

function statusMap(list: ZoneHotkeyStatus[]): Record<string, ZoneHotkeyStatus> {
  return Object.fromEntries(list.map((s) => [s.workspaceId, s]));
}

function monitorLabel(zone: Zone): string {
  return zone.monitor || `display-${zone.monitorIndex}`;
}

function isAppsFolderPath(path: string): boolean {
  return /^shell:appsfolder[\\/]/i.test(path.trim());
}

function deriveProcessNameFromPath(path: string): string {
  const trimmed = path.trim().replace(/^"+|"+$/g, '');
  if (!trimmed || isAppsFolderPath(trimmed)) return '';
  const parts = trimmed.split(/[\\/]/);
  return (parts[parts.length - 1] ?? '').trim();
}

function stemFromName(name: string): string {
  return name.replace(/\.[^.]+$/, '').trim();
}

function nextZoneNameForApp(existingZones: readonly Zone[], exeName: string, fallbackPrefix: string): string {
  const stem = stemFromName(exeName) || fallbackPrefix;
  const used = new Set(existingZones.map((z) => z.name.trim().toLowerCase()));
  if (!used.has(stem.toLowerCase())) return stem;
  let index = 2;
  while (used.has(`${stem} ${index}`.toLowerCase())) {
    index += 1;
  }
  return `${stem} ${index}`;
}

interface ItemEditorProps {
  item: ZoneLaunchItem;
  zones: Zone[];
  disabled: boolean;
  onChange: (next: ZoneLaunchItem) => void;
  onRemove: () => void;
  onTest: () => void;
  onError: (message: string) => void;
}

function ItemEditor({ item, zones, disabled, onChange, onRemove, onTest, onError }: ItemEditorProps) {
  const { t } = useTranslation(['settings', 'common']);
  const target = item.target;
  const skipWindowPlacement = target.type === 'app' && target.skipWindowPlacement === true;
  const [argsText, setArgsText] = useState(target.type === 'app' ? formatCommandLineArgs(target.args) : '');

  useEffect(() => {
    if (target.type === 'app') {
      setArgsText(formatCommandLineArgs(target.args));
    }
    // 入力中の空白や引用符を保持するためアイテム/種別切り替え時のみ同期する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, target.type]);

  const setTarget = (next: ZoneLaunchTarget) => onChange({ ...item, target: next });

  const browseApp = async () => {
    if (target.type !== 'app') return;
    try {
      const selected = await tauriDialog.open({
        multiple: false,
        title: t('customLaunch.item.appPath'),
        filters: [{ name: 'Executable', extensions: ['exe', 'bat', 'cmd', 'lnk'] }],
      });
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path === 'string' && path.trim()) {
        const nextProcessName = deriveProcessNameFromPath(path);
        const nextDisplayName = (target.displayName ?? '').trim() || stemFromName(nextProcessName);
        setTarget({ ...target, path, processName: nextProcessName, displayName: nextDisplayName });
      }
    } catch {
      onError(t('errors.filePickFailed'));
    }
  };

  const browseWorkingDir = async () => {
    if (target.type !== 'app') return;
    try {
      const selected = await tauriDialog.open({
        directory: true,
        multiple: false,
        title: t('customLaunch.item.workingDir'),
      });
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path === 'string' && path.trim()) setTarget({ ...target, workingDir: path });
    } catch {
      onError(t('errors.directoryPickFailed'));
    }
  };

  return (
    <div className={cn(surface.panelLgSubtle, 'space-y-2.5 p-3')}>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={t('customLaunch.item.typeLabel')}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          value={target.type}
          onChange={(e) => {
            const type = e.target.value;
            setTarget(
              type === 'url'
                ? { type: 'url', url: '', browser: 'default', appWindow: false, displayName: target.displayName ?? '' }
                : {
                    type: 'app',
                    path: '',
                    args: [],
                    workingDir: '',
                    displayName: target.displayName ?? '',
                    processName: '',
                  },
            );
          }}
        >
          <option value="app">{t('customLaunch.item.typeApp')}</option>
          <option value="url">{t('customLaunch.item.typeUrl')}</option>
        </select>

        <select
          aria-label={t('customLaunch.item.zoneLabel')}
          className="h-9 min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          value={skipWindowPlacement ? '' : item.zoneId}
          disabled={skipWindowPlacement}
          onChange={(e) => onChange({ ...item, zoneId: e.target.value })}
        >
          <option value="">
            {skipWindowPlacement ? t('customLaunch.item.zoneNotRequired') : t('customLaunch.item.zoneUnselected')}
          </option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name} — {monitorLabel(z)}
            </option>
          ))}
        </select>

        <Button
          variant="secondary"
          size="sm"
          type="button"
          className="cursor-pointer"
          onClick={onTest}
          disabled={disabled}
        >
          <Play size={14} /> {t('customLaunch.item.testLaunch')}
        </Button>
        <Button
          variant="danger"
          size="sm"
          type="button"
          className="cursor-pointer"
          onClick={onRemove}
          disabled={disabled}
        >
          <Trash2 size={14} /> {t('customLaunch.delete')}
        </Button>
      </div>

      {target.type === 'app' ? (
        <div className="space-y-2">
          {(() => {
            const resolvedProcessName = (target.processName ?? '').trim() || deriveProcessNameFromPath(target.path);
            const appsFolder = isAppsFolderPath(target.path);
            return (
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-24 shrink-0 text-xs text-slate-500 dark:text-slate-400">
                  {t('customLaunch.item.displayName')}
                </span>
                <Input
                  className="min-w-[160px] flex-1 cursor-text select-text"
                  placeholder={t('customLaunch.item.displayNamePlaceholder')}
                  value={target.displayName ?? ''}
                  onChange={(e) => setTarget({ ...target, displayName: e.target.value })}
                />
                {resolvedProcessName ? (
                  <Badge
                    variant="neutral"
                    size="sm"
                    shape="pill"
                    className="shrink-0 font-mono"
                    title={t('customLaunch.item.processName')}
                  >
                    {resolvedProcessName}
                  </Badge>
                ) : null}
                {appsFolder ? (
                  <Badge variant="primary" size="sm" shape="pill" className="shrink-0">
                    {t('customLaunch.picker.uwpApp')}
                  </Badge>
                ) : null}
              </div>
            );
          })()}
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs text-slate-500 dark:text-slate-400">
              {t('customLaunch.item.appPath')}
            </span>
            <Input
              className="flex-1 cursor-text select-text"
              placeholder="C:\Program Files\...\app.exe"
              value={target.path}
              onChange={(e) => {
                const nextPath = e.target.value;
                const nextProcessName = isAppsFolderPath(nextPath)
                  ? isAppsFolderPath(target.path)
                    ? (target.processName ?? '')
                    : ''
                  : deriveProcessNameFromPath(nextPath);
                setTarget({ ...target, path: nextPath, processName: nextProcessName });
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              type="button"
              className="shrink-0 cursor-pointer"
              onClick={() => void browseApp()}
            >
              <FolderOpen size={14} /> {t('common:actions.browse')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs text-slate-500 dark:text-slate-400">
              {t('customLaunch.item.args')}
            </span>
            <Input
              className="flex-1 cursor-text select-text"
              placeholder='--foo "C:\path\to\file"'
              value={argsText}
              onChange={(e) => {
                setArgsText(e.target.value);
                setTarget({ ...target, args: splitCommandLineArgs(e.target.value) });
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs text-slate-500 dark:text-slate-400">
              {t('customLaunch.item.workingDir')}
            </span>
            <Input
              className="flex-1 cursor-text select-text"
              placeholder={t('customLaunch.item.workingDirPlaceholder')}
              value={target.workingDir}
              onChange={(e) => setTarget({ ...target, workingDir: e.target.value })}
            />
            <Button
              variant="secondary"
              size="sm"
              type="button"
              className="shrink-0 cursor-pointer"
              onClick={() => void browseWorkingDir()}
            >
              <FolderOpen size={14} /> {t('common:actions.browse')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="w-24 shrink-0" />
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={target.skipWindowPlacement === true}
                onChange={(e) => setTarget({ ...target, skipWindowPlacement: e.target.checked })}
              />
              {t('customLaunch.item.skipWindowPlacement')}
            </label>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs text-slate-500 dark:text-slate-400">
              {t('customLaunch.item.displayName')}
            </span>
            <Input
              className="flex-1 cursor-text select-text"
              placeholder={t('customLaunch.item.urlDisplayNamePlaceholder')}
              value={target.displayName ?? ''}
              onChange={(e) => setTarget({ ...target, displayName: e.target.value })}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs text-slate-500 dark:text-slate-400">URL</span>
            <Input
              className="flex-1 cursor-text select-text"
              placeholder="https://example.com"
              value={target.url}
              onChange={(e) => setTarget({ ...target, url: e.target.value })}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="w-24 shrink-0 text-xs text-slate-500 dark:text-slate-400">
              {t('customLaunch.item.browser')}
            </span>
            <select
              aria-label={t('customLaunch.item.browser')}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              value={target.browser}
              onChange={(e) => {
                const browser = e.target.value as ZoneBrowserKind;
                const supportsAppWindow = browser === 'edge' || browser === 'chrome';
                setTarget({ ...target, browser, appWindow: supportsAppWindow ? target.appWindow : false });
              }}
            >
              <option value="default">{t('customLaunch.item.browserDefault')}</option>
              <option value="edge">Microsoft Edge</option>
              <option value="chrome">Google Chrome</option>
              <option value="firefox">Mozilla Firefox</option>
            </select>
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={target.appWindow}
                disabled={target.browser !== 'edge' && target.browser !== 'chrome'}
                onChange={(e) => setTarget({ ...target, appWindow: e.target.checked })}
              />
              {t('customLaunch.item.appWindow')}
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

interface WorkspaceCardProps {
  workspace: ZoneWorkspace;
  zones: Zone[];
  status: ZoneHotkeyStatus | undefined;
  dirty: boolean;
  busy: boolean;
  onChange: (updater: (ws: ZoneWorkspace) => ZoneWorkspace) => void;
  onSave: () => void;
  onDelete: () => void;
  onLaunch: () => void;
  onTestItem: (itemId: string) => void;
  onOpenInstalledAppPicker: () => void;
  onOpenProcessPicker: () => void;
  onError: (message: string) => void;
}

function WorkspaceCard({
  workspace,
  zones,
  status,
  dirty,
  busy,
  onChange,
  onSave,
  onDelete,
  onLaunch,
  onTestItem,
  onOpenInstalledAppPicker,
  onOpenProcessPicker,
  onError,
}: WorkspaceCardProps) {
  const { t } = useTranslation('settings');
  const trimmedHotkey = (workspace.hotkey ?? '').trim();
  const statusMatches = Boolean(status && status.hotkey === trimmedHotkey);

  const addItem = () => {
    const item: ZoneLaunchItem = {
      id: newId(),
      zoneId: zones[0]?.id ?? '',
      target: { type: 'app', path: '', args: [], workingDir: '', displayName: '', processName: '' },
    };
    onChange((ws) => ({ ...ws, items: [...ws.items, item] }));
  };

  const updateItem = (itemId: string, next: ZoneLaunchItem) =>
    onChange((ws) => ({ ...ws, items: ws.items.map((it) => (it.id === itemId ? next : it)) }));

  const removeItem = (itemId: string) =>
    onChange((ws) => ({ ...ws, items: ws.items.filter((it) => it.id !== itemId) }));

  return (
    <div className={cn(surface.panelLgSubtle, 'space-y-3 p-4')}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="min-w-[180px] flex-1 cursor-text font-semibold select-text"
          value={workspace.name}
          placeholder={t('customLaunch.workspace.namePlaceholder')}
          onChange={(e) => onChange((ws) => ({ ...ws, name: e.target.value }))}
        />
        <div className="flex min-w-[240px] flex-1 items-center gap-2">
          <Input
            className="flex-1 cursor-text font-mono text-xs select-text"
            placeholder={t('customLaunch.workspace.hotkeyPlaceholder')}
            value={workspace.hotkey ?? ''}
            onChange={(e) => onChange((ws) => ({ ...ws, hotkey: e.target.value.trim() ? e.target.value : null }))}
          />
          {!trimmedHotkey ? (
            <Badge variant="neutral" size="sm" shape="pill">
              {t('customLaunch.workspace.noHotkey')}
            </Badge>
          ) : dirty || !statusMatches ? (
            <Badge variant="neutral" size="sm" shape="pill">
              {t('customLaunch.workspace.unsaved')}
            </Badge>
          ) : status?.ok ? (
            <Badge variant="success" size="sm" shape="pill">
              {t('customLaunch.workspace.registered')}
            </Badge>
          ) : (
            <Badge variant="danger" size="sm" shape="pill" title={status?.error ?? ''}>
              {status?.error ?? t('customLaunch.workspace.registerFailed')}
            </Badge>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            type="button"
            className="cursor-pointer"
            onClick={onSave}
            disabled={busy}
          >
            <Save size={14} /> {t('customLaunch.save')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="button"
            className="cursor-pointer"
            onClick={onLaunch}
            disabled={busy}
          >
            <Play size={14} /> {t('customLaunch.launch')}
          </Button>
          <Button
            variant="danger"
            size="sm"
            type="button"
            className="cursor-pointer"
            onClick={onDelete}
            disabled={busy}
          >
            <Trash2 size={14} /> {t('customLaunch.delete')}
          </Button>
        </div>
      </div>

      {workspace.items.length === 0 ? (
        <p className={text.mutedXs}>{t('customLaunch.workspace.emptyItems')}</p>
      ) : (
        <div className="space-y-2">
          {workspace.items.map((item) => (
            <ItemEditor
              key={item.id}
              item={item}
              zones={zones}
              disabled={busy}
              onChange={(next) => updateItem(item.id, next)}
              onRemove={() => removeItem(item.id)}
              onTest={() => onTestItem(item.id)}
              onError={onError}
            />
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          type="button"
          className="cursor-pointer"
          onClick={addItem}
          disabled={busy}
        >
          <Plus size={14} /> {t('customLaunch.workspace.addItem')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          type="button"
          className="cursor-pointer"
          onClick={onOpenInstalledAppPicker}
          disabled={busy}
        >
          <LayoutGrid size={14} /> {t('customLaunch.installedPicker.openButton')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          type="button"
          className="cursor-pointer"
          onClick={onOpenProcessPicker}
          disabled={busy}
        >
          <AppWindow size={14} /> {t('customLaunch.picker.openButton')}
        </Button>
      </div>
    </div>
  );
}

export default function CustomLaunchPage() {
  const { t } = useTranslation(['settings', 'common']);
  const [zones, setZones] = useState<Zone[]>([]);
  const [monitors, setMonitors] = useState<ZoneMonitorInfo[]>([]);
  const [workspaces, setWorkspaces] = useState<ZoneWorkspace[]>([]);
  const [statuses, setStatuses] = useState<Record<string, ZoneHotkeyStatus>>({});
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(() => new Set());
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [pickerWorkspaceId, setPickerWorkspaceId] = useState<string | null>(null);
  const [installedPickerWorkspaceId, setInstalledPickerWorkspaceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [success, setSuccess] = useState('');
  const successTimerRef = useRef<number | null>(null);
  const dirtyIdsRef = useRef<Set<string>>(dirtyIds);
  dirtyIdsRef.current = dirtyIds;

  useEffect(() => {
    return () => {
      if (successTimerRef.current !== null) window.clearTimeout(successTimerRef.current);
    };
  }, []);

  const showSuccess = useCallback((message: string) => {
    setWarning('');
    setSuccess(message);
    if (successTimerRef.current !== null) window.clearTimeout(successTimerRef.current);
    successTimerRef.current = window.setTimeout(() => {
      setSuccess('');
      successTimerRef.current = null;
    }, 4000);
  }, []);

  const showWarning = useCallback((message: string) => {
    setSuccess('');
    if (successTimerRef.current !== null) {
      window.clearTimeout(successTimerRef.current);
      successTimerRef.current = null;
    }
    setWarning(message);
  }, []);

  const setWorkspaceBusy = useCallback((id: string, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const markDirty = useCallback((id: string, dirty: boolean) => {
    setDirtyIds((prev) => {
      const next = new Set(prev);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const syncStateFromBackend = useCallback(async () => {
    try {
      const s = await ipc.getZoneState();
      const validZoneIds = new Set(s.zones.map((z) => z.id));
      setZones(s.zones);
      setMonitors(s.monitors);
      setStatuses(statusMap(s.hotkeyStatuses));
      // 削除済みゾーンを参照するアイテムは UI 上も掃除し未編集のワークスペースは最新値で同期する
      setWorkspaces((prev) => {
        const byId = new Map(s.workspaces.map((ws) => [ws.id, ws]));
        const next: ZoneWorkspace[] = [];
        for (const ws of prev) {
          if (dirtyIdsRef.current.has(ws.id)) {
            next.push({ ...ws, items: ws.items.filter((it) => !it.zoneId || validZoneIds.has(it.zoneId)) });
          } else {
            const fresh = byId.get(ws.id);
            if (fresh) next.push(fresh);
          }
          byId.delete(ws.id);
        }
        for (const added of byId.values()) {
          next.push(added);
        }
        return next;
      });
    } catch (err) {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    }
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const s = await ipc.getZoneState();
        if (cancelled) return;
        setZones(s.zones);
        setMonitors(s.monitors);
        setWorkspaces(s.workspaces);
        setStatuses(statusMap(s.hotkeyStatuses));
      } catch (err) {
        if (!cancelled) setError(toErrorMessage(err, t('common:errors.unknown')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    let offState: (() => void) | null = null;
    let offLaunch: (() => void) | null = null;
    void listen('zone-state-changed', () => {
      if (!cancelled) void syncStateFromBackend();
    })
      .then((off) => {
        if (cancelled) off();
        else offState = off;
        return null;
      })
      .catch(() => undefined);

    void listen<ZoneLaunchResult>('zone-launch-result', (event) => {
      if (cancelled) return;
      if (!event.payload.ok) {
        setError(event.payload.message);
      } else if (event.payload.partial) {
        // 起動自体は成功したがウィンドウ配置をスキップ/未検出の警告結果を区別表示する
        showWarning(event.payload.message);
      } else {
        showSuccess(event.payload.message);
      }
    })
      .then((off) => {
        if (cancelled) off();
        else offLaunch = off;
        return null;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (offState) offState();
      if (offLaunch) offLaunch();
    };
  }, [showSuccess, showWarning, syncStateFromBackend, t]);

  const handleOpenOverlay = async () => {
    setError('');
    try {
      await ipc.openZoneOverlay();
    } catch (err) {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    }
  };

  const handleAddWorkspace = () => {
    const id = newId();
    const ws: ZoneWorkspace = {
      id,
      name: t('customLaunch.workspace.defaultName', { index: workspaces.length + 1 }),
      hotkey: null,
      items: [],
    };
    setWorkspaces((prev) => [...prev, ws]);
    markDirty(id, true);
  };

  const updateWorkspace = (id: string, updater: (ws: ZoneWorkspace) => ZoneWorkspace) => {
    setWorkspaces((prev) => prev.map((ws) => (ws.id === id ? updater(ws) : ws)));
    markDirty(id, true);
  };

  const persistWorkspace = async (ws: ZoneWorkspace) => {
    const normalized: ZoneWorkspace = {
      ...ws,
      hotkey: ws.hotkey?.trim() ? ws.hotkey.trim() : null,
    };
    const list = await ipc.saveZoneWorkspace({ workspace: normalized });
    setStatuses(statusMap(list));
    markDirty(ws.id, false);
  };

  const handleSave = async (ws: ZoneWorkspace) => {
    setWorkspaceBusy(ws.id, true);
    setError('');
    try {
      await persistWorkspace(ws);
      showSuccess(t('customLaunch.messages.saved', { name: ws.name }));
    } catch (err) {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    } finally {
      setWorkspaceBusy(ws.id, false);
    }
  };

  const handleDelete = async (ws: ZoneWorkspace) => {
    setWorkspaceBusy(ws.id, true);
    setError('');
    try {
      const list = await ipc.deleteZoneWorkspace({ id: ws.id });
      setStatuses(statusMap(list));
      setWorkspaces((prev) => prev.filter((w) => w.id !== ws.id));
      markDirty(ws.id, false);
      showSuccess(t('customLaunch.messages.deleted', { name: ws.name }));
    } catch (err) {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    } finally {
      setWorkspaceBusy(ws.id, false);
    }
  };

  const handleLaunch = async (ws: ZoneWorkspace) => {
    setWorkspaceBusy(ws.id, true);
    setError('');
    try {
      if (dirtyIdsRef.current.has(ws.id)) {
        await persistWorkspace(ws);
      }
      await ipc.launchZoneWorkspace({ workspaceId: ws.id });
      showSuccess(t('customLaunch.messages.launching', { name: ws.name }));
    } catch (err) {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    } finally {
      setWorkspaceBusy(ws.id, false);
    }
  };

  const handleTestItem = async (ws: ZoneWorkspace, itemId: string) => {
    setWorkspaceBusy(ws.id, true);
    setError('');
    try {
      if (dirtyIdsRef.current.has(ws.id)) {
        await persistWorkspace(ws);
      }
      await ipc.launchZoneItem({ workspaceId: ws.id, itemId });
      showSuccess(t('customLaunch.messages.testLaunching'));
    } catch (err) {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    } finally {
      setWorkspaceBusy(ws.id, false);
    }
  };

  const handleDeleteZone = async (zone: Zone) => {
    setError('');
    try {
      await ipc.deleteZone({ id: zone.id });
      await syncStateFromBackend();
    } catch (err) {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    }
  };

  const handleSelectRunningWindows = async (
    selectedWindows: ZoneRunningWindowInfo[],
    createZoneFromWindow: boolean,
  ) => {
    if (!pickerWorkspaceId || selectedWindows.length === 0) return;
    const workingZones = [...zones];
    const createdZones: Zone[] = [];
    const newItems: ZoneLaunchItem[] = [];

    for (const win of selectedWindows) {
      if (!win.exePath) continue;
      let targetZoneId = zones[0]?.id ?? '';
      if (createZoneFromWindow) {
        const zoneBaseName =
          win.exeName && win.exeName.toLowerCase() !== 'applicationframehost.exe'
            ? win.exeName
            : win.title || win.exeName;
        const zone: Zone = {
          id: newId(),
          name: nextZoneNameForApp(workingZones, zoneBaseName, t('customLaunch.zoneDefaultPrefix')),
          monitor: win.monitor,
          monitorIndex: win.monitorIndex,
          rect: win.rect,
        };
        await ipc.saveZone({ zone });
        workingZones.push(zone);
        createdZones.push(zone);
        targetZoneId = zone.id;
      }
      newItems.push({
        id: newId(),
        zoneId: targetZoneId,
        target: {
          type: 'app',
          path: win.exePath,
          args: [],
          workingDir: '',
          displayName: win.title || stemFromName(win.exeName),
          processName: win.exeName,
        },
      });
    }

    if (newItems.length === 0) return;
    if (createdZones.length > 0) {
      setZones((prev) => {
        const existing = new Set(prev.map((z) => z.id));
        const additions = createdZones.filter((z) => !existing.has(z.id));
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
    }
    updateWorkspace(pickerWorkspaceId, (ws) => ({ ...ws, items: [...ws.items, ...newItems] }));

    if (newItems.length === 1) {
      const first = selectedWindows[0];
      showSuccess(
        createZoneFromWindow
          ? t('customLaunch.picker.addedWithZone', { name: first.title || first.exeName })
          : t('customLaunch.picker.added', { name: first.title || first.exeName }),
      );
    } else {
      showSuccess(
        createZoneFromWindow
          ? t('customLaunch.picker.addedManyWithZone', { count: newItems.length })
          : t('customLaunch.picker.addedMany', { count: newItems.length }),
      );
    }
  };

  const handleSelectInstalledApps = (selectedApps: ZoneInstalledAppInfo[], targetZoneId: string) => {
    if (!installedPickerWorkspaceId || selectedApps.length === 0) return;
    const newItems: ZoneLaunchItem[] = selectedApps.map((app) => ({
      id: newId(),
      zoneId: targetZoneId,
      target: {
        type: 'app',
        path: app.launchPath,
        args: app.args,
        workingDir: '',
        displayName: app.name,
        processName: app.processName,
      },
    }));
    updateWorkspace(installedPickerWorkspaceId, (ws) => ({ ...ws, items: [...ws.items, ...newItems] }));
    if (newItems.length === 1) {
      showSuccess(t('customLaunch.picker.added', { name: selectedApps[0].name }));
    } else {
      showSuccess(t('customLaunch.picker.addedMany', { count: newItems.length }));
    }
  };

  return (
    <>
      <div className={cn(page.container3xl, page.selectNone, page.enterFromBottom, 'space-y-7')}>
        <div>
          <h2 className={cn(text.title2xlStrong, 'mb-2')}>{t('customLaunch.title')}</h2>
          <p className={text.mutedSm}>{t('customLaunch.description')}</p>
        </div>

        {success ? (
          <Alert variant="success" className="w-full rounded-xl px-5 py-3 text-center font-medium">
            {success}
          </Alert>
        ) : null}

        {warning ? (
          <Alert variant="warning" className="w-full whitespace-pre-wrap rounded-xl px-5 py-3 text-sm font-medium">
            {warning}
          </Alert>
        ) : null}

        {loading ? (
          <div className={text.mutedXs}>{t('customLaunch.loading')}</div>
        ) : (
          <>
            <section className={surface.panelOverflow}>
              <div className={cn(surface.sectionHeader, 'justify-between')}>
                <div className="flex items-center gap-2">
                  <Monitor size={18} className="text-slate-500 dark:text-slate-400" />
                  <h3 className={text.headingSmBold}>{t('customLaunch.monitors.title')}</h3>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  className="cursor-pointer"
                  onClick={() => void syncStateFromBackend()}
                >
                  <RefreshCw size={14} /> {t('customLaunch.reload')}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 p-6">
                {monitors.map((m) => (
                  <Badge key={m.index} variant="neutral" size="sm" shape="pill">
                    {m.primary ? '★ ' : ''}
                    {m.name} — {m.width}×{m.height} @{m.scale}x
                  </Badge>
                ))}
              </div>
            </section>

            <section className={surface.panelOverflow}>
              <div className={cn(surface.sectionHeader, 'justify-between')}>
                <div className="flex items-center gap-2">
                  <AppWindow size={18} className="text-slate-500 dark:text-slate-400" />
                  <h3 className={text.headingSmBold}>{t('customLaunch.zones.title', { count: zones.length })}</h3>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  type="button"
                  className="cursor-pointer"
                  onClick={() => void handleOpenOverlay()}
                >
                  <AppWindow size={14} /> {t('customLaunch.openConfig')}
                </Button>
              </div>
              <div className="space-y-3 p-6">
                {zones.length === 0 ? (
                  <p className={text.mutedXs}>{t('customLaunch.zones.empty')}</p>
                ) : (
                  zones.map((zone) => (
                    <div
                      key={zone.id}
                      className={cn(surface.panelLgSubtle, 'flex flex-wrap items-center justify-between gap-3 p-3')}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-3 text-sm">
                        <span className="font-semibold">{zone.name}</span>
                        <span className={text.mutedXs}>{monitorLabel(zone)}</span>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {percentText(zone)}
                        </span>
                      </div>
                      <Button
                        variant="danger"
                        size="sm"
                        type="button"
                        className="cursor-pointer"
                        onClick={() => void handleDeleteZone(zone)}
                      >
                        <Trash2 size={14} /> {t('customLaunch.delete')}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className={surface.panelOverflow}>
              <div className={cn(surface.sectionHeader, 'justify-between')}>
                <div className="flex items-center gap-2">
                  <Play size={18} className="text-slate-500 dark:text-slate-400" />
                  <h3 className={text.headingSmBold}>
                    {t('customLaunch.workspaces.title', { count: workspaces.length })}
                  </h3>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  className="cursor-pointer"
                  onClick={handleAddWorkspace}
                >
                  <Plus size={14} /> {t('customLaunch.workspaces.add')}
                </Button>
              </div>
              <div className="space-y-4 p-6">
                {workspaces.length === 0 ? (
                  <p className={text.mutedXs}>{t('customLaunch.workspaces.empty')}</p>
                ) : (
                  workspaces.map((ws) => (
                    <WorkspaceCard
                      key={ws.id}
                      workspace={ws}
                      zones={zones}
                      status={statuses[ws.id]}
                      dirty={dirtyIds.has(ws.id)}
                      busy={busyIds.has(ws.id)}
                      onChange={(updater) => updateWorkspace(ws.id, updater)}
                      onSave={() => void handleSave(ws)}
                      onDelete={() => void handleDelete(ws)}
                      onLaunch={() => void handleLaunch(ws)}
                      onTestItem={(itemId) => void handleTestItem(ws, itemId)}
                      onOpenInstalledAppPicker={() => setInstalledPickerWorkspaceId(ws.id)}
                      onOpenProcessPicker={() => setPickerWorkspaceId(ws.id)}
                      onError={setError}
                    />
                  ))
                )}
              </div>
            </section>
          </>
        )}
      </div>
      <RunningWindowPickerModal
        open={Boolean(pickerWorkspaceId)}
        onClose={() => setPickerWorkspaceId(null)}
        onSelect={handleSelectRunningWindows}
      />
      <InstalledAppPickerModal
        open={Boolean(installedPickerWorkspaceId)}
        zones={zones}
        onClose={() => setInstalledPickerWorkspaceId(null)}
        onSelect={handleSelectInstalledApps}
      />
      <ErrorDialog open={Boolean(error)} message={error} onClose={() => setError('')} />
    </>
  );
}
