import { useMemo, useSyncExternalStore } from 'react';
import {
  getCachedPausedPackageUpdateIds,
  loadPausedPackageUpdateIds,
  persistPausedPackageUpdate,
} from './package-update-pause';

export interface UsePausedPackageUpdatesResult {
  isLoaded: boolean;
  pausedPackageIdSet: ReadonlySet<string>;
  pauseBusyIdSet: ReadonlySet<string>;
  togglePause: (packageId: string, paused: boolean) => Promise<string[]>;
}

interface PausedPackageUpdatesStoreState {
  isLoaded: boolean;
  pausedPackageIds: string[];
  pauseBusyIds: string[];
}

const cachedPausedIds = getCachedPausedPackageUpdateIds();
let storeState: PausedPackageUpdatesStoreState = {
  isLoaded: cachedPausedIds !== null,
  pausedPackageIds: cachedPausedIds ?? [],
  pauseBusyIds: [],
};
let storeInitialized = false;
let initPromise: Promise<string[]> | null = null;
let mutationGeneration = 0;
let toggleQueue = Promise.resolve<string[]>(storeState.pausedPackageIds);
const storeListeners = new Set<() => void>();

function emitStoreChange(): void {
  storeListeners.forEach((listener) => {
    listener();
  });
}

function setStoreState(next: Partial<PausedPackageUpdatesStoreState>): void {
  storeState = {
    ...storeState,
    ...next,
  };
  emitStoreChange();
}

function ensureStoreInitializedAsync(): Promise<string[]> {
  if (storeInitialized && initPromise) {
    return initPromise;
  }
  if (storeInitialized && storeState.isLoaded) {
    return Promise.resolve(storeState.pausedPackageIds);
  }
  storeInitialized = true;
  const startGeneration = mutationGeneration;
  initPromise = loadPausedPackageUpdateIds()
    .then((ids) => {
      // 初回読み込み完了より後に toggle が実行されていた場合は古い一覧で上書きしない
      if (mutationGeneration === startGeneration) {
        setStoreState({
          isLoaded: true,
          pausedPackageIds: ids,
        });
      } else if (!storeState.isLoaded) {
        setStoreState({ isLoaded: true });
      }
      return storeState.pausedPackageIds;
    })
    .catch((error: unknown) => {
      storeInitialized = false;
      initPromise = null;
      throw error;
    });
  return initPromise;
}

function subscribeStore(listener: () => void): () => void {
  void ensureStoreInitializedAsync().catch(() => undefined);
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): PausedPackageUpdatesStoreState {
  return storeState;
}

async function togglePause(packageId: string, paused: boolean): Promise<string[]> {
  const id = String(packageId || '').trim();
  if (!id) return storeState.pausedPackageIds;

  const runToggle = async () => {
    // 初回ロードと直列化して古い読込結果との競合を完全に防ぐ
    await ensureStoreInitializedAsync().catch(() => undefined);

    if (storeState.pauseBusyIds.includes(id)) {
      return storeState.pausedPackageIds;
    }

    mutationGeneration += 1;
    const previousIds = storeState.pausedPackageIds;
    const nextIds = paused
      ? Array.from(new Set([...previousIds, id])).toSorted((a, b) => a.localeCompare(b))
      : previousIds.filter((existingId) => existingId !== id);

    setStoreState({
      isLoaded: true,
      pausedPackageIds: nextIds,
      pauseBusyIds: Array.from(new Set([...storeState.pauseBusyIds, id])),
    });

    try {
      const persistedIds = await persistPausedPackageUpdate(id, paused);
      mutationGeneration += 1;
      setStoreState({ isLoaded: true, pausedPackageIds: persistedIds });
      return persistedIds;
    } catch (error) {
      setStoreState({ pausedPackageIds: previousIds });
      throw error;
    } finally {
      setStoreState({
        pauseBusyIds: storeState.pauseBusyIds.filter((busyId) => busyId !== id),
      });
    }
  };

  const queued = toggleQueue.catch(() => storeState.pausedPackageIds).then(runToggle);
  toggleQueue = queued.catch(() => storeState.pausedPackageIds);
  return queued;
}

export default function usePausedPackageUpdates(): UsePausedPackageUpdatesResult {
  const snapshot = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
  const pausedPackageIdSet = useMemo(() => new Set(snapshot.pausedPackageIds), [snapshot.pausedPackageIds]);
  const pauseBusyIdSet = useMemo(() => new Set(snapshot.pauseBusyIds), [snapshot.pauseBusyIds]);

  return {
    isLoaded: snapshot.isLoaded,
    pausedPackageIdSet,
    pauseBusyIdSet,
    togglePause,
  };
}
