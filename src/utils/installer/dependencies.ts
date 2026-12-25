import type { CatalogInstallPackage } from '../catalog-schema/distribution/installSchema';

export interface DependencyInstallPlan {
  /** 依存先 -> 依存元の順の全パッケージ ID (重複なし) */
  orderedIds: string[];
  /** ルート対象以外の未導入必須依存パッケージ ID (導入順) */
  missingDependencyIds: string[];
}

function normalizeRequiresList(pkg: CatalogInstallPackage | undefined): string[] {
  const raw = pkg?.relations?.requires;
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of raw) {
    const trimmed = String(id || '').trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/** 必須依存を再帰解決し循環/欠落を検出してトポロジカル順の導入計画を構築する */
export function resolveDependencyInstallPlan(params: {
  rootIds: readonly string[];
  installPackages: Readonly<Record<string, CatalogInstallPackage | undefined>>;
  installedIdSet: ReadonlySet<string>;
}): DependencyInstallPlan {
  const { rootIds, installPackages, installedIdSet } = params;
  const rootSet = new Set(rootIds.map((id) => String(id || '').trim()).filter(Boolean));
  const visiting: string[] = [];
  const visitingSet = new Set<string>();
  const visitedSet = new Set<string>();
  const orderedIds: string[] = [];
  const missingDependencyIds: string[] = [];

  const visit = (rawId: string): void => {
    const id = String(rawId || '').trim();
    const isRoot = rootSet.has(id);
    if (!id) return;
    if (visitingSet.has(id)) {
      const cycleStart = visiting.indexOf(id);
      const cyclePath = [...visiting.slice(cycleStart), id].join(' -> ');
      throw new Error(`Circular dependency detected: ${cyclePath}`);
    }
    if (visitedSet.has(id)) return;

    const pkg = installPackages[id];
    if (!pkg && !isRoot) {
      if (!installedIdSet.has(id)) {
        throw new Error(`Required dependency package not found in catalog: ${id}`);
      }
      visitedSet.add(id);
      return;
    }

    visiting.push(id);
    visitingSet.add(id);

    const requires = normalizeRequiresList(pkg);
    for (const depId of requires) {
      if (depId === id) {
        throw new Error(`Circular dependency detected: ${id} -> ${id}`);
      }
      visit(depId);
    }

    visiting.pop();
    visitingSet.delete(id);
    visitedSet.add(id);

    if (isRoot) {
      orderedIds.push(id);
    } else if (!installedIdSet.has(id)) {
      missingDependencyIds.push(id);
      orderedIds.push(id);
    }
  };

  for (const rawRootId of rootIds) {
    visit(rawRootId);
  }

  return { orderedIds, missingDependencyIds };
}

/** 変更不要なパッケージも依存を辿り必要なものを削除候補から除く */
export function planInstalledSync(
  targetIds: string[],
  requestedChanges: ReadonlySet<string>,
  currentIds: string[],
  installPackages: Readonly<Record<string, CatalogInstallPackage | undefined>>,
) {
  const installedIdSet = new Set(currentIds);
  // 空の導入済み集合で探索すると導入済みの推移的依存先も orderedIds に含まれる
  const { orderedIds } = resolveDependencyInstallPlan({
    rootIds: targetIds,
    installPackages,
    installedIdSet: new Set(),
  });
  const retained = new Set(orderedIds);
  return {
    toInstall: orderedIds.filter((id) => requestedChanges.has(id) || !installedIdSet.has(id)),
    toRemove: sortPackageIdsByDependencies(
      currentIds.filter((id) => !retained.has(id)),
      installPackages,
      'uninstall',
    ),
  };
}

/** 必須依存に従って並び替える。install は依存先が先/uninstall は依存元が先 */
export function sortPackageIdsByDependencies(
  ids: readonly string[],
  installPackages: Readonly<Record<string, CatalogInstallPackage | undefined>>,
  direction: 'install' | 'uninstall' = 'install',
): string[] {
  const uniqueIds: string[] = [];
  const idSet = new Set<string>();
  for (const rawId of ids) {
    const id = String(rawId || '').trim();
    if (!id || idSet.has(id)) continue;
    idSet.add(id);
    uniqueIds.push(id);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const sorted: string[] = [];

  const visit = (id: string): void => {
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const requires = normalizeRequiresList(installPackages[id]);
    for (const depId of requires) {
      if (idSet.has(depId) && depId !== id) {
        visit(depId);
      }
    }
    visiting.delete(id);
    visited.add(id);
    sorted.push(id);
  };

  for (const id of uniqueIds) {
    visit(id);
  }

  return direction === 'uninstall' ? sorted.toReversed() : sorted;
}
