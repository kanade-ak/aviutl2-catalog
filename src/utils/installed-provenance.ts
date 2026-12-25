import { useEffect, useSyncExternalStore } from 'react';
import { ipc } from './invokeIpc';

export interface InstalledProvenance {
  sourceId: string;
  installedAtMs: number;
}

export type InstalledProvenanceMap = Record<string, InstalledProvenance>;

let currentProfileId = '';
let currentMap: InstalledProvenanceMap = {};
let loadGeneration = 0;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

export async function loadInstalledProvenance(profileId: string): Promise<InstalledProvenanceMap> {
  const generation = ++loadGeneration;
  try {
    const map = await ipc.getInstalledProvenanceCmd({ expectedProfileId: profileId });
    if (generation === loadGeneration) {
      currentProfileId = profileId;
      currentMap = map;
      emit();
    }
    return map;
  } catch (error) {
    // 後発の読み込みが開始済みなら古い失敗で新しい由来マップを消さない。
    if (generation === loadGeneration) {
      currentProfileId = profileId;
      currentMap = {};
      emit();
    }
    throw error;
  }
}

export function setInstalledProvenance(packageId: string, sourceId: string): void {
  currentMap = {
    ...currentMap,
    [packageId]: { sourceId, installedAtMs: Date.now() },
  };
  emit();
}

export function removeInstalledProvenance(packageId: string): void {
  if (!(packageId in currentMap)) return;
  const next = { ...currentMap };
  delete next[packageId];
  currentMap = next;
  emit();
}

export function pruneInstalledProvenance(installedMap: Record<string, string>): void {
  currentMap = Object.fromEntries(Object.entries(currentMap).filter(([id]) => id in installedMap));
  emit();
}

export function getInstalledProvenanceSync(packageId: string): InstalledProvenance | null {
  return currentMap[packageId] ?? null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useInstalledProvenance(profileId: string): InstalledProvenanceMap {
  useEffect(() => {
    if (currentProfileId !== profileId) {
      currentProfileId = profileId;
      currentMap = {};
      emit();
    }
    void loadInstalledProvenance(profileId).catch(() => undefined);
  }, [profileId]);
  return useSyncExternalStore(
    subscribe,
    () => currentMap,
    () => currentMap,
  );
}
