/** 現行本番 v1 カタログ (main/index.json) との相互変換/送信ペイロード構築モジュール */
import { i18n } from '@/i18n';
import {
  isOtherRegisterLicenseType,
  isUnknownRegisterLicenseType,
  LICENSE_TEMPLATE_TYPE_VALUES,
} from '@/utils/licenseTemplates';
import { getPrimaryPackageTypeMeta } from '@/utils/query';
import { buildInstallerSource, formatArgsText, serializeInstallStep, serializeUninstallStep } from './installerRules';
import { createEmptyPackageForm } from './factories';
import {
  arrayToCommaList,
  buildPreviewUrl,
  commaListToArray,
  generateKey,
  isHttpsUrl,
  isMarkdownPath,
  normalizeArrayText,
  samePackageId,
} from './helpers';
import { getFileExtension, parseLicenses } from './parse';
import { computeRegisterRelevantHash } from './registerTestRequirement';
import type {
  RegisterCatalogItem,
  RegisterImageEntry,
  RegisterImageState,
  RegisterInstallStep,
  RegisterInstallerState,
  RegisterLicense,
  RegisterPackageForm,
  RegisterUninstallStep,
  RegisterVersion,
} from './types';
import type { RegisterSourceSubmitFile } from './build';

export const LEGACY_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const LEGACY_LICENSE_TEMPLATE_SET = new Set<string>(LICENSE_TEMPLATE_TYPE_VALUES);

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
}

function asArgStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function parseLegacyInstaller(rawInstaller: unknown): RegisterInstallerState {
  const next: RegisterInstallerState = {
    sourceType: 'directUrl',
    directUrl: '',
    boothUrl: '',
    githubOwner: '',
    githubRepo: '',
    githubPattern: '',
    googleDriveId: '',
    downloadSha256: '',
    installSteps: [],
    uninstallSteps: [],
  };
  const installer = asRecord(rawInstaller);
  if (!installer) return next;
  next.downloadSha256 = asString(installer.downloadSha256).trim().toLowerCase();

  const source = asRecord(installer.source);
  if (source) {
    const direct = asString(source.direct).trim();
    const booth = asString(source.booth).trim();
    const github = asRecord(source.github);
    const gdrive = source.GoogleDrive ?? source.googleDrive;
    if (direct) {
      next.sourceType = 'directUrl';
      next.directUrl = direct;
    } else if (booth) {
      next.sourceType = 'booth';
      next.boothUrl = booth;
    } else if (github) {
      next.sourceType = 'githubRelease';
      next.githubOwner = asString(github.owner).trim();
      next.githubRepo = asString(github.repo).trim();
      next.githubPattern = asString(github.pattern).trim();
    } else if (typeof gdrive === 'string' && gdrive.trim()) {
      next.sourceType = 'googleDrive';
      next.googleDriveId = gdrive.trim();
    } else if (asRecord(gdrive)) {
      next.sourceType = 'googleDrive';
      next.googleDriveId = asString(asRecord(gdrive)?.id).trim();
    }
  }

  const rawInstall = Array.isArray(installer.install)
    ? installer.install
    : Array.isArray(installer.installSteps)
      ? installer.installSteps
      : [];
  next.installSteps = rawInstall
    .map((rawStep): RegisterInstallStep | null => {
      const step = asRecord(rawStep);
      if (!step) return null;
      const rawAction = asString(step.action).trim();
      if (!rawAction) return null;
      const action =
        rawAction === 'extract_sfx' ? 'extractSfx' : rawAction === 'run_auo_setup' ? 'runAuoSetup' : rawAction;
      return {
        key: generateKey(),
        action,
        path: asString(step.path),
        argsText: formatArgsText(asArgStringArray(step.args)),
        from: asString(step.from),
        to: asString(step.to),
        elevate: step.elevate === true,
      };
    })
    .filter((step): step is RegisterInstallStep => step !== null);

  const rawUninstall = Array.isArray(installer.uninstall)
    ? installer.uninstall
    : Array.isArray(installer.uninstallSteps)
      ? installer.uninstallSteps
      : [];
  next.uninstallSteps = rawUninstall
    .map((rawStep): RegisterUninstallStep | null => {
      const step = asRecord(rawStep);
      if (!step) return null;
      const action = asString(step.action).trim();
      if (!action) return null;
      return {
        key: generateKey(),
        action,
        path: asString(step.path),
        argsText: formatArgsText(asArgStringArray(step.args)),
        elevate: step.elevate === true,
      };
    })
    .filter((step): step is RegisterUninstallStep => step !== null);

  return next;
}

function parseLegacyImages(rawImages: unknown, baseUrl = ''): RegisterImageState {
  let thumbnailPath = '';
  const infoPaths: string[] = [];
  if (Array.isArray(rawImages)) {
    for (const rawEntry of rawImages) {
      const entry = asRecord(rawEntry);
      if (!entry) continue;
      const thumb = asString(entry.thumbnail).trim();
      if (!thumbnailPath && thumb) thumbnailPath = thumb;
      for (const info of asStringArray(entry.infoImg)) {
        if (!infoPaths.includes(info)) infoPaths.push(info);
      }
    }
  } else if (asRecord(rawImages)) {
    const entry = asRecord(rawImages)!;
    thumbnailPath = asString(entry.thumbnail).trim();
    for (const info of asStringArray(entry.infoImg ?? entry.detailImages)) {
      if (!infoPaths.includes(info)) infoPaths.push(info);
    }
  }

  const thumbnail: RegisterImageEntry | null = thumbnailPath
    ? {
        key: generateKey(),
        existingPath: thumbnailPath,
        sourcePath: '',
        file: null,
        previewUrl: buildPreviewUrl(thumbnailPath, baseUrl),
      }
    : null;
  const info: RegisterImageEntry[] = infoPaths.map((src) => ({
    key: generateKey(),
    existingPath: src,
    sourcePath: '',
    file: null,
    previewUrl: buildPreviewUrl(src, baseUrl),
  }));
  return { thumbnail, info };
}

function parseLegacyVersions(rawVersions: unknown): RegisterVersion[] {
  if (!Array.isArray(rawVersions)) return [];
  const out: RegisterVersion[] = [];
  for (const rawVer of rawVersions) {
    const ver = asRecord(rawVer);
    if (!ver) continue;
    const rawFiles = Array.isArray(ver.file) ? ver.file : Array.isArray(ver.files) ? ver.files : [];
    out.push({
      key: generateKey(),
      version: asString(ver.version),
      releaseDate: asString(ver.release_date ?? ver.releaseDate),
      files: rawFiles
        .map((rawFile) => {
          const file = asRecord(rawFile);
          if (!file) return null;
          return {
            key: generateKey(),
            path: asString(file.path),
            xxh128: asString(file.XXH3_128 ?? file.xxh128).toLowerCase(),
            fileName: '',
          };
        })
        .filter((f): f is NonNullable<typeof f> => f !== null),
    });
  }
  return out;
}

export function legacyEntryToForm(args: {
  entry: UnknownRecord;
  baseUrl?: string;
  descriptionMarkdown?: string;
}): RegisterPackageForm {
  const { entry } = args;
  const baseUrl = args.baseUrl ?? '';
  const form = createEmptyPackageForm();
  const id = asString(entry.id).trim();
  form.id = id;
  form.legacyId = id;
  form.name = asString(entry.name);
  form.author = asString(entry.author);
  form.originalAuthor = asString(entry.originalAuthor);
  const deprecation = asRecord(entry.deprecation);
  form.deprecationEnabled = Boolean(deprecation && asString(deprecation.message).trim());
  form.deprecationMessage = asString(deprecation?.message);
  form.type = asString(entry.type);
  form.summary = asString(entry.summary);
  form.niconiCommonsId = asString(entry.niconiCommonsId ?? entry.niconiCommonsID);
  const desc = asString(entry.description).trim();
  const isExternalDesc = isHttpsUrl(desc);
  const isFile = isMarkdownPath(desc);
  form.descriptionPath = isExternalDesc || isFile ? desc : '';
  form.descriptionMode = isExternalDesc ? 'external' : 'inline';
  form.descriptionUrl = isExternalDesc ? desc : '';
  form.descriptionText = isExternalDesc ? '' : isFile ? (args.descriptionMarkdown ?? '') : asString(entry.description);
  form.packagePageUrl = asString(entry.repoURL);
  form.licenses = parseLicenses(entry.licenses, '');
  form.tagsText = arrayToCommaList(asStringArray(entry.tags));
  form.relationRequiresText = arrayToCommaList(asStringArray(entry.dependencies));
  form.installer = parseLegacyInstaller(entry.installer);
  form.versions = parseLegacyVersions(entry.version);
  if (form.versions[0]?.releaseDate) {
    form.addedAt = form.versions[0].releaseDate;
  }
  form.images = parseLegacyImages(entry.images, baseUrl);
  return form;
}

export function computeLegacyEntryRelevantHash(entry: UnknownRecord): string {
  const form = legacyEntryToForm({ entry });
  return computeRegisterRelevantHash(form);
}

export function isLegacyPackageJsonInput(raw: unknown): boolean {
  const obj = asRecord(raw);
  if (!obj) return false;
  if ('meta' in obj || 'meta.json' in obj || 'content' in obj || 'install' in obj || 'versions' in obj) {
    return false;
  }
  return (
    'id' in obj ||
    'repoURL' in obj ||
    'version' in obj ||
    'installer' in obj ||
    'name' in obj ||
    'summary' in obj ||
    'description' in obj
  );
}

export function mergeLegacyJsonIntoForm(args: {
  baseForm: RegisterPackageForm;
  patch: UnknownRecord;
  baseUrl?: string;
}): { packageForm: RegisterPackageForm; tags: string[] } {
  const { patch, baseUrl = '' } = args;
  const next: RegisterPackageForm = {
    ...args.baseForm,
    licenses: args.baseForm.licenses.map((l) => ({
      ...l,
      copyrights: l.copyrights.map((c) => ({ ...c })),
    })),
    installer: {
      ...args.baseForm.installer,
      installSteps: args.baseForm.installer.installSteps.map((s) => ({ ...s })),
      uninstallSteps: args.baseForm.installer.uninstallSteps.map((s) => ({ ...s })),
    },
    versions: args.baseForm.versions.map((v) => ({
      ...v,
      files: v.files.map((f) => ({ ...f })),
    })),
    images: {
      thumbnail: args.baseForm.images.thumbnail ? { ...args.baseForm.images.thumbnail } : null,
      info: args.baseForm.images.info.map((img) => ({ ...img })),
    },
  };

  if (typeof patch.id === 'string' && patch.id.trim()) {
    next.id = patch.id.trim();
    if (!next.legacyId) next.legacyId = next.id;
  }
  if (typeof patch.name === 'string') next.name = patch.name;
  if (typeof patch.author === 'string') next.author = patch.author;
  if (typeof patch.originalAuthor === 'string') next.originalAuthor = patch.originalAuthor;
  if (typeof patch.type === 'string') next.type = patch.type;
  if (typeof patch.summary === 'string') next.summary = patch.summary;
  if (typeof patch.repoURL === 'string') next.packagePageUrl = patch.repoURL;
  if ('niconiCommonsId' in patch || 'niconiCommonsID' in patch) {
    next.niconiCommonsId = asString(patch.niconiCommonsId ?? patch.niconiCommonsID);
  }
  if (typeof patch.description === 'string') {
    const desc = patch.description.trim();
    if (isHttpsUrl(desc)) {
      next.descriptionMode = 'external';
      next.descriptionUrl = desc;
      next.descriptionPath = desc;
    } else if (isMarkdownPath(desc)) {
      next.descriptionMode = 'inline';
      next.descriptionUrl = '';
      next.descriptionPath = desc;
    } else {
      next.descriptionMode = 'inline';
      next.descriptionUrl = '';
      next.descriptionPath = '';
      next.descriptionText = patch.description;
    }
  }
  if (Array.isArray(patch.licenses)) {
    next.licenses = parseLicenses(patch.licenses, '');
  }
  if (Array.isArray(patch.tags)) {
    next.tagsText = arrayToCommaList(asStringArray(patch.tags));
  }
  if (Array.isArray(patch.dependencies)) {
    next.relationRequiresText = arrayToCommaList(asStringArray(patch.dependencies));
  }
  if ('images' in patch && Array.isArray(patch.images)) {
    const parsedImages = parseLegacyImages(patch.images, baseUrl);
    if (parsedImages.thumbnail || parsedImages.info.length > 0) {
      next.images = parsedImages;
    }
  }
  if ('installer' in patch && asRecord(patch.installer)) {
    next.installer = parseLegacyInstaller(patch.installer);
  }
  if (Array.isArray(patch.version)) {
    next.versions = parseLegacyVersions(patch.version);
  }
  if ('deprecation' in patch) {
    const dep = asRecord(patch.deprecation);
    const msg = asString(dep?.message).trim();
    next.deprecationEnabled = Boolean(msg);
    next.deprecationMessage = msg;
  }

  return {
    packageForm: next,
    tags: commaListToArray(next.tagsText),
  };
}

function normalizeLegacyPackageType(rawType: string): string {
  const trimmed = rawType.trim();
  if (!trimmed) return '';
  const meta = getPrimaryPackageTypeMeta(trimmed);
  if (meta) return meta.label;
  return trimmed;
}

function buildLegacyLicensesPayload(licenses: RegisterLicense[]) {
  return (licenses || [])
    .map((license) => {
      const rawType = String(license.type || '').trim();
      const licenseName = String(license.licenseName || '').trim();
      const isUnknown = isUnknownRegisterLicenseType(rawType);
      const isOther = isOtherRegisterLicenseType(rawType);
      const resolvedType = isUnknown ? '不明' : isOther ? licenseName : rawType;
      const licenseBody = String(license.licenseBody || '').trim();
      const isCustom =
        license.isCustom || isUnknown || isOther || !LEGACY_LICENSE_TEMPLATE_SET.has(rawType) || licenseBody.length > 0;
      const copyrights = Array.isArray(license.copyrights)
        ? license.copyrights
            .map((c) => ({
              years: String(c?.years || '').trim(),
              holder: String(c?.holder || '').trim(),
            }))
            .filter((c) => c.years && c.holder)
        : [];
      if (!resolvedType) return null;
      return {
        type: resolvedType,
        isCustom,
        copyrights,
        licenseBody: isCustom ? (isUnknown ? null : licenseBody) : null,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
}

function buildLegacyInstallerSource(installer: RegisterInstallerState): Record<string, unknown> {
  const installerSource = buildInstallerSource(installer);
  switch (installerSource.type) {
    case 'directUrl':
      return { direct: installerSource.url };
    case 'booth':
      return { booth: installerSource.url };
    case 'githubRelease':
      return {
        github: {
          owner: installerSource.owner,
          repo: installerSource.repo,
          pattern: installerSource.pattern,
        },
      };
    case 'googleDrive':
      return { GoogleDrive: { id: installerSource.id } };
  }
}

function buildLegacyInstallerPayload(form: RegisterPackageForm) {
  const source = buildLegacyInstallerSource(form.installer);
  const install = form.installer.installSteps.map((step) => {
    const serialized = serializeInstallStep(step);
    if (serialized.action === 'extractSfx') {
      return {
        action: 'extract_sfx',
        ...(serialized.from ? { from: serialized.from } : {}),
        ...(serialized.to ? { to: serialized.to } : {}),
      };
    }
    if (serialized.action === 'runAuoSetup') {
      return { action: 'run_auo_setup', path: serialized.path };
    }
    if (serialized.action === 'run') {
      return {
        action: 'run',
        path: serialized.path,
        args: serialized.args ?? [],
        ...(serialized.elevate ? { elevate: true } : {}),
      };
    }
    return serialized;
  });
  const uninstall = form.installer.uninstallSteps.map((step) => {
    const serialized = serializeUninstallStep(step);
    if (serialized.action === 'run') {
      return {
        action: 'run',
        path: serialized.path,
        args: serialized.args ?? [],
        ...(serialized.elevate ? { elevate: true } : {}),
      };
    }
    return serialized;
  });
  const downloadSha256 = form.installer.downloadSha256.trim().toLowerCase();
  return { source, install, uninstall, ...(downloadSha256 ? { downloadSha256 } : {}) };
}

function collectUsedLegacyImageIndices(entries: RegisterImageEntry[], id: string): Set<number> {
  const used = new Set<number>();
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|/)${escapedId}_(\\d+)\\.[^./]+$`, 'i');
  for (const entry of entries) {
    if (entry.file || !entry.existingPath) continue;
    const match = entry.existingPath.trim().match(pattern);
    if (match) {
      const idx = Number.parseInt(match[1], 10);
      if (Number.isFinite(idx) && idx > 0) used.add(idx);
    }
  }
  return used;
}

function allocateNextSlot(used: Set<number>): number {
  let slot = 1;
  while (used.has(slot)) slot += 1;
  used.add(slot);
  return slot;
}

export interface LegacySubmitBuildResult {
  entry: UnknownRecord;
  nextRawEntries: UnknownRecord[];
  uploadFiles: RegisterSourceSubmitFile[];
}

export function buildLegacySubmitPayload(args: {
  form: RegisterPackageForm;
  tags: string[];
  existingRawEntries: UnknownRecord[];
  inherited?: Partial<Pick<RegisterCatalogItem, 'popularity' | 'trend'>>;
}): LegacySubmitBuildResult {
  const { form, tags, existingRawEntries, inherited = {} } = args;
  const id = form.id.trim();
  if (!id || !LEGACY_ID_PATTERN.test(id) || !id.includes('.')) {
    throw new Error(i18n.t('register:errors.packageIdInvalidDetail', { packageId: id }));
  }

  const descriptionMode = form.descriptionMode === 'external' ? 'external' : 'inline';
  const externalDescriptionUrl = form.descriptionUrl.trim();
  const useExternalDescription = descriptionMode === 'external' && isHttpsUrl(externalDescriptionUrl);
  const uploadFiles: RegisterSourceSubmitFile[] = [];

  if (!useExternalDescription) {
    const mdBlob = new Blob([form.descriptionText || ''], { type: 'text/markdown' });
    uploadFiles.push({ path: `${id}.md`, file: mdBlob });
  }

  const imageGroup: { thumbnail?: string; infoImg?: string[] } = {};
  if (form.images.thumbnail) {
    if (form.images.thumbnail.file) {
      const ext = getFileExtension(form.images.thumbnail.file.name) || 'png';
      imageGroup.thumbnail = `./image/${id}_thumbnail.${ext}`;
      uploadFiles.push({ path: `${id}_thumbnail.${ext}`, file: form.images.thumbnail.file });
    } else if (form.images.thumbnail.existingPath) {
      imageGroup.thumbnail = form.images.thumbnail.existingPath;
    }
  }

  const usedIndices = collectUsedLegacyImageIndices(form.images.info, id);
  const infoImg: string[] = [];
  for (const entryInfo of form.images.info) {
    if (entryInfo.file) {
      const ext = getFileExtension(entryInfo.file.name) || 'png';
      const slot = allocateNextSlot(usedIndices);
      infoImg.push(`./image/${id}_${slot}.${ext}`);
      uploadFiles.push({ path: `${id}_${slot}.${ext}`, file: entryInfo.file });
    } else if (entryInfo.existingPath) {
      infoImg.push(entryInfo.existingPath);
    }
  }
  if (infoImg.length > 0) {
    imageGroup.infoImg = infoImg;
  }

  const existingIndex = existingRawEntries.findIndex((raw) => samePackageId(asString(raw.id), id));
  const existingEntry = existingIndex >= 0 ? existingRawEntries[existingIndex] : null;
  const existingId = existingEntry ? asString(existingEntry.id).trim() : '';
  if (existingEntry && existingId && existingId !== id) {
    throw new Error(
      i18n.t('register:validation.idCaseConflict', {
        existingId,
        id,
        defaultValue: `Cannot use package ID "${id}" because it conflicts in letter case with existing ID "${existingId}".`,
      }),
    );
  }
  const popularity = toFiniteNumber(inherited.popularity ?? existingEntry?.popularity, 0);
  const trend = toFiniteNumber(inherited.trend ?? existingEntry?.trend, 0);
  const latestVersion = form.versions.at(-1)?.version.trim() ?? '';
  const deprecationMessage = form.deprecationEnabled ? form.deprecationMessage.trim() : '';
  const originalAuthor = form.originalAuthor.trim();
  const niconiCommonsId = form.niconiCommonsId.trim();
  const normalizedTags = Array.isArray(tags) ? normalizeArrayText(tags) : commaListToArray(form.tagsText);

  const entry: UnknownRecord = {
    id,
    name: form.name.trim(),
    type: normalizeLegacyPackageType(form.type),
    summary: form.summary.trim(),
    description: useExternalDescription ? externalDescriptionUrl : `./md/${id}.md`,
    author: form.author.trim(),
    ...(originalAuthor ? { originalAuthor } : {}),
    repoURL: form.packagePageUrl.trim(),
    'latest-version': latestVersion,
    popularity,
    trend,
    ...(deprecationMessage ? { deprecation: { message: deprecationMessage } } : {}),
    licenses: buildLegacyLicensesPayload(form.licenses),
    ...(niconiCommonsId ? { niconiCommonsId } : {}),
    tags: normalizedTags,
    dependencies: commaListToArray(form.relationRequiresText),
    images: imageGroup.thumbnail || imageGroup.infoImg ? [imageGroup] : [],
    installer: buildLegacyInstallerPayload(form),
    version: form.versions.map((ver) => ({
      version: ver.version.trim(),
      release_date: ver.releaseDate.trim(),
      file: ver.files.map((f) => ({
        path: f.path.trim(),
        XXH3_128: f.xxh128.trim().toLowerCase(),
      })),
    })),
  };

  const nextRawEntries =
    existingIndex >= 0
      ? existingRawEntries.map((raw, index) => (index === existingIndex ? entry : raw))
      : [...existingRawEntries, entry];

  const indexJsonBlob = new Blob([`${JSON.stringify(nextRawEntries, null, 2)}\n`], {
    type: 'application/json',
  });
  uploadFiles.push({ path: 'index.json', file: indexJsonBlob });

  return {
    entry,
    nextRawEntries,
    uploadFiles,
  };
}
