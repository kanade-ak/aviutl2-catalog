import { useSyncExternalStore } from 'react';
import { openExternalLink } from './externalLink';
import { ipc, type CustomShortcutIconNode, type CustomShortcutRecord } from './invokeIpc';
import { getSettingsStrict } from './settings';
import { formatShortcutKeyBinding, matchesShortcutKeyBinding } from './shortcutKeys';

export type CustomShortcut = CustomShortcutRecord;
export type { CustomShortcutIconNode } from './invokeIpc';

export type CustomShortcutActionType = CustomShortcut['actionType'];
export type CustomShortcutIconType = CustomShortcut['iconType'];

export interface CustomShortcutInput {
  name: string;
  actionType: CustomShortcutActionType;
  actionValue: string;
  actionArgs?: string;
  workingDir?: string;
  iconType: CustomShortcutIconType;
  iconValue: string;
  iconNode?: CustomShortcutIconNode;
  keyCode?: string;
  keyCtrl?: boolean;
  keyAlt?: boolean;
  keyShift?: boolean;
}

const ACTION_TYPES: ReadonlySet<string> = new Set(['url', 'launch', 'openPath', 'customLaunch']);
const ICON_TYPES: ReadonlySet<string> = new Set(['lucide', 'png']);

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asBoolean(value: unknown): boolean {
  return value === true;
}

export function normalizeCustomShortcutIconNode(raw: unknown): CustomShortcutIconNode {
  if (!Array.isArray(raw)) return [];
  const out: CustomShortcutIconNode = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const tag = String(item[0] ?? '').trim();
    const attrsRaw = item[1];
    if (!tag || !attrsRaw || typeof attrsRaw !== 'object' || Array.isArray(attrsRaw)) continue;
    const attrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(attrsRaw as Record<string, unknown>)) {
      if (typeof value === 'string' || typeof value === 'number') attrs[key] = String(value);
    }
    out.push([tag, attrs]);
  }
  return out;
}

function normalizeShortcut(raw: unknown): CustomShortcut | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = asString(value.id);
  const name = asString(value.name);
  const actionValue = asString(value.actionValue);
  if (!id || !name || !actionValue) return null;
  const actionTypeRaw = asString(value.actionType);
  const iconTypeRaw = asString(value.iconType);
  const actionType = (ACTION_TYPES.has(actionTypeRaw) ? actionTypeRaw : 'url') as CustomShortcutActionType;
  const iconType = (ICON_TYPES.has(iconTypeRaw) ? iconTypeRaw : 'lucide') as CustomShortcutIconType;
  const iconValue = asString(value.iconValue) || 'globe';
  return {
    id,
    name,
    actionType,
    actionValue,
    actionArgs: asString(value.actionArgs),
    workingDir: asString(value.workingDir),
    iconType,
    iconValue,
    iconNode: normalizeCustomShortcutIconNode(value.iconNode),
    keyCode: asString(value.keyCode),
    keyCtrl: asBoolean(value.keyCtrl),
    keyAlt: asBoolean(value.keyAlt),
    keyShift: asBoolean(value.keyShift),
  };
}

function normalizeShortcuts(raw: unknown): CustomShortcut[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeShortcut).filter((item): item is CustomShortcut => Boolean(item));
}

function newShortcutId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `custom-${crypto.randomUUID()}`;
  }
  return `custom-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function buildShortcutRecord(input: CustomShortcutInput, id?: string): CustomShortcut {
  return {
    id: id || newShortcutId(),
    name: input.name.trim(),
    actionType: input.actionType,
    actionValue: input.actionValue.trim(),
    actionArgs: String(input.actionArgs ?? '').trim(),
    workingDir: String(input.workingDir ?? '').trim(),
    iconType: input.iconType,
    iconValue: String(input.iconValue ?? '').trim() || 'globe',
    iconNode: normalizeCustomShortcutIconNode(input.iconNode),
    keyCode: String(input.keyCode ?? '').trim(),
    keyCtrl: Boolean(input.keyCtrl),
    keyAlt: Boolean(input.keyAlt),
    keyShift: Boolean(input.keyShift),
  };
}

interface CustomShortcutsState {
  loaded: boolean;
  shortcuts: CustomShortcut[];
}

let storeState: CustomShortcutsState = { loaded: false, shortcuts: [] };
let loadPromise: Promise<void> | null = null;
let mutationQueue: Promise<unknown> = Promise.resolve();
const storeListeners = new Set<() => void>();

function emitStoreChange(): void {
  storeListeners.forEach((listener) => {
    try {
      listener();
    } catch {}
  });
}

function setStoreState(patch: Partial<CustomShortcutsState>): void {
  storeState = { ...storeState, ...patch };
  emitStoreChange();
}

function loadCustomShortcutsInternal(): Promise<void> {
  if (storeState.loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const settings = await getSettingsStrict();
        setStoreState({ loaded: true, shortcuts: normalizeShortcuts(settings.custom_shortcuts) });
      } catch (error) {
        loadPromise = null;
        throw error;
      }
    })();
  }
  return loadPromise;
}

export async function ensureCustomShortcutsLoaded(): Promise<void> {
  try {
    await loadCustomShortcutsInternal();
  } catch {
    // 非クリティカルな UI 購読は失敗を握りつぶし次回再試行する
  }
}

function enqueueMutation(build: (current: CustomShortcut[]) => CustomShortcut[]): Promise<CustomShortcut[]> {
  let result: CustomShortcut[] = [];
  const run = async () => {
    await loadCustomShortcutsInternal();
    const previous = storeState.shortcuts;
    const next = build(previous);
    setStoreState({ shortcuts: next });
    try {
      const response = await ipc.updateCustomShortcuts({ shortcuts: next });
      result = normalizeShortcuts(response);
      setStoreState({ loaded: true, shortcuts: result });
      return result;
    } catch (error) {
      setStoreState({ shortcuts: previous });
      throw error;
    }
  };
  const queued = mutationQueue.catch(() => undefined).then(run);
  mutationQueue = queued.catch(() => undefined);
  return queued.then(() => result);
}

export function addCustomShortcut(input: CustomShortcutInput): Promise<CustomShortcut[]> {
  const record = buildShortcutRecord(input);
  return enqueueMutation((current) => [...current, record]);
}

export function updateCustomShortcut(id: string, input: CustomShortcutInput): Promise<CustomShortcut[]> {
  const target = String(id || '').trim();
  if (!target) return Promise.resolve(storeState.shortcuts);
  const record = buildShortcutRecord(input, target);
  return enqueueMutation((current) => current.map((item) => (item.id === target ? record : item)));
}

export function removeCustomShortcut(id: string): Promise<CustomShortcut[]> {
  const target = String(id || '').trim();
  if (!target) return Promise.resolve(storeState.shortcuts);
  return enqueueMutation((current) => current.filter((item) => item.id !== target));
}

export function formatCustomShortcutKey(binding: {
  keyCode: string;
  keyCtrl?: boolean;
  keyAlt?: boolean;
  keyShift?: boolean;
}): string {
  return formatShortcutKeyBinding({
    code: binding.keyCode,
    ctrl: Boolean(binding.keyCtrl),
    alt: Boolean(binding.keyAlt),
    shift: Boolean(binding.keyShift),
  });
}

export function matchesCustomShortcutKey(event: KeyboardEvent, shortcut: CustomShortcut): boolean {
  return matchesShortcutKeyBinding(event, {
    code: shortcut.keyCode,
    ctrl: Boolean(shortcut.keyCtrl),
    alt: Boolean(shortcut.keyAlt),
    shift: Boolean(shortcut.keyShift),
  });
}

// Windows の CommandLineToArgvW 規則で 1 引数をクォートする (splitCommandLineArgs の厳密な逆変換)
export function quoteCommandLineArg(arg: string): string {
  if (arg && !/[\s"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === '\\') {
      backslashes += 1;
    } else if (ch === '"') {
      out += '\\'.repeat(backslashes * 2 + 1) + '"';
      backslashes = 0;
    } else {
      if (backslashes > 0) {
        out += '\\'.repeat(backslashes);
        backslashes = 0;
      }
      out += ch;
    }
  }
  if (backslashes > 0) out += '\\'.repeat(backslashes * 2);
  return `${out}"`;
}

export function formatCommandLineArgs(args: readonly string[]): string {
  return args.map((arg) => quoteCommandLineArg(String(arg ?? ''))).join(' ');
}

// Windows の CommandLineToArgvW 規則でコマンドライン引数を分割する
// ダブルクォート内のバックスラッシュは直後に " が来る場合のみエスケープ扱いのため
// "C:\path\to\file" のような Windows パスを壊さない
export function splitCommandLineArgs(raw: string): string[] {
  const input = String(raw || '').trim();
  if (!input) return [];
  const args: string[] = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i])) i += 1;
    if (i >= input.length) break;
    let current = '';
    let inQuotes = false;
    while (i < input.length) {
      const ch = input[i];
      if (!inQuotes && /\s/.test(ch)) break;
      if (ch === '\\') {
        let count = 0;
        while (i < input.length && input[i] === '\\') {
          count += 1;
          i += 1;
        }
        if (i < input.length && input[i] === '"') {
          current += '\\'.repeat(Math.floor(count / 2));
          if (count % 2 === 1) {
            current += '"';
          } else {
            inQuotes = !inQuotes;
          }
          i += 1;
        } else {
          current += '\\'.repeat(count);
        }
        continue;
      }
      if (ch === '"') {
        if (inQuotes && i + 1 < input.length && input[i + 1] === '"') {
          current += '"';
          i += 2;
          continue;
        }
        inQuotes = !inQuotes;
        i += 1;
        continue;
      }
      current += ch;
      i += 1;
    }
    args.push(current);
  }
  return args;
}

export async function runCustomShortcutAction(shortcut: CustomShortcut): Promise<void> {
  if (shortcut.actionType === 'url') {
    await openExternalLink(shortcut.actionValue);
    return;
  }
  if (shortcut.actionType === 'customLaunch') {
    await ipc.launchZoneWorkspace({ workspaceId: shortcut.actionValue });
    return;
  }
  const args = shortcut.actionType === 'launch' ? splitCommandLineArgs(shortcut.actionArgs) : [];
  await ipc.launchCustomShortcut({
    target: shortcut.actionValue,
    args,
    workingDir: shortcut.workingDir || '',
  });
}

function subscribeStore(listener: () => void): () => void {
  void ensureCustomShortcutsLoaded();
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): CustomShortcutsState {
  return storeState;
}

export function useCustomShortcuts() {
  const snapshot = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
  return {
    loaded: snapshot.loaded,
    shortcuts: snapshot.shortcuts,
  };
}
