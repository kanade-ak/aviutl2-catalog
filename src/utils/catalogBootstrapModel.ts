import type { CatalogBootstrapLoadResult } from './catalogClient';
import type { CatalogLicense } from './catalog-schema/shared/licenseSchema';
import { resolvePathOrUrl } from './catalog-schema/utils/pathUtils';
import { resolveDisplayAssetUrl } from './displayAssetUrl';
import type { InstallerSource } from './installer/types';
import { resolveCatalogLicenseTypeLabel } from './licenseTemplates';

export type CatalogBootstrapVersionFile = {
  path: string;
  xxh128: string;
};

export type CatalogBootstrapVersion = {
  version: string;
  releaseDate: string;
  files: CatalogBootstrapVersionFile[];
};

export type CatalogBootstrapPackage = {
  id: string;
  legacyId: string;
  packageType: string;
  packageRole: string;
  addedAt: string;
  name: string;
  author: string;
  typeLabel?: string;
  tags: string[];
  summary: string;
  latestVersion: string;
  latestReleaseDate: string;
  versions: CatalogBootstrapVersion[];
  thumbnailUrl: string;
  changelog?: {
    markdownSource: string;
  };
  niconiCommonsId?: string;
  popularity: number;
  trend: number;
  deprecation?: {
    message: string;
  };
  installationSource?: InstallerSource;
  packagePageUrl?: string;
  originalAuthor?: string;
  licenses?: string[];
  updatedAt?: number | null;
};

function extractLicenseSearchLabels(licenses: readonly CatalogLicense[] | undefined): string[] {
  if (!Array.isArray(licenses) || licenses.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | undefined) => {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };
  for (const license of licenses) {
    const customName = license.name?.trim();
    const resolvedType = resolveCatalogLicenseTypeLabel(license.type);
    if (customName) {
      add(customName);
    }
    if (resolvedType) {
      add(resolvedType);
    } else if (!customName && license.type) {
      add(license.type);
    }
  }
  return out;
}

export function buildCatalogBootstrapPackages(result: CatalogBootstrapLoadResult): CatalogBootstrapPackage[] {
  return result.list.packages.map((listPackage) => {
    const versionEntry = result.versions.packages[listPackage.id];
    const metricEntry = result.metrics.packages[listPackage.id];
    const installEntry = result.install?.packages[listPackage.id];
    const detailEntry = result.detail?.packages[listPackage.id];
    const thumbnailUrl = listPackage.images?.thumbnail
      ? resolveDisplayAssetUrl(result.baseUrls.list, listPackage.images.thumbnail)
      : '';
    const versions =
      versionEntry?.versions.map((version) => ({
        version: version.version,
        releaseDate: version.releaseDate,
        files: version.files.map((file) => ({
          path: file.path,
          xxh128: file.xxh128,
        })),
      })) ?? [];
    const latestVersion = versions.at(-1)?.version ?? '';
    const latestReleaseDate = versions.at(-1)?.releaseDate ?? '';
    const changelogSource = listPackage.changelog?.markdownSource
      ? resolvePathOrUrl(result.baseUrls.list, listPackage.changelog.markdownSource.trim())
      : '';

    return {
      id: listPackage.id,
      legacyId: listPackage.legacyId,
      packageType: listPackage.packageType,
      packageRole: listPackage.packageRole,
      addedAt: listPackage.addedAt,
      name: listPackage.name,
      author: listPackage.author,
      typeLabel: listPackage.typeLabel,
      tags: listPackage.tags,
      summary: listPackage.summary,
      latestVersion,
      latestReleaseDate,
      versions,
      thumbnailUrl,
      changelog: changelogSource
        ? {
            markdownSource: changelogSource,
          }
        : undefined,
      niconiCommonsId: listPackage.niconiCommonsId,
      popularity: metricEntry?.popularity ?? 0,
      trend: metricEntry?.trend ?? 0,
      deprecation: listPackage.deprecation,
      installationSource: installEntry?.installation.source,
      packagePageUrl: detailEntry?.packagePageUrl || undefined,
      originalAuthor: detailEntry?.originalAuthor || undefined,
      licenses: extractLicenseSearchLabels(detailEntry?.licenses),
    };
  });
}
