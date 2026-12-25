import { useMemo, useSyncExternalStore } from 'react';
import { ipc } from './invokeIpc';
import { getSettingsStrict } from './settings';

export interface SidebarVisibilityState {
  loaded: boolean;
  hiddenItemIds: string[];
}

function normalizeHiddenItemIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map((value) => String(value ?? '').trim()).filter(Boolean))).toSorted((a, b) =>
    a.localeCompare(b),
  );
}

let storeState: SidebarVisibilityState = {
  loaded: false,
  hiddenItemIds: [],
};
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

function setStoreState(patch: Partial<SidebarVisibilityState>): void {
  storeState = { ...storeState, ...patch };
  emitStoreChange();
}

function loadSidebarVisibilityInternal(): Promise<void> {
  if (storeState.loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const settings = await getSettingsStrict();
        setStoreState({ loaded: true, hiddenItemIds: normalizeHiddenItemIds(settings.hidden_sidebar_items) });
      } catch (error) {
        loadPromise = null;
        throw error;
      }
    })();
  }
  return loadPromise;
}

export async function ensureSidebarVisibilityLoaded(): Promise<void> {
  try {
    await loadSidebarVisibilityInternal();
  } catch {
    // 非クリティカルな UI 購読は失敗を握りつぶし次回再試行する
  }
}

async function persistHiddenItemIds(hiddenItemIds: string[]): Promise<void> {
  const response = await ipc.updateSidebarVisibility({ hiddenItems: hiddenItemIds });
  setStoreState({ loaded: true, hiddenItemIds: normalizeHiddenItemIds(response) });
}

function enqueueMutation(build: (current: string[]) => string[]): Promise<void> {
  const run = async () => {
    await loadSidebarVisibilityInternal();
    const previous = storeState.hiddenItemIds;
    const next = normalizeHiddenItemIds(build(previous));
    setStoreState({ hiddenItemIds: next });
    try {
      await persistHiddenItemIds(next);
    } catch (error) {
      setStoreState({ hiddenItemIds: previous });
      throw error;
    }
  };
  const queued = mutationQueue.catch(() => undefined).then(run);
  mutationQueue = queued.catch(() => undefined);
  return queued;
}

export function setSidebarItemVisible(itemId: string, visible: boolean): Promise<void> {
  const id = String(itemId || '').trim();
  if (!id) return Promise.resolve();
  return enqueueMutation((current) =>
    visible ? current.filter((existing) => existing !== id) : normalizeHiddenItemIds([...current, id]),
  );
}

export function isSidebarItemVisible(itemId: string, hiddenItemIdSet: ReadonlySet<string>): boolean {
  return !hiddenItemIdSet.has(itemId);
}

function subscribeStore(listener: () => void): () => void {
  void ensureSidebarVisibilityLoaded();
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): SidebarVisibilityState {
  return storeState;
}

export function useSidebarVisibility() {
  const snapshot = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
  const hiddenItemIdSet = useMemo(() => new Set(snapshot.hiddenItemIds), [snapshot.hiddenItemIds]);

  return {
    loaded: snapshot.loaded,
    hiddenItemIds: snapshot.hiddenItemIds,
    hiddenItemIdSet,
    setItemVisible: setSidebarItemVisible,
  };
}
