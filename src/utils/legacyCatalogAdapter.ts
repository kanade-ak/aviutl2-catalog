import type { CatalogDetail, CatalogDetailPackage } from '@/utils/catalog-schema/distribution/detailSchema';
import type { CatalogInstall, CatalogInstallPackage } from '@/utils/catalog-schema/distribution/installSchema';
import type { CatalogList, CatalogListPackage } from '@/utils/catalog-schema/distribution/listSchema';
import type { CatalogMetrics } from '@/utils/catalog-schema/distribution/metricsSchema';
import type { CatalogVersions } from '@/utils/catalog-schema/distribution/versionsSchema';
import { isValidIsoDate, type CatalogPackageType } from '@/utils/catalog-schema/shared/commonSchema';
import type { Installation } from '@/utils/catalog-schema/shared/installationSchema';
import type { CatalogLicense } from '@/utils/catalog-schema/shared/licenseSchema';
import type { CatalogLicenseType } from '@/utils/catalog-schema/shared/licenseTypes';
import type { CatalogVersion } from '@/utils/catalog-schema/shared/versionSchema';

export interface LegacyCatalogBundle {
  locale: string;
  list: CatalogList;
  versions: CatalogVersions;
  metrics: CatalogMetrics;
  install: CatalogInstall;
  detail: CatalogDetail;
}

const STANDARD_LICENSE_TYPES = new Set<string>([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'GPL-2.0',
  'GPL-3.0',
  'CC0-1.0',
  'Unlicense',
]);

const LICENSE_TYPE_ALIASES: Record<string, CatalogLicenseType> = {
  gplv3: 'GPL-3.0',
  'gpl-3.0 license': 'GPL-3.0',
  'gpl-3.0-only': 'GPL-3.0',
  gplv2: 'GPL-2.0',
  'gpl-2.0 license': 'GPL-2.0',
  'gpl-2.0-only': 'GPL-2.0',
};

const PACKAGE_TYPE_MAP: Record<string, CatalogPackageType> = {
  本体: 'core',
  core: 'core',
  MOD: 'mod',
  mod: 'mod',
  入力プラグイン: 'inputPlugin',
  inputPlugin: 'inputPlugin',
  出力プラグイン: 'outputPlugin',
  outputPlugin: 'outputPlugin',
  汎用プラグイン: 'generalPlugin',
  generalPlugin: 'generalPlugin',
  フィルタプラグイン: 'filterPlugin',
  filterPlugin: 'filterPlugin',
  スクリプト: 'script',
  script: 'script',
};

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => asTrimmedString(item)).filter(Boolean);
}

function parseValidatedArgStringArray(value: unknown, contextLabel: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error(`${contextLabel} must be an array of strings`);
  }
  const args: string[] = [];
  for (const [argIndex, item] of value.entries()) {
    if (typeof item !== 'string') {
      throw new Error(`${contextLabel}[${argIndex}] must be a string`);
    }
    args.push(item);
  }
  return args;
}

function mapPackageType(rawType: string): { packageType: CatalogPackageType; typeLabel?: string } {
  const mapped = PACKAGE_TYPE_MAP[rawType];
  if (mapped) return { packageType: mapped };
  return { packageType: 'custom', typeLabel: rawType || 'その他' };
}

function mapLicense(raw: unknown): CatalogLicense | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawType = asTrimmedString(obj.type);
  const licenseBody = asTrimmedString(obj.licenseBody);
  const copyrightsRaw = Array.isArray(obj.copyrights) ? obj.copyrights : [];
  const copyrights = copyrightsRaw
    .map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
      const item = entry as Record<string, unknown>;
      const years = asTrimmedString(item.years);
      const holder = asTrimmedString(item.holder);
      if (!years && !holder) return null;
      return { years: years || '-', holder: holder || '-' };
    })
    .filter((item): item is { years: string; holder: string } => item !== null);

  if (licenseBody) {
    return {
      type: 'custom',
      ...(rawType && rawType !== 'カスタムライセンス' && rawType !== 'custom' ? { name: rawType } : {}),
      licenseBody,
    };
  }

  if (STANDARD_LICENSE_TYPES.has(rawType)) {
    return {
      type: rawType as CatalogLicenseType,
      ...(copyrights.length > 0 ? { copyrights } : {}),
    };
  }

  const aliased = LICENSE_TYPE_ALIASES[rawType.toLowerCase()];
  if (aliased) {
    return {
      type: aliased,
      ...(copyrights.length > 0 ? { copyrights } : {}),
    };
  }

  return {
    type: 'unknown',
    ...(rawType && rawType !== '不明' && rawType !== 'unknown' ? { name: rawType } : {}),
    ...(copyrights.length > 0 ? { copyrights } : {}),
  };
}

function mapInstallationSource(rawSource: unknown): Installation['source'] | null {
  if (!rawSource || typeof rawSource !== 'object' || Array.isArray(rawSource)) return null;
  const src = rawSource as Record<string, unknown>;

  const direct = asTrimmedString(src.direct);
  if (direct) return { type: 'directUrl', url: direct };

  const booth = asTrimmedString(src.booth);
  if (booth) return { type: 'booth', url: booth };

  const github = src.github;
  if (github && typeof github === 'object' && !Array.isArray(github)) {
    const gh = github as Record<string, unknown>;
    const owner = asTrimmedString(gh.owner);
    const repo = asTrimmedString(gh.repo);
    const pattern = asTrimmedString(gh.pattern);
    if (owner && repo && pattern) {
      return { type: 'githubRelease', owner, repo, pattern };
    }
  }

  const gdrive = src.GoogleDrive ?? src.googleDrive;
  if (typeof gdrive === 'string' && gdrive.trim()) {
    return { type: 'googleDrive', id: gdrive.trim() };
  }
  if (gdrive && typeof gdrive === 'object' && !Array.isArray(gdrive)) {
    const id = asTrimmedString((gdrive as Record<string, unknown>).id);
    if (id) return { type: 'googleDrive', id };
  }

  return null;
}

function mapInstallStep(
  raw: unknown,
  packageId: string,
  stepIndex: number,
): Installation['installSteps'][number] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const step = raw as Record<string, unknown>;
  const action = asTrimmedString(step.action);
  const from = asTrimmedString(step.from);
  const to = asTrimmedString(step.to);
  const path = asTrimmedString(step.path);
  const args = parseValidatedArgStringArray(step.args, `installer.install[${stepIndex}].args for ${packageId}`);
  const elevate = typeof step.elevate === 'boolean' ? step.elevate : undefined;

  switch (action) {
    case 'download':
      return { action: 'download' };
    case 'extract':
      return { action: 'extract', ...(from ? { from } : {}), ...(to ? { to } : {}) };
    case 'extract_sfx':
    case 'extractSfx':
      return { action: 'extractSfx', ...(from ? { from } : {}), ...(to ? { to } : {}) };
    case 'copy':
      return from && to ? { action: 'copy', from, to } : null;
    case 'delete':
      return path ? { action: 'delete', path } : null;
    case 'run':
      return path
        ? {
            action: 'run',
            path,
            ...(args.length > 0 ? { args } : {}),
            ...(elevate !== undefined ? { elevate } : {}),
          }
        : null;
    case 'run_auo_setup':
    case 'runAuoSetup':
      return path ? { action: 'runAuoSetup', path } : null;
    default:
      return null;
  }
}

function mapUninstallStep(
  raw: unknown,
  packageId: string,
  stepIndex: number,
): Installation['uninstallSteps'][number] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const step = raw as Record<string, unknown>;
  const action = asTrimmedString(step.action);
  const path = asTrimmedString(step.path);
  const args = parseValidatedArgStringArray(step.args, `installer.uninstall[${stepIndex}].args for ${packageId}`);
  const elevate = typeof step.elevate === 'boolean' ? step.elevate : undefined;

  if (action === 'delete' && path) {
    return { action: 'delete', path };
  }
  if (action === 'run' && path) {
    return {
      action: 'run',
      path,
      ...(args.length > 0 ? { args } : {}),
      ...(elevate !== undefined ? { elevate } : {}),
    };
  }
  return null;
}

function mapVersions(rawVersions: unknown, packageId: string): CatalogVersion[] {
  if (!Array.isArray(rawVersions)) return [];
  const out: CatalogVersion[] = [];
  for (const rawVer of rawVersions) {
    if (!rawVer || typeof rawVer !== 'object' || Array.isArray(rawVer)) continue;
    const ver = rawVer as Record<string, unknown>;
    const version = asTrimmedString(ver.version);
    const rawDate = asTrimmedString(ver.release_date ?? ver.releaseDate);
    if (!isValidIsoDate(rawDate)) {
      throw new Error(`Invalid release_date for ${packageId}@${version || '(unknown)'}: "${rawDate}"`);
    }
    const releaseDate = rawDate;
    const rawFiles = Array.isArray(ver.file) ? ver.file : Array.isArray(ver.files) ? ver.files : [];
    const files: Array<{ path: string; xxh128: string }> = [];
    let hasInvalidFile = false;
    for (const rawFile of rawFiles) {
      if (!rawFile || typeof rawFile !== 'object' || Array.isArray(rawFile)) {
        hasInvalidFile = true;
        continue;
      }
      const file = rawFile as Record<string, unknown>;
      const path = asTrimmedString(file.path);
      const xxh128 = asTrimmedString(file.XXH3_128 ?? file.xxh128);
      if (!path || !xxh128) {
        hasInvalidFile = true;
        continue;
      }
      files.push({ path, xxh128 });
    }
    if (hasInvalidFile) {
      // 一部ファイルのハッシュ欠落を黙って落とすと別バージョンへの誤検出につながるためそのバージョンを除外して警告する
      console.warn(
        `[legacyCatalogAdapter] Skipping version "${version || '(unknown)'}" of "${packageId}" because one or more files are missing path or xxh128`,
      );
      continue;
    }
    if (version && files.length > 0) {
      out.push({ version, releaseDate, files });
    }
  }
  // 完全に同一内容 (版名 + 正規化パス + ハッシュ集合が一致) の重複エントリのみ整理し
  // 内容が異なる同名重複は version.rs / version-utils 側で曖昧さエラーとして検出できるよう保持する
  const deduped: CatalogVersion[] = [];
  const seenExact = new Set<string>();
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const entry = out[i];
    const sig = entry.files
      .map((f) => `${f.path.replaceAll('\\', '/').toLowerCase()}=${f.xxh128.toLowerCase()}`)
      .toSorted()
      .join('|');
    const key = `${entry.version}\0${sig}`;
    if (seenExact.has(key)) continue;
    seenExact.add(key);
    deduped.push(entry);
  }
  return deduped.toReversed();
}

export function validateLegacyCatalogIndex(payload: unknown): asserts payload is unknown[] {
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new Error('Catalog source must be a non-empty V1 index.json array');
  }
  const seenIds = new Set<string>();
  for (const [entryIndex, rawEntry] of payload.entries()) {
    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
      throw new Error(`Invalid catalog entry at index ${entryIndex}`);
    }
    const entry = rawEntry as Record<string, unknown>;
    const id = asTrimmedString(entry.id);
    if (!id || !asTrimmedString(entry.name)) {
      throw new Error(`Catalog entry at index ${entryIndex} requires id and name`);
    }
    const idKey = id.toLowerCase();
    if (seenIds.has(idKey)) throw new Error(`Duplicate catalog package ID: ${id}`);
    seenIds.add(idKey);
    if (entry.version !== undefined && !Array.isArray(entry.version)) {
      throw new Error(`Catalog versions must be an array for ${id}`);
    }
    for (const rawVersion of (entry.version as unknown[] | undefined) ?? []) {
      if (!rawVersion || typeof rawVersion !== 'object' || Array.isArray(rawVersion)) {
        throw new Error(`Invalid version entry for ${id}`);
      }
      const version = rawVersion as Record<string, unknown>;
      const versionName = asTrimmedString(version.version);
      const rawDate = asTrimmedString(version.release_date ?? version.releaseDate);
      const rawFiles = Array.isArray(version.file) ? version.file : version.files;
      if (!versionName || !Array.isArray(rawFiles) || rawFiles.length === 0) {
        throw new Error(`Version name and files are required for ${id}`);
      }
      if (!isValidIsoDate(rawDate)) {
        throw new Error(`Invalid release_date for ${id}@${versionName}: "${rawDate}"`);
      }
      for (const rawFile of rawFiles) {
        if (!rawFile || typeof rawFile !== 'object' || Array.isArray(rawFile)) {
          throw new Error(`Invalid version file for ${id}@${versionName}`);
        }
        const file = rawFile as Record<string, unknown>;
        const path = asTrimmedString(file.path);
        const hash = asTrimmedString(file.XXH3_128 ?? file.xxh128);
        if (!path || !hash) throw new Error(`Version file path and hash are required for ${id}@${versionName}`);
      }
    }
    if (entry.installer !== undefined && entry.installer !== null) {
      if (typeof entry.installer !== 'object' || Array.isArray(entry.installer)) {
        throw new Error(`Invalid installer definition for ${id}`);
      }
      const installer = entry.installer as Record<string, unknown>;
      for (const listName of ['install', 'uninstall'] as const) {
        const rawList = installer[listName];
        if (rawList === undefined) continue;
        if (!Array.isArray(rawList)) {
          throw new Error(`installer.${listName} must be an array for ${id}`);
        }
        for (const [stepIndex, rawStep] of rawList.entries()) {
          if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
            throw new Error(`Invalid installer.${listName}[${stepIndex}] for ${id}`);
          }
          const step = rawStep as Record<string, unknown>;
          parseValidatedArgStringArray(step.args, `installer.${listName}[${stepIndex}].args for ${id}`);
        }
      }
    }
  }
}

export function adaptLegacyCatalogIndex(rawEntries: unknown[], locale = 'ja'): LegacyCatalogBundle {
  const listPackages: CatalogListPackage[] = [];
  const versionsPackages: CatalogVersions['packages'] = {};
  const metricsPackages: CatalogMetrics['packages'] = {};
  const installPackages: Record<string, CatalogInstallPackage> = {};
  const detailPackages: Record<string, CatalogDetailPackage> = {};
  const seenIds = new Set<string>();

  for (const rawEntry of rawEntries) {
    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) continue;
    const entry = rawEntry as Record<string, unknown>;
    const id = asTrimmedString(entry.id);
    const name = asTrimmedString(entry.name);
    const author = asTrimmedString(entry.author);
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);

    const { packageType, typeLabel } = mapPackageType(asTrimmedString(entry.type));
    const versions = mapVersions(entry.version, id);
    const addedAt = versions[0]?.releaseDate ?? '2025-01-01';
    const tags = asStringArray(entry.tags);
    const summary = asTrimmedString(entry.summary);
    const niconiCommonsId = asTrimmedString(entry.niconiCommonsId);
    const description = asTrimmedString(entry.description);
    const packagePageUrl = asTrimmedString(entry.repoURL);
    const originalAuthor = asTrimmedString(entry.originalAuthor);

    let thumbnail = '';
    const detailImages: string[] = [];
    if (Array.isArray(entry.images)) {
      for (const rawImg of entry.images) {
        if (!rawImg || typeof rawImg !== 'object' || Array.isArray(rawImg)) continue;
        const img = rawImg as Record<string, unknown>;
        const thumb = asTrimmedString(img.thumbnail);
        if (!thumbnail && thumb) thumbnail = thumb;
        for (const info of asStringArray(img.infoImg)) {
          if (!detailImages.includes(info)) detailImages.push(info);
        }
      }
    }

    const deprecationRaw = entry.deprecation;
    let deprecation: { message: string } | undefined;
    if (deprecationRaw && typeof deprecationRaw === 'object' && !Array.isArray(deprecationRaw)) {
      const msg = asTrimmedString((deprecationRaw as Record<string, unknown>).message);
      if (msg) deprecation = { message: msg };
    }

    listPackages.push({
      id,
      legacyId: id,
      packageType,
      packageRole: 'primaryPackage',
      addedAt,
      name,
      author: author || 'Unknown',
      ...(typeLabel ? { typeLabel } : {}),
      tags,
      summary,
      ...(niconiCommonsId ? { niconiCommonsId } : {}),
      ...(deprecation ? { deprecation } : {}),
      ...(thumbnail ? { images: { thumbnail } } : {}),
    });

    if (versions.length > 0) {
      versionsPackages[id] = { versions };
    }

    metricsPackages[id] = {
      popularity: typeof entry.popularity === 'number' && Number.isFinite(entry.popularity) ? entry.popularity : 0,
      trend: typeof entry.trend === 'number' && Number.isFinite(entry.trend) ? entry.trend : 0,
    };

    const rawInstaller =
      entry.installer && typeof entry.installer === 'object' && !Array.isArray(entry.installer)
        ? (entry.installer as Record<string, unknown>)
        : null;
    const source = rawInstaller ? mapInstallationSource(rawInstaller.source) : null;
    if (rawInstaller && source) {
      const rawInstallList = Array.isArray(rawInstaller.install) ? rawInstaller.install : [];
      const rawUninstallList = Array.isArray(rawInstaller.uninstall) ? rawInstaller.uninstall : [];
      const installSteps: Installation['installSteps'] = [];
      let hasUnsupportedInstallStep = false;
      for (const [stepIndex, rawStep] of rawInstallList.entries()) {
        const mapped = mapInstallStep(rawStep, id, stepIndex);
        if (!mapped) {
          hasUnsupportedInstallStep = true;
          break;
        }
        installSteps.push(mapped);
      }
      const uninstallSteps: Installation['uninstallSteps'] = [];
      let hasUnsupportedUninstallStep = false;
      for (const [stepIndex, rawStep] of rawUninstallList.entries()) {
        const mapped = mapUninstallStep(rawStep, id, stepIndex);
        if (!mapped) {
          hasUnsupportedUninstallStep = true;
          break;
        }
        uninstallSteps.push(mapped);
      }

      if (hasUnsupportedInstallStep || hasUnsupportedUninstallStep) {
        // 未知の action や必須項目欠落のステップを黙ってスキップして部分実行するのを防ぐ
        console.warn(
          `[legacyCatalogAdapter] Ignoring installer for "${id}" due to unsupported or invalid ${hasUnsupportedInstallStep ? 'install' : 'uninstall'} step`,
        );
      } else {
        const requires = asStringArray(entry.dependencies);
        installPackages[id] = {
          ...(requires.length > 0 ? { relations: { requires } } : {}),
          installation: {
            source,
            installSteps,
            uninstallSteps,
            ...(asTrimmedString(rawInstaller.downloadSha256)
              ? { downloadSha256: asTrimmedString(rawInstaller.downloadSha256).toLowerCase() }
              : {}),
          },
        };
      }
    }

    const licenses = Array.isArray(entry.licenses)
      ? entry.licenses.map(mapLicense).filter((l): l is CatalogLicense => l !== null)
      : [];
    detailPackages[id] = {
      packagePageUrl,
      ...(originalAuthor ? { originalAuthor } : {}),
      description: { markdownSource: description },
      licenses,
      ...(detailImages.length > 0 ? { images: { detailImages } } : {}),
    };
  }

  return {
    locale,
    list: {
      schemaVersion: 1,
      locale,
      packages: listPackages,
    },
    versions: {
      schemaVersion: 1,
      packages: versionsPackages,
    },
    metrics: {
      schemaVersion: 1,
      packages: metricsPackages,
    },
    install: {
      schemaVersion: 1,
      packages: installPackages,
    },
    detail: {
      schemaVersion: 1,
      locale,
      packages: detailPackages,
    },
  };
}
