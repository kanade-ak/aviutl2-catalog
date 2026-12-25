import { normalizePathForCompare } from './path-helpers';

export interface VersionEntryLike {
  version: string;
  files: Array<{ path: string; xxh128?: string }>;
}

function buildVersionFileSignature(entry: VersionEntryLike): string {
  const pairs = (entry.files || [])
    .map(
      (f) =>
        `${normalizePathForCompare(String(f?.path || '').trim())}=${String(f?.xxh128 || '')
          .trim()
          .toLowerCase()}`,
    )
    .filter((pair) => pair !== '=')
    .toSorted();
  return pairs.join('|');
}

/** 同名バージョンに異なるファイル/ハッシュ定義が重複しているか判定する。完全同一内容の重複は曖昧とみなさない */
export function findAmbiguousDuplicateVersionNames(versions: readonly VersionEntryLike[] | undefined): string[] {
  if (!Array.isArray(versions) || versions.length < 2) return [];
  const firstSigByName = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const entry of versions) {
    const name = String(entry?.version || '').trim();
    if (!name) continue;
    const sig = buildVersionFileSignature(entry);
    const prev = firstSigByName.get(name);
    if (prev === undefined) {
      firstSigByName.set(name, sig);
    } else if (prev !== sig) {
      ambiguous.add(name);
    }
  }
  return Array.from(ambiguous);
}

export function isVersionAmbiguousDuplicate(
  versions: readonly VersionEntryLike[] | undefined,
  targetVersion: string,
): boolean {
  const name = String(targetVersion || '').trim();
  if (!name) return false;
  return findAmbiguousDuplicateVersionNames(versions).includes(name);
}

export function collectVersionEntriesByName<T extends VersionEntryLike>(
  versions: readonly T[] | undefined,
  targetVersion: string,
): T[] {
  const name = String(targetVersion || '').trim();
  if (!name || !Array.isArray(versions)) return [];
  return versions.filter((entry) => entry && String(entry.version || '').trim() === name);
}

/** 同名バージョンが複数定義を持つ旧版からの更新時にバックアップ候補を漏れなく集める重複排除済みファイル一覧を返す */
export function collectUniqueFilesAcrossVersionEntries(
  entries: readonly VersionEntryLike[],
): Array<{ path: string; xxh128?: string }> {
  const seen = new Set<string>();
  const out: Array<{ path: string; xxh128?: string }> = [];
  for (const entry of entries) {
    for (const file of entry.files || []) {
      const path = String(file?.path || '').trim();
      if (!path) continue;
      const key = normalizePathForCompare(path);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ path, ...(file.xxh128 ? { xxh128: file.xxh128 } : {}) });
    }
  }
  return out;
}

/** バックアップ済みファイル集合と展開後パス集合が一意に一致する版定義だけを返す。候補が複数なら undefined */
export async function resolveVersionEntryByFilePaths<T extends VersionEntryLike>(
  versions: readonly T[] | undefined,
  targetVersion: string,
  expandedTargetPaths: readonly string[],
  expandEntryPaths: (entry: T) => Promise<string[]>,
): Promise<T | undefined> {
  const matches = collectVersionEntriesByName(versions, targetVersion);
  if (matches.length === 0) return undefined;
  if (matches.length === 1) return matches[0];

  const firstSig = buildVersionFileSignature(matches[0]);
  if (matches.every((entry) => buildVersionFileSignature(entry) === firstSig)) {
    return matches[matches.length - 1];
  }

  const targetPathSig = Array.from(
    new Set(expandedTargetPaths.map((p) => normalizePathForCompare(String(p || '').trim())).filter(Boolean)),
  )
    .toSorted()
    .join('|');
  if (!targetPathSig) return undefined;

  const matchedEntries: T[] = [];
  for (const entry of matches) {
    const expanded = await expandEntryPaths(entry);
    const candidateSig = Array.from(
      new Set(expanded.map((p) => normalizePathForCompare(String(p || '').trim())).filter(Boolean)),
    )
      .toSorted()
      .join('|');
    if (candidateSig === targetPathSig) {
      matchedEntries.push(entry);
    }
  }
  return matchedEntries.length === 1 ? matchedEntries[0] : undefined;
}

/** 指定バージョン名のエントリを解決する。同名再公開エントリは末尾が最新のため末尾を返す (検出側 version.rs と一致) */
export function resolveUniqueVersionEntry<T extends VersionEntryLike>(
  versions: readonly T[] | undefined,
  targetVersion: string,
  _packageId: string,
): T | undefined {
  const name = String(targetVersion || '').trim();
  if (!name || !Array.isArray(versions)) return undefined;
  const matches = versions.filter((entry) => entry && String(entry.version || '').trim() === name);
  if (matches.length === 0) return undefined;
  return matches[matches.length - 1];
}

export function hasStrictVersionHashes(entry: VersionEntryLike | undefined): boolean {
  if (!entry || !Array.isArray(entry.files) || entry.files.length === 0) return false;
  return entry.files.every((f) => Boolean(String(f?.path || '').trim() && String(f?.xxh128 || '').trim()));
}
