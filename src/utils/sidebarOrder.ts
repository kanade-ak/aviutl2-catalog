import { useSyncExternalStore } from 'react';
import { ipc } from './invokeIpc';
import { getSettingsStrict } from './settings';

interface SidebarOrderState {
  loaded: boolean;
  order: string[];
}

function normalizeOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of raw) {
    const id = String(value ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

let storeState: SidebarOrderState = { loaded: false, order: [] };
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

function setStoreState(patch: Partial<SidebarOrderState>): void {
  storeState = { ...storeState, ...patch };
  emitStoreChange();
}

function loadSidebarOrderInternal(): Promise<void> {
  if (storeState.loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const settings = await getSettingsStrict();
        setStoreState({ loaded: true, order: normalizeOrder(settings.sidebar_item_order) });
      } catch (error) {
        loadPromise = null;
        throw error;
      }
    })();
  }
  return loadPromise;
}

export async function ensureSidebarOrderLoaded(): Promise<void> {
  try {
    await loadSidebarOrderInternal();
  } catch {
    // 非クリティカルな UI 購読は失敗を握りつぶし次回再試行する
  }
}

function enqueueMutation(build: (current: string[]) => string[]): Promise<void> {
  const run = async () => {
    await loadSidebarOrderInternal();
    const previous = storeState.order;
    const next = normalizeOrder(build(previous));
    setStoreState({ order: next });
    try {
      const response = await ipc.updateSidebarOrder({ order: next });
      setStoreState({ loaded: true, order: normalizeOrder(response) });
    } catch (error) {
      setStoreState({ order: previous });
      throw error;
    }
  };
  const queued = mutationQueue.catch(() => undefined).then(run);
  mutationQueue = queued.catch(() => undefined);
  return queued;
}

export function setSidebarSectionOrder(
  sectionItemIds: readonly string[],
  nextSectionOrder: readonly string[],
): Promise<void> {
  const sectionSet = new Set(sectionItemIds.map((id) => String(id || '').trim()).filter(Boolean));
  const nextIds = normalizeOrder(nextSectionOrder).filter((id) => sectionSet.has(id));
  return enqueueMutation((current) => [...nextIds, ...current.filter((id) => !sectionSet.has(id))]);
}

export function resetSidebarOrder(): Promise<void> {
  return enqueueMutation(() => []);
}

export function sortSidebarItemsByOrder<T extends { id: string }>(items: readonly T[], order: readonly string[]): T[] {
  if (!order.length || items.length <= 1) return [...items];
  const indexMap = new Map<string, number>();
  order.forEach((id, index) => {
    if (!indexMap.has(id)) indexMap.set(id, index);
  });
  return items.toSorted((a, b) => {
    const ai = indexMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const bi = indexMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });
}

function subscribeStore(listener: () => void): () => void {
  void ensureSidebarOrderLoaded();
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): SidebarOrderState {
  return storeState;
}

export function useSidebarOrder() {
  const snapshot = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
  return {
    loaded: snapshot.loaded,
    order: snapshot.order,
    setSectionOrder: setSidebarSectionOrder,
    resetOrder: resetSidebarOrder,
  };
}
