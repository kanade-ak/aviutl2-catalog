import { normalizeArrayText } from './helpers';
import { SUPPORTED_SOURCE_LOCALES } from './constants';
import { buildInstallerSource, serializeInstallStep, serializeUninstallStep } from './installerRules';
import { computeRegisterRelevantHash } from './registerTestRequirement';
import type { RegisterCatalogItem, RegisterInstallerTestItem, RegisterLicense, RegisterPackageForm } from './types';
import { catalogPackageTypeSchema, type CatalogPackageType } from '@/utils/catalog-schema/shared/commonSchema';
import type { CatalogLicense } from '@/utils/catalog-schema/shared/licenseSchema';
import type { CatalogVersion } from '@/utils/catalog-schema/shared/versionSchema';
import type { Installer } from '@/utils/installer/types';
import { i18n } from '@/i18n';
import { ipc } from '@/utils/invokeIpc';
import { getPrimaryPackageTypeMeta } from '@/utils/query';
import {
  isOtherRegisterLicenseType,
  isUnknownRegisterLicenseType,
  LICENSE_TEMPLATE_TYPE_VALUES,
} from '@/utils/licenseTemplates';

const SOURCE_LICENSE_TEMPLATE_TYPES = new Set<string>(LICENSE_TEMPLATE_TYPE_VALUES);

export interface RegisterSourceSubmitFile {
  path: string;
  file: Blob | File;
}

export function buildInstallerPayload(form: RegisterPackageForm): Installer {
  const downloadSha256 = form.installer.downloadSha256.trim().toLowerCase();
  return {
    source: buildInstallerSource(form.installer),
    installSteps: form.installer.installSteps.map(serializeInstallStep),
    uninstallSteps: form.installer.uninstallSteps.map(serializeUninstallStep),
    ...(downloadSha256 ? { downloadSha256 } : {}),
  };
}

function buildVersionPayload(form: RegisterPackageForm): CatalogVersion[] {
  return form.versions.map((version) => ({
    version: version.version.trim(),
    releaseDate: version.releaseDate.trim(),
    files: version.files.map((file) => ({
      path: file.path.trim(),
      xxh128: file.xxh128.trim().toLowerCase(),
    })),
  }));
}

export function buildSourceLicensesPayload(licenses: RegisterLicense[]): CatalogLicense[] {
  return licenses
    .map((license): CatalogLicense | null => {
      const rawType = String(license.type || '').trim();
      const licenseName = String(license.licenseName || '').trim();
      const licenseBody = String(license.licenseBody || '').trim();
      const copyrights = license.copyrights
        .map((copyright) => ({ years: copyright.years.trim(), holder: copyright.holder.trim() }))
        .filter((copyright) => copyright.years && copyright.holder);
      if (!rawType) return null;
      if (isUnknownRegisterLicenseType(rawType)) return { type: 'unknown' };
      if (isOtherRegisterLicenseType(rawType)) {
        if (!licenseBody) return null;
        return { type: 'custom', ...(licenseName ? { name: licenseName } : {}), licenseBody };
      }
      if (license.isCustom || licenseBody) {
        const name = licenseName || (rawType !== 'custom' && rawType !== 'other' ? rawType : '');
        return { type: 'custom', ...(name ? { name } : {}), licenseBody };
      }
      if (!SOURCE_LICENSE_TEMPLATE_TYPES.has(rawType)) return null;
      return { type: rawType, ...(copyrights.length ? { copyrights } : {}) } as CatalogLicense;
    })
    .filter((value): value is CatalogLicense => value !== null);
}

export function normalizeSourcePackageType(value: unknown): CatalogPackageType {
  const raw = String(value || '').trim();
  const direct = catalogPackageTypeSchema.safeParse(raw);
  if (direct.success) return direct.data;
  const meta = getPrimaryPackageTypeMeta(raw);
  if (meta) {
    const keyMap: Record<string, CatalogPackageType> = {
      core: 'core',
      mod: 'mod',
      'input-plugin': 'inputPlugin',
      'output-plugin': 'outputPlugin',
      'general-plugin': 'generalPlugin',
      'filter-plugin': 'filterPlugin',
      script: 'script',
    };
    if (keyMap[meta.key]) return keyMap[meta.key];
  }
  const localizedTypes: Array<[CatalogPackageType, string]> = [
    ['core', 'core'],
    ['mod', 'mod'],
    ['inputPlugin', 'inputPlugin'],
    ['outputPlugin', 'outputPlugin'],
    ['generalPlugin', 'generalPlugin'],
    ['filterPlugin', 'filterPlugin'],
    ['script', 'script'],
  ];
  for (const locale of SUPPORTED_SOURCE_LOCALES) {
    const fixedT = i18n.getFixedT(locale, 'common');
    for (const [type, translationKey] of localizedTypes) {
      if (raw === fixedT(`packageTypes.${translationKey}`)) return type;
    }
  }
  for (const [type, translationKey] of localizedTypes) {
    if (raw === i18n.t(`common:packageTypes.${translationKey}`)) return type;
  }
  return 'custom';
}

export function computeLatestVersion(form: RegisterPackageForm): string {
  if (!form.versions.length) return '';
  return form.versions[form.versions.length - 1].version.trim();
}

export async function computeHashFromFile(filePath: string): Promise<string> {
  if (!filePath) return '';
  const hex = await ipc.calcXxh3Hex({ path: filePath });
  if (!hex || typeof hex !== 'string') throw new Error(i18n.t('register:errors.versionHashFailed'));
  return hex.toLowerCase();
}

export function buildRegisterCatalogItem(
  form: RegisterPackageForm,
  tags: string[],
  inherited: Partial<Pick<RegisterCatalogItem, 'popularity' | 'trend'>> = {},
): RegisterCatalogItem {
  const id = form.id.trim();
  const deprecationEnabled = form.deprecationEnabled;
  const deprecationMessage = deprecationEnabled ? form.deprecationMessage.trim() : '';
  const popularity = Number(inherited.popularity);
  const trend = Number(inherited.trend);
  return {
    id,
    legacyId: form.legacyId.trim() || id,
    packageType: normalizeSourcePackageType(form.type),
    packageRole: form.packageRole || 'primaryPackage',
    name: form.name.trim(),
    author: form.author.trim(),
    summary: form.summary.trim(),
    typeLabel: form.type.trim(),
    tags: normalizeArrayText(tags),
    latestVersion: computeLatestVersion(form),
    latestReleaseDate: form.versions.at(-1)?.releaseDate?.trim() ?? '',
    popularity: Number.isFinite(popularity) ? popularity : 0,
    trend: Number.isFinite(trend) ? trend : 0,
    registerRelevantHash: computeRegisterRelevantHash(form),
    ...(deprecationEnabled ? { deprecation: { message: deprecationMessage } } : {}),
  };
}

export function buildInstallerTestItem(form: RegisterPackageForm): RegisterInstallerTestItem {
  return {
    id: form.id.trim() || 'installer-test',
    installer: buildInstallerPayload(form),
    latestVersion: computeLatestVersion(form),
    versions: buildVersionPayload(form),
  };
}
