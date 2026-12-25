import { loadInstallCatalog } from './catalogClient';
import type { PackageItem } from './catalogStore';
import { hasInstaller } from './installer/shape';
import type { Installer, InstallerRunnableItem } from './installer/types';

export type InstallableCatalogItem = PackageItem & InstallerRunnableItem & { installer: Installer };

export async function resolveInstallableCatalogItem(
  item: PackageItem | InstallerRunnableItem | null | undefined,
): Promise<InstallableCatalogItem | null> {
  if (!item || typeof item !== 'object') {
    return null;
  }

  const id = item.id.trim();
  if (!id) {
    return null;
  }

  if (hasInstaller(item)) {
    let relations = item.relations;
    if (!relations) {
      try {
        const installResult = await loadInstallCatalog();
        const catalogRelations = installResult.install.packages[id]?.relations;
        if (catalogRelations?.requires?.length) {
          relations = { requires: catalogRelations.requires };
        }
      } catch {
        // 既に installer 定義を持つ場合も補助的な relations 取得失敗は無視する
      }
    }
    if (relations === item.relations) {
      return item as InstallableCatalogItem;
    }
    return {
      ...item,
      ...(relations ? { relations } : {}),
    } as InstallableCatalogItem;
  }

  const installResult = await loadInstallCatalog();
  const installPackage = installResult.install.packages[id];
  if (!installPackage) {
    return null;
  }

  return {
    ...(item as PackageItem & InstallerRunnableItem),
    ...(installPackage.relations?.requires?.length
      ? { relations: { requires: installPackage.relations.requires } }
      : {}),
    installer: installPackage.installation,
    latestVersion: item.latestVersion ?? '',
  };
}
