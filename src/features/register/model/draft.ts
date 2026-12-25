/**
 * Draft persistence utilities for register form
 */
import { i18n } from '@/i18n';
import { normalizeRegisterLicenseType } from '@/utils/licenseTemplates';
import { basename, computeStableTextHash, generateKey, normalizeArrayText, samePackageId } from './helpers';
import { normalizeInstallStepState, normalizeUninstallStepState } from './installerRules';
import { getFileExtension } from './parse';
import { createEmptyLicense, createEmptyPackageForm } from './factories';
import type { RegisterImageEntry, RegisterPackageForm } from './types';
import * as tauriFs from '@tauri-apps/plugin-fs';
import * as z from 'zod';

const DRAFT_STORAGE_PREFIX = 'register-draft:';
const unknownObjectSchema = z.object({}).catchall(z.unknown());
const registerDraftRecordSchema = z.object({
  draftId: z.string().trim().min(1),
  packageId: z.string().trim(),
  packageName: z.string().optional(),
  packageSender: z.string().optional(),
  tags: z.array(z.unknown()).optional(),
  savedAt: z.number().finite().optional(),
  contentHash: z.string().optional(),
  installerTestedHash: z.string().optional(),
  uninstallerTestedHash: z.string().optional(),
  lastSubmittedHash: z.string().optional(),
  lastSubmitAt: z.number().finite().optional(),
  lastSubmitError: z.string().optional(),
  form: unknownObjectSchema,
});

export interface RegisterDraftImageSnapshot {
  key: string;
  existingPath: string;
  sourcePath: string;
  previewPath: string;
}

export interface RegisterDraftImageStateSnapshot {
  thumbnail: RegisterDraftImageSnapshot | null;
  info: RegisterDraftImageSnapshot[];
}

export type RegisterDraftFormSnapshot = Omit<RegisterPackageForm, 'images'> & {
  images: RegisterDraftImageStateSnapshot;
};

export interface RegisterDraftRecord {
  draftId: string;
  packageId: string;
  packageName: string;
  packageSender: string;
  tags: string[];
  savedAt: number;
  contentHash: string;
  installerTestedHash: string;
  uninstallerTestedHash: string;
  lastSubmittedHash: string;
  lastSubmitAt: number;
  lastSubmitError: string;
  form: RegisterDraftFormSnapshot;
}

export interface RegisterDraftRestoreResult {
  packageForm: RegisterPackageForm;
  packageSender: string;
  tags: string[];
  warnings: string[];
}

export type RegisterDraftTestKind = 'installer' | 'uninstaller';

let registerDraftRevision = 0;
const registerDraftListeners = new Set<() => void>();

function emitRegisterDraftChange(): void {
  registerDraftRevision += 1;
  registerDraftListeners.forEach((listener) => {
    try {
      listener();
    } catch {}
  });
}

export function getRegisterDraftRevision(): number {
  return registerDraftRevision;
}

export function subscribeRegisterDrafts(listener: () => void): () => void {
  registerDraftListeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(DRAFT_STORAGE_PREFIX)) {
      emitRegisterDraftChange();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
  }
  return () => {
    registerDraftListeners.delete(listener);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
    }
  };
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function createDraftStorageKey(draftId: string): string {
  return `${DRAFT_STORAGE_PREFIX}${encodeURIComponent(draftId)}`;
}

function createDraftId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isStoredBlobUrl(url: string): boolean {
  return typeof url === 'string' && url.startsWith('blob:');
}

function toDraftImageSnapshot(entry: RegisterImageEntry): RegisterDraftImageSnapshot {
  const previewPath =
    typeof entry.previewUrl === 'string' && entry.previewUrl && !isStoredBlobUrl(entry.previewUrl)
      ? entry.previewUrl
      : '';
  return {
    key: String(entry.key || generateKey()),
    existingPath: String(entry.existingPath || ''),
    sourcePath: String(entry.sourcePath || ''),
    previewPath,
  };
}

function stripLegacyV2FormFields(raw: Record<string, unknown>): Omit<RegisterPackageForm, 'images'> {
  const {
    images: _images,
    relations: _relations,
    sourceLocale: _sourceLocale,
    localizedContents: _localizedContents,
    changelogMode: _changelogMode,
    changelogUrl: _changelogUrl,
    changelogPath: _changelogPath,
    changelogText: _changelogText,
    noticePath: _noticePath,
    noticeText: _noticeText,
    relationRecommendsText: _relationRecommendsText,
    relationConflictsText: _relationConflictsText,
    relationSimilarText: _relationSimilarText,
    relationReplacesText: _relationReplacesText,
    relationForkOfText: _relationForkOfText,
    ...rest
  } = raw;
  return rest as unknown as Omit<RegisterPackageForm, 'images'>;
}

function toDraftFormSnapshot(form: RegisterPackageForm): RegisterDraftFormSnapshot {
  const rest = stripLegacyV2FormFields(form as unknown as Record<string, unknown>);
  return {
    ...rest,
    images: {
      thumbnail: form.images.thumbnail ? toDraftImageSnapshot(form.images.thumbnail) : null,
      info: Array.isArray(form.images.info) ? form.images.info.map(toDraftImageSnapshot) : [],
    },
  };
}

function sanitizeDraftImageSnapshot(entry: unknown): RegisterDraftImageSnapshot | null {
  if (!entry || typeof entry !== 'object') return null;
  const candidate = entry as Partial<RegisterDraftImageSnapshot>;
  return {
    key: String(candidate.key || generateKey()),
    existingPath: String(candidate.existingPath || ''),
    sourcePath: String(candidate.sourcePath || ''),
    previewPath:
      typeof candidate.previewPath === 'string' && candidate.previewPath && !isStoredBlobUrl(candidate.previewPath)
        ? candidate.previewPath
        : '',
  };
}

function sanitizeDraftFormSnapshot(form: RegisterDraftFormSnapshot): RegisterDraftFormSnapshot {
  const rest = stripLegacyV2FormFields((form || {}) as unknown as Record<string, unknown>);
  const licenses = Array.isArray(form?.licenses) ? form.licenses : [];
  const installer =
    form?.installer && typeof form.installer === 'object' ? form.installer : ({} as RegisterPackageForm['installer']);
  const installSteps = Array.isArray(installer.installSteps) ? installer.installSteps : [];
  const uninstallSteps = Array.isArray(installer.uninstallSteps) ? installer.uninstallSteps : [];
  const versions = Array.isArray(form?.versions) ? form.versions : [];
  const images = form?.images && typeof form.images === 'object' ? form.images : { thumbnail: null, info: [] };
  return {
    ...rest,
    licenses: licenses.map((license) => ({
      ...license,
      key: String(license.key || generateKey()),
      type: normalizeRegisterLicenseType(license.type),
      copyrights: (Array.isArray(license.copyrights) ? license.copyrights : []).map((copyright) => ({
        ...copyright,
        key: String(copyright.key || generateKey()),
        years: String(copyright.years || ''),
        holder: String(copyright.holder || ''),
      })),
    })),
    installer: {
      ...installer,
      downloadSha256: String(installer.downloadSha256 || ''),
      installSteps: installSteps.map((step) => normalizeInstallStepState(step)),
      uninstallSteps: uninstallSteps.map((step) => normalizeUninstallStepState(step)),
    },
    versions: versions.map((version) => ({
      ...version,
      key: String(version.key || generateKey()),
      files: (Array.isArray(version.files) ? version.files : []).map((file) => ({
        ...file,
        key: String(file.key || generateKey()),
        path: String(file.path || ''),
        xxh128: String(file.xxh128 || '').toLowerCase(),
        fileName: String(file.fileName || ''),
      })),
    })),
    images: {
      thumbnail: sanitizeDraftImageSnapshot(images.thumbnail ?? null),
      info: (Array.isArray(images.info) ? images.info : [])
        .map((entry) => sanitizeDraftImageSnapshot(entry))
        .filter((entry): entry is RegisterDraftImageSnapshot => entry !== null),
    },
  };
}

function normalizeDraftImageSnapshot(
  entry: RegisterDraftImageSnapshot | null,
): Omit<RegisterDraftImageSnapshot, 'key' | 'previewPath'> | null {
  if (!entry) return null;
  return {
    existingPath: String(entry.existingPath || ''),
    sourcePath: String(entry.sourcePath || ''),
  };
}

function normalizeDraftFormSnapshot(form: RegisterDraftFormSnapshot) {
  const rest = stripLegacyV2FormFields((form || {}) as unknown as Record<string, unknown>);
  // 旧形式の下書き (installer / versions などの欠落) でも落ちないよう防御的に正規化する
  const licenses = Array.isArray(form?.licenses) ? form.licenses : [];
  const installer =
    form?.installer && typeof form.installer === 'object' ? form.installer : ({} as RegisterPackageForm['installer']);
  const installSteps = Array.isArray(installer.installSteps) ? installer.installSteps : [];
  const uninstallSteps = Array.isArray(installer.uninstallSteps) ? installer.uninstallSteps : [];
  const versions = Array.isArray(form?.versions) ? form.versions : [];
  const images = form?.images && typeof form.images === 'object' ? form.images : { thumbnail: null, info: [] };
  return {
    ...rest,
    licenses: licenses.map((license) => ({
      type: normalizeRegisterLicenseType(license.type),
      licenseName: license.licenseName,
      isCustom: license.isCustom,
      licenseBody: license.licenseBody,
      copyrights: (Array.isArray(license.copyrights) ? license.copyrights : []).map((copyright) => ({
        years: copyright.years,
        holder: copyright.holder,
      })),
    })),
    installer: {
      ...installer,
      installSteps: installSteps.map((step) => {
        const normalized = normalizeInstallStepState(step);
        return {
          action: normalized.action,
          path: normalized.path,
          argsText: normalized.argsText,
          from: normalized.from,
          to: normalized.to,
          elevate: normalized.elevate,
        };
      }),
      uninstallSteps: uninstallSteps.map((step) => {
        const normalized = normalizeUninstallStepState(step);
        return {
          action: normalized.action,
          path: normalized.path,
          argsText: normalized.argsText,
          elevate: normalized.elevate,
        };
      }),
    },
    versions: versions.map((version) => ({
      version: version.version,
      releaseDate: version.releaseDate,
      files: (Array.isArray(version.files) ? version.files : []).map((file) => ({
        path: file.path,
        xxh128: String(file.xxh128 || '').toLowerCase(),
        fileName: file.fileName,
      })),
    })),
    images: {
      thumbnail: normalizeDraftImageSnapshot(images.thumbnail ?? null),
      info: (Array.isArray(images.info) ? images.info : []).map((entry) => normalizeDraftImageSnapshot(entry)),
    },
  };
}

export function computeRegisterDraftContentHash(args: {
  packageForm: RegisterPackageForm;
  tags: string[];
  packageSender: string;
}): string {
  const snapshot = toDraftFormSnapshot(args.packageForm);
  const normalized = {
    form: normalizeDraftFormSnapshot(snapshot),
    tags: normalizeArrayText(args.tags),
    packageSender: String(args.packageSender || '').trim(),
  };
  return computeStableTextHash(JSON.stringify(normalized));
}

export function isRegisterDraftPending(record: RegisterDraftRecord): boolean {
  return String(record.contentHash || '') !== String(record.lastSubmittedHash || '');
}

function parseDraftRecord(raw: unknown): RegisterDraftRecord | null {
  const parsed = registerDraftRecordSchema.safeParse(raw);
  if (!parsed.success) return null;
  const candidate = parsed.data;
  const draftId = candidate.draftId.trim();
  const fallbackContentHash = computeStableTextHash(
    JSON.stringify({
      form: normalizeDraftFormSnapshot(candidate.form as RegisterDraftFormSnapshot),
      tags: normalizeArrayText(Array.isArray(candidate.tags) ? candidate.tags : []),
      packageSender: String(candidate.packageSender || '').trim(),
    }),
  );
  return {
    draftId,
    packageId: candidate.packageId.trim(),
    packageName: String(candidate.packageName || candidate.packageId || ''),
    packageSender: String(candidate.packageSender || ''),
    tags: normalizeArrayText(Array.isArray(candidate.tags) ? candidate.tags : []),
    savedAt: Number.isFinite(candidate.savedAt) ? Number(candidate.savedAt) : Date.now(),
    contentHash: String(candidate.contentHash || fallbackContentHash),
    installerTestedHash: String(candidate.installerTestedHash || ''),
    uninstallerTestedHash: String(candidate.uninstallerTestedHash || ''),
    lastSubmittedHash: String(candidate.lastSubmittedHash || ''),
    lastSubmitAt: Number.isFinite(candidate.lastSubmitAt) ? Number(candidate.lastSubmitAt) : 0,
    lastSubmitError: String(candidate.lastSubmitError || ''),
    form: sanitizeDraftFormSnapshot(candidate.form as RegisterDraftFormSnapshot),
  };
}

function inferMimeType(path: string): string {
  const ext = getFileExtension(path);
  if (!ext) return 'application/octet-stream';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'bmp') return 'image/bmp';
  return 'application/octet-stream';
}

export async function readRegisterImageFileFromPath(path: string): Promise<File> {
  const bytes = await tauriFs.readFile(path);
  const filename = basename(path) || 'image';
  return new File([bytes], filename, { type: inferMimeType(path) });
}

async function readFileFromPath(path: string): Promise<File> {
  return readRegisterImageFileFromPath(path);
}

async function restoreImageEntry(
  snapshot: RegisterDraftImageSnapshot,
  warnings: string[],
  label: string,
): Promise<RegisterImageEntry> {
  const key = String(snapshot.key || generateKey());
  const existingPath = String(snapshot.existingPath || '');
  const sourcePath = String(snapshot.sourcePath || '');
  const previewPath = String(snapshot.previewPath || '');
  if (!sourcePath) {
    return {
      key,
      existingPath,
      sourcePath: '',
      file: null,
      previewUrl: previewPath || existingPath || '',
    };
  }
  try {
    const file = await readFileFromPath(sourcePath);
    return {
      key,
      existingPath,
      sourcePath,
      file,
      previewUrl: URL.createObjectURL(file),
    };
  } catch {
    warnings.push(i18n.t('register:errors.restoreImageSourceMissing', { label, sourcePath }));
    return {
      key,
      existingPath,
      sourcePath,
      file: null,
      previewUrl: previewPath || existingPath || '',
    };
  }
}

export function hasRegisterDraftInput(args: {
  packageForm: RegisterPackageForm;
  tags: string[];
  packageSender: string;
}): boolean {
  const { packageForm, tags, packageSender } = args;
  if (
    packageForm.id.trim() ||
    packageForm.name.trim() ||
    packageForm.author.trim() ||
    packageForm.originalAuthor.trim() ||
    packageForm.type.trim() ||
    packageForm.summary.trim() ||
    packageForm.niconiCommonsId.trim() ||
    packageForm.packagePageUrl.trim() ||
    packageForm.descriptionText.trim() ||
    packageForm.descriptionUrl.trim() ||
    packageForm.deprecationEnabled ||
    packageForm.deprecationMessage.trim() ||
    packageForm.relationRequiresText.trim() ||
    packageSender.trim() ||
    normalizeArrayText(tags).length > 0
  ) {
    return true;
  }
  if (
    packageForm.licenses.some(
      (license) =>
        license.type.trim() ||
        license.licenseName.trim() ||
        license.licenseBody.trim() ||
        license.copyrights.some((c) => c.years.trim() || c.holder.trim()),
    )
  ) {
    return true;
  }
  const inst = packageForm.installer;
  if (
    inst.directUrl.trim() ||
    inst.boothUrl.trim() ||
    inst.githubOwner.trim() ||
    inst.githubRepo.trim() ||
    inst.githubPattern.trim() ||
    inst.googleDriveId.trim() ||
    inst.installSteps.length > 0 ||
    inst.uninstallSteps.length > 0
  ) {
    return true;
  }
  if (packageForm.versions.length > 0) return true;
  if (packageForm.images.thumbnail || packageForm.images.info.length > 0) return true;
  return false;
}

export function saveRegisterDraft(args: {
  packageForm: RegisterPackageForm;
  tags: string[];
  packageSender: string;
  draftId?: string;
  packageId?: string;
}): RegisterDraftRecord {
  const storage = getStorage();
  if (!storage) {
    throw new Error(i18n.t('register:errors.draftUnavailable'));
  }
  const requestedDraftId = String(args.draftId || '').trim();
  const requestedPackageId = String(args.packageId || '').trim();
  const fallbackPackageId = String(args.packageForm.id || '').trim();
  const resolvedLookupPackageId = requestedPackageId || fallbackPackageId;
  const previous = requestedDraftId
    ? getRegisterDraftById(requestedDraftId)
    : resolvedLookupPackageId
      ? getRegisterDraft(resolvedLookupPackageId)
      : null;
  const packageId = resolvedLookupPackageId;
  const draftId = String(previous?.draftId || requestedDraftId || createDraftId()).trim();
  const contentHash = computeRegisterDraftContentHash(args);
  const record: RegisterDraftRecord = {
    draftId,
    packageId,
    packageName: String(args.packageForm.name || packageId || '').trim(),
    packageSender: String(args.packageSender || ''),
    tags: normalizeArrayText(args.tags),
    savedAt: Date.now(),
    contentHash,
    installerTestedHash: String(previous?.installerTestedHash || ''),
    uninstallerTestedHash: String(previous?.uninstallerTestedHash || ''),
    lastSubmittedHash: String(previous?.lastSubmittedHash || ''),
    lastSubmitAt: Number(previous?.lastSubmitAt || 0),
    lastSubmitError: String(previous?.lastSubmitError || ''),
    form: toDraftFormSnapshot(args.packageForm),
  };
  storage.setItem(createDraftStorageKey(draftId), JSON.stringify(record));
  if (packageId) {
    const records = listRegisterDraftRecords();
    for (let i = 0; i < records.length; i += 1) {
      const current = records[i];
      if (!samePackageId(current.packageId, packageId)) continue;
      if (current.draftId === draftId) continue;
      storage.removeItem(createDraftStorageKey(current.draftId));
    }
  }
  emitRegisterDraftChange();
  return record;
}

export function getRegisterDraftById(draftId: string): RegisterDraftRecord | null {
  const storage = getStorage();
  if (!storage) return null;
  const id = String(draftId || '').trim();
  if (!id) return null;
  const raw = storage.getItem(createDraftStorageKey(id));
  if (!raw) return null;
  try {
    return parseDraftRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function getRegisterDraft(packageId: string): RegisterDraftRecord | null {
  const id = String(packageId || '').trim();
  if (!id) return null;
  const records = listRegisterDraftRecords();
  for (let i = 0; i < records.length; i += 1) {
    if (samePackageId(records[i].packageId, id)) return records[i];
  }
  return null;
}

export function listRegisterDraftRecords(): RegisterDraftRecord[] {
  const storage = getStorage();
  if (!storage) return [];
  const items: RegisterDraftRecord[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key || !key.startsWith(DRAFT_STORAGE_PREFIX)) continue;
    const raw = storage.getItem(key);
    if (!raw) continue;
    try {
      const record = parseDraftRecord(JSON.parse(raw));
      if (!record) continue;
      items.push(record);
    } catch {
      // ignore broken records
    }
  }
  return items.toSorted((a, b) => b.savedAt - a.savedAt);
}

export function updateRegisterDraftSubmitState(args: {
  draftId: string;
  submittedHash?: string;
  errorMessage?: string;
}): RegisterDraftRecord | null {
  const record = getRegisterDraftById(args.draftId);
  if (!record) return null;
  const next: RegisterDraftRecord = {
    ...record,
    lastSubmitAt: Date.now(),
    lastSubmitError: String(args.errorMessage || ''),
    ...(args.errorMessage ? {} : { lastSubmittedHash: String(args.submittedHash || '') }),
  };
  const storage = getStorage();
  if (!storage) return null;
  storage.setItem(createDraftStorageKey(next.draftId), JSON.stringify(next));
  emitRegisterDraftChange();
  return next;
}

export function updateRegisterDraftTestState(args: {
  draftId: string;
  kind: RegisterDraftTestKind;
  testedHash: string;
}): RegisterDraftRecord | null {
  const record = getRegisterDraftById(args.draftId);
  if (!record) return null;
  const testedHash = String(args.testedHash || '');
  if (!testedHash) {
    return null;
  }
  const next: RegisterDraftRecord = {
    ...record,
    ...(args.kind === 'installer' ? { installerTestedHash: testedHash } : { uninstallerTestedHash: testedHash }),
  };
  const storage = getStorage();
  if (!storage) return null;
  storage.setItem(createDraftStorageKey(next.draftId), JSON.stringify(next));
  emitRegisterDraftChange();
  return next;
}

export function deleteRegisterDraft(draftId: string): void {
  const storage = getStorage();
  if (!storage) return;
  const id = String(draftId || '').trim();
  if (!id) return;
  storage.removeItem(createDraftStorageKey(id));
  emitRegisterDraftChange();
}

export async function restoreRegisterDraft(record: RegisterDraftRecord): Promise<RegisterDraftRestoreResult> {
  const warnings: string[] = [];
  const source = (record.form || {}) as RegisterDraftFormSnapshot;
  const imageSnapshot = source.images || { thumbnail: null, info: [] };
  const thumbnail = imageSnapshot.thumbnail
    ? await restoreImageEntry(imageSnapshot.thumbnail, warnings, i18n.t('register:images.thumbnailTitle'))
    : null;
  const infoEntries = Array.isArray(imageSnapshot.info) ? imageSnapshot.info : [];
  const info: RegisterImageEntry[] = [];
  for (let i = 0; i < infoEntries.length; i += 1) {
    const restored = await restoreImageEntry(
      infoEntries[i],
      warnings,
      i18n.t('register:errors.infoImageLabel', { index: i + 1 }),
    );
    info.push(restored);
  }
  const rest = stripLegacyV2FormFields(source as unknown as Record<string, unknown>);
  const defaults = createEmptyPackageForm();
  const packageForm: RegisterPackageForm = {
    ...defaults,
    ...rest,
    licenses:
      Array.isArray(rest.licenses) && rest.licenses.length > 0
        ? rest.licenses.map((license) => ({
            ...license,
            type: normalizeRegisterLicenseType(license.type),
            copyrights:
              Array.isArray(license.copyrights) && license.copyrights.length > 0
                ? license.copyrights
                : defaults.licenses[0].copyrights,
          }))
        : [createEmptyLicense()],
    images: {
      thumbnail,
      info,
    },
  };
  return {
    packageForm,
    packageSender: String(record.packageSender || ''),
    tags: normalizeArrayText(record.tags),
    warnings,
  };
}
