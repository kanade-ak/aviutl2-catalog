import { useSyncExternalStore } from 'react';
import { ipc } from './invokeIpc';
import { getSettingsStrict } from './settings';
import { normalizeShortcutKeyBinding, type ShortcutKeyBinding } from './shortcutKeys';

export type SidebarShortcutOverrides = Record<string, ShortcutKeyBinding>;

interface SidebarShortcutOverridesState {
  loaded: boolean;
  overrides: SidebarShortcutOverrides;
}

function normalizeOverrides(raw: unknown): SidebarShortcutOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: SidebarShortcutOverrides = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const id = String(key || '').trim();
    if (!id) continue;
    const binding = normalizeShortcutKeyBinding(value);
    if (binding) out[id] = binding;
  }
  return out;
}

let storeState: SidebarShortcutOverridesState = { loaded: false, overrides: {} };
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

function setStoreState(patch: Partial<SidebarShortcutOverridesState>): void {
  storeState = { ...storeState, ...patch };
  emitStoreChange();
}

function loadSidebarShortcutOverridesInternal(): Promise<void> {
  if (storeState.loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const settings = await getSettingsStrict();
        setStoreState({ loaded: true, overrides: normalizeOverrides(settings.sidebar_shortcut_overrides) });
      } catch (error) {
        loadPromise = null;
        throw error;
      }
    })();
  }
  return loadPromise;
}

export async function ensureSidebarShortcutOverridesLoaded(): Promise<void> {
  try {
    await loadSidebarShortcutOverridesInternal();
  } catch {
    // 非クリティカルな UI 購読は失敗を握りつぶし次回再試行する
  }
}

function enqueueMutation(build: (current: SidebarShortcutOverrides) => SidebarShortcutOverrides): Promise<void> {
  const run = async () => {
    await loadSidebarShortcutOverridesInternal();
    const previous = storeState.overrides;
    const next = normalizeOverrides(build(previous));
    setStoreState({ overrides: next });
    try {
      const response = await ipc.updateSidebarShortcutOverrides({ overrides: next });
      setStoreState({ loaded: true, overrides: normalizeOverrides(response) });
    } catch (error) {
      setStoreState({ overrides: previous });
      throw error;
    }
  };
  const queued = mutationQueue.catch(() => undefined).then(run);
  mutationQueue = queued.catch(() => undefined);
  return queued;
}

export function setSidebarShortcutOverride(itemId: string, binding: ShortcutKeyBinding): Promise<void> {
  const id = String(itemId || '').trim();
  if (!id) return Promise.resolve();
  return enqueueMutation((current) => ({ ...current, [id]: binding }));
}

export function resetSidebarShortcutOverride(itemId: string): Promise<void> {
  const id = String(itemId || '').trim();
  if (!id) return Promise.resolve();
  return enqueueMutation((current) => {
    const next = { ...current };
    delete next[id];
    return next;
  });
}

function subscribeStore(listener: () => void): () => void {
  void ensureSidebarShortcutOverridesLoaded();
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): SidebarShortcutOverridesState {
  return storeState;
}

export function useSidebarShortcutOverrides() {
  const snapshot = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
  return {
    loaded: snapshot.loaded,
    overrides: snapshot.overrides,
    setOverride: setSidebarShortcutOverride,
    resetOverride: resetSidebarShortcutOverride,
  };
}
