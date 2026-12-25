import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'favoritePackageIds';
const listeners = new Set<() => void>();
let favoriteIds: ReadonlySet<string> | null = null;

function readFavorites(): ReadonlySet<string> {
  if (favoriteIds) return favoriteIds;
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    favoriteIds = new Set(
      Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())) : [],
    );
  } catch {
    favoriteIds = new Set();
  }
  return favoriteIds;
}

export function toggleFavoritePackage(packageId: string): void {
  const id = packageId.trim();
  if (!id) return;
  const next = new Set(readFavorites());
  if (next.has(id)) next.delete(id);
  else next.add(id);
  favoriteIds = next;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(Array.from(next).toSorted()));
  } catch {}
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): ReadonlySet<string> {
  return readFavorites();
}

export function useFavoritePackageIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
