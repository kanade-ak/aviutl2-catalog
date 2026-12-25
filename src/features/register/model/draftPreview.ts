/** 下書き (RegisterDraftRecord) を一覧カード/詳細プレビュー用データへ変換するアダプタ */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { i18n } from '@/i18n';
import type { CatalogDetailPackage } from '@/utils/catalog-schema/distribution/detailSchema';
import type { CatalogInstallPackage } from '@/utils/catalog-schema/distribution/installSchema';
import type { CatalogLicense } from '@/utils/catalog-schema/shared/licenseSchema';
import { isUrlLike } from '@/utils/catalog-schema/utils/pathUtils';
import { loadDetailCatalog, loadRegisterCatalogSource } from '@/utils/catalogClient';
import type { CatalogStorePackage } from '@/utils/catalogStore';
import { MISSING_DETECT_RESULT } from '@/utils/detectResult';
import { resolveDisplayAssetUrl } from '@/utils/displayAssetUrl';
import { normalize } from '@/utils/text';
import { buildSourceLicensesPayload, computeLatestVersion, normalizeSourcePackageType } from './build';
import {
  getRegisterDraftById,
  getRegisterDraftRevision,
  isRegisterDraftPending,
  listRegisterDraftRecords,
  readRegisterImageFileFromPath,
  subscribeRegisterDrafts,
  type RegisterDraftImageSnapshot,
  type RegisterDraftRecord,
} from './draft';
import { commaListToArray, normalizeArrayText, samePackageId } from './helpers';
import type { RegisterLicense, RegisterPackageForm } from './types';

export interface DraftPreviewResolvedImages {
  thumbnailUrl: string;
  detailImageUrls: string[];
  objectUrls: string[];
  warnings: string[];
}

export interface DraftPackagePreviewModel {
  draftId: string;
  packageId: string;
  hasPackageId: boolean;
  isExistingPackage: boolean;
  existingCatalogItem: CatalogStorePackage | null;
  savedAt: number;
  item: CatalogStorePackage;
  detailPackage: CatalogDetailPackage;
  relations: CatalogInstallPackage['relations'] | null;
  descriptionSource: string;
  descriptionForceInline: boolean;
  changelogSource: string;
  changelogForceInline: boolean;
  noticeSource: string;
  noticeForceInline: boolean;
  detailImageUrls: string[];
  heroImage: string;
  baseUrl: string;
}

function isDirectDisplayUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return (
    isUrlLike(trimmed) ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('asset:') ||
    trimmed.startsWith('tauri:')
  );
}

function resolveSnapshotStaticUrl(
  snapshot: RegisterDraftImageSnapshot | null | undefined,
  options: { baseUrl?: string; fallbackUrl?: string } = {},
): string {
  if (!snapshot) return '';
  const previewPath = String(snapshot.previewPath || '').trim();
  if (previewPath && isDirectDisplayUrl(previewPath)) {
    return previewPath;
  }
  const existingPath = String(snapshot.existingPath || '').trim();
  if (existingPath) {
    if (isDirectDisplayUrl(existingPath)) {
      return existingPath;
    }
    if (options.baseUrl) {
      return resolveDisplayAssetUrl(options.baseUrl, existingPath);
    }
  }
  if (previewPath && options.baseUrl) {
    return resolveDisplayAssetUrl(options.baseUrl, previewPath);
  }
  return String(options.fallbackUrl || '').trim();
}

export function revokeDraftPreviewObjectUrls(urls: readonly string[]): void {
  for (const url of urls) {
    if (typeof url === 'string' && url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
  }
}

async function resolveSingleImageSnapshot(
  snapshot: RegisterDraftImageSnapshot | null | undefined,
  options: {
    baseUrl?: string;
    fallbackUrl?: string;
    label: string;
    objectUrls: string[];
    warnings: string[];
  },
): Promise<string> {
  if (!snapshot) return '';
  const sourcePath = String(snapshot.sourcePath || '').trim();
  if (sourcePath) {
    try {
      const file = await readRegisterImageFileFromPath(sourcePath);
      const url = URL.createObjectURL(file);
      options.objectUrls.push(url);
      return url;
    } catch {
      options.warnings.push(i18n.t('register:errors.restoreImageSourceMissing', { label: options.label, sourcePath }));
    }
  }
  return resolveSnapshotStaticUrl(snapshot, {
    baseUrl: options.baseUrl,
    fallbackUrl: options.fallbackUrl,
  });
}

export async function resolveDraftPreviewImages(
  record: RegisterDraftRecord,
  options: { baseUrl?: string; fallbackThumbnailUrl?: string } = {},
): Promise<DraftPreviewResolvedImages> {
  const objectUrls: string[] = [];
  const warnings: string[] = [];
  const images = record.form?.images || { thumbnail: null, info: [] };

  const thumbnailUrl = await resolveSingleImageSnapshot(images.thumbnail, {
    baseUrl: options.baseUrl,
    fallbackUrl: images.thumbnail ? options.fallbackThumbnailUrl : '',
    label: i18n.t('register:images.thumbnailTitle'),
    objectUrls,
    warnings,
  });

  const infoEntries = Array.isArray(images.info) ? images.info : [];
  const detailImageUrls: string[] = [];
  for (let i = 0; i < infoEntries.length; i += 1) {
    const resolved = await resolveSingleImageSnapshot(infoEntries[i], {
      baseUrl: options.baseUrl,
      label: i18n.t('register:errors.infoImageLabel', { index: i + 1 }),
      objectUrls,
      warnings,
    });
    if (resolved) {
      detailImageUrls.push(resolved);
    }
  }

  return {
    thumbnailUrl,
    detailImageUrls,
    objectUrls,
    warnings,
  };
}

function buildPreviewLicenses(licenses: RegisterLicense[] | undefined): CatalogLicense[] {
  const list = Array.isArray(licenses) ? licenses : [];
  const strict = buildSourceLicensesPayload(list);
  if (strict.length > 0) return strict;

  // 本文未入力のカスタムライセンスでも選択済みの種別名をプレビューに表示する
  const fallback: CatalogLicense[] = [];
  for (const license of list) {
    const rawType = String(license.type || '').trim();
    const licenseName = String(license.licenseName || '').trim();
    const licenseBody = String(license.licenseBody || '').trim();
    if (!rawType && !licenseName && !licenseBody) continue;
    const displayName = licenseName || (rawType && rawType !== 'custom' && rawType !== 'other' ? rawType : '');
    fallback.push({
      type: 'custom',
      ...(displayName ? { name: displayName } : {}),
      licenseBody,
    });
  }
  return fallback;
}

function buildPreviewRelations(form: RegisterDraftRecord['form']): CatalogInstallPackage['relations'] | null {
  const requires = commaListToArray(form.relationRequiresText || '');
  return requires.length > 0 ? { requires } : null;
}

function resolveUpdatedAtTimestamp(latestReleaseDate: string, savedAt: number): number | null {
  if (latestReleaseDate) {
    const parsed = new Date(latestReleaseDate).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return Number.isFinite(savedAt) && savedAt > 0 ? savedAt : null;
}

function needsCatalogBaseUrl(record: RegisterDraftRecord): boolean {
  const form = record.form;
  if (!form) return false;
  const images = form.images || { thumbnail: null, info: [] };
  const imageNeedsBase = (snap: RegisterDraftImageSnapshot | null | undefined) =>
    Boolean(
      snap &&
      !snap.sourcePath &&
      !isDirectDisplayUrl(snap.previewPath) &&
      snap.existingPath &&
      !isDirectDisplayUrl(snap.existingPath),
    );
  if (imageNeedsBase(images.thumbnail)) return true;
  if ((Array.isArray(images.info) ? images.info : []).some((entry) => imageNeedsBase(entry))) return true;
  if (
    form.descriptionMode !== 'external' &&
    !String(form.descriptionText || '').trim() &&
    String(form.descriptionPath || '').trim()
  ) {
    return true;
  }
  return false;
}

export function buildDraftPreviewModel(args: {
  record: RegisterDraftRecord;
  resolvedImages?: Pick<DraftPreviewResolvedImages, 'thumbnailUrl' | 'detailImageUrls'> | null;
  existingCatalogItem?: CatalogStorePackage | null;
  baseUrl?: string;
}): DraftPackagePreviewModel {
  const { record, resolvedImages, existingCatalogItem = null, baseUrl = '' } = args;
  const form = record.form;
  const packageId = String(form.id || record.packageId || '').trim();
  const hasPackageId = Boolean(packageId);
  const rawType = String(form.type || '').trim();
  const packageType = rawType ? normalizeSourcePackageType(rawType) : '';
  const typeLabel = rawType || undefined;
  const name = String(form.name || '').trim() || packageId || i18n.t('register:preview.fallbackName');
  const author = String(form.author || '').trim();
  const summary = String(form.summary || '').trim();
  const tags = record.tags.length > 0 ? normalizeArrayText(record.tags) : commaListToArray(form.tagsText || '');
  const versions = (Array.isArray(form.versions) ? form.versions : []).map((ver) => ({
    version: String(ver.version || '').trim(),
    releaseDate: String(ver.releaseDate || '').trim(),
    files: (Array.isArray(ver.files) ? ver.files : []).map((f) => ({
      path: String(f.path || '').trim(),
      xxh128: String(f.xxh128 || '')
        .trim()
        .toLowerCase(),
    })),
  }));
  const latestVersion = computeLatestVersion(form as unknown as RegisterPackageForm);
  const latestReleaseDate = versions.at(-1)?.releaseDate ?? '';
  const updatedAt = resolveUpdatedAtTimestamp(latestReleaseDate, record.savedAt);

  const staticThumbnail = resolveSnapshotStaticUrl(form.images?.thumbnail, {
    baseUrl,
    fallbackUrl: form.images?.thumbnail ? existingCatalogItem?.thumbnailUrl : '',
  });
  const staticDetailImages = (Array.isArray(form.images?.info) ? form.images.info : [])
    .map((entry) => resolveSnapshotStaticUrl(entry, { baseUrl }))
    .filter(Boolean);

  const detailImageUrls = resolvedImages ? resolvedImages.detailImageUrls : staticDetailImages;
  const thumbnailUrl = (resolvedImages ? resolvedImages.thumbnailUrl : staticThumbnail) || detailImageUrls[0] || '';
  const heroImage = detailImageUrls[0] || thumbnailUrl || '';

  const isExternalDescription = form.descriptionMode === 'external';
  const rawDescText = String(form.descriptionText || '');
  const rawDescUrl = String(form.descriptionUrl || '').trim();
  const rawDescPath = String(form.descriptionPath || '').trim();
  const descriptionSource = isExternalDescription
    ? rawDescUrl
    : rawDescText.trim()
      ? rawDescText
      : rawDescPath && (isUrlLike(rawDescPath) || baseUrl)
        ? rawDescPath
        : '';
  const descriptionForceInline = !isExternalDescription && Boolean(rawDescText.trim());
  const changelogSource = '';
  const changelogForceInline = false;
  const noticeSource = '';
  const noticeForceInline = false;

  const deprecation = form.deprecationEnabled ? { message: String(form.deprecationMessage || '').trim() } : undefined;
  const niconiCommonsId = String(form.niconiCommonsId || '').trim() || undefined;
  const originalAuthor = String(form.originalAuthor || '').trim() || undefined;
  const packagePageUrl = String(form.packagePageUrl || '').trim();
  const addedAt = String(form.addedAt || '').trim();
  const addedAtDate = new Date(addedAt).getTime();

  const item: CatalogStorePackage = {
    id: packageId,
    legacyId: String(form.legacyId || '').trim() || packageId,
    packageType,
    packageRole: form.packageRole || 'primaryPackage',
    addedAt,
    name,
    author,
    typeLabel,
    tags,
    summary,
    latestVersion,
    latestReleaseDate,
    versions,
    thumbnailUrl,
    changelog: changelogSource ? { markdownSource: changelogSource } : undefined,
    niconiCommonsId,
    popularity: existingCatalogItem?.popularity ?? 0,
    trend: existingCatalogItem?.trend ?? 0,
    deprecation,
    updatedAt,
    nameKey: normalize(name),
    authorKey: normalize(author),
    summaryKey: normalize(summary),
    idKey: normalize(packageId),
    tagKeys: tags.map((tag) => normalize(tag)),
    addedAtTimestamp: Number.isFinite(addedAtDate) ? addedAtDate : null,
    installed: false,
    installedVersion: undefined,
    isLatest: true,
    detectedResult: MISSING_DETECT_RESULT,
    catalogIndex: -1,
  };

  const detailPackage: CatalogDetailPackage = {
    packagePageUrl,
    ...(originalAuthor ? { originalAuthor } : {}),
    description: {
      markdownSource: descriptionSource,
    },
    ...(noticeSource ? { notice: { markdownSource: noticeSource } } : {}),
    licenses: buildPreviewLicenses(form.licenses),
    ...(detailImageUrls.length ? { images: { detailImages: detailImageUrls } } : {}),
  };

  return {
    draftId: record.draftId,
    packageId,
    hasPackageId,
    isExistingPackage: Boolean(existingCatalogItem),
    existingCatalogItem,
    savedAt: record.savedAt,
    item,
    detailPackage,
    relations: buildPreviewRelations(form),
    descriptionSource,
    descriptionForceInline,
    changelogSource,
    changelogForceInline,
    noticeSource,
    noticeForceInline,
    detailImageUrls,
    heroImage,
    baseUrl,
  };
}

async function resolveFallbackCatalogBaseUrl(requestedLocale?: string | null): Promise<string> {
  try {
    const source = await loadRegisterCatalogSource();
    if (source.kind === 'v1' && source.baseUrl) {
      return source.baseUrl;
    }
  } catch {}
  try {
    const detail = await loadDetailCatalog({ requestedLocale });
    return detail.baseUrls.detail || '';
  } catch {
    return '';
  }
}

export function usePendingDraftPreviews(catalogItems: readonly CatalogStorePackage[], enabled: boolean) {
  const revision = useSyncExternalStore(subscribeRegisterDrafts, getRegisterDraftRevision, getRegisterDraftRevision);
  const [resolvedMap, setResolvedMap] = useState<Record<string, DraftPreviewResolvedImages>>({});
  const [baseUrl, setBaseUrl] = useState('');
  const objectUrlsRef = useRef<string[]>([]);

  const pendingRecords = useMemo(() => {
    void revision;
    if (!enabled) return [];
    return listRegisterDraftRecords().filter(isRegisterDraftPending);
  }, [enabled, revision]);

  const catalogById = useMemo(() => new Map(catalogItems.map((item) => [item.id.toLowerCase(), item])), [catalogItems]);
  const requiresBaseUrl = useMemo(() => pendingRecords.some(needsCatalogBaseUrl), [pendingRecords]);

  useEffect(() => {
    if (!enabled || !requiresBaseUrl || baseUrl) return;
    let cancelled = false;
    void (async () => {
      const resolved = await resolveFallbackCatalogBaseUrl(i18n.resolvedLanguage || i18n.language);
      if (!cancelled && resolved) {
        setBaseUrl(resolved);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [baseUrl, enabled, requiresBaseUrl]);

  useEffect(() => {
    let cancelled = false;
    if (!enabled || pendingRecords.length === 0) {
      revokeDraftPreviewObjectUrls(objectUrlsRef.current);
      objectUrlsRef.current = [];
      setResolvedMap({});
      return;
    }

    void (async () => {
      const nextMap: Record<string, DraftPreviewResolvedImages> = {};
      const nextObjectUrls: string[] = [];
      for (const record of pendingRecords) {
        const existingItem = record.packageId ? catalogById.get(record.packageId.toLowerCase()) : undefined;
        const resolved = await resolveDraftPreviewImages(record, {
          baseUrl,
          fallbackThumbnailUrl: existingItem?.thumbnailUrl || '',
        });
        nextMap[record.draftId] = resolved;
        nextObjectUrls.push(...resolved.objectUrls);
      }
      if (cancelled) {
        revokeDraftPreviewObjectUrls(nextObjectUrls);
        return;
      }
      const prevUrls = objectUrlsRef.current;
      objectUrlsRef.current = nextObjectUrls;
      setResolvedMap(nextMap);
      revokeDraftPreviewObjectUrls(prevUrls);
    })();

    return () => {
      cancelled = true;
    };
  }, [baseUrl, catalogById, enabled, pendingRecords]);

  useEffect(() => {
    return () => {
      revokeDraftPreviewObjectUrls(objectUrlsRef.current);
      objectUrlsRef.current = [];
    };
  }, []);

  return useMemo<DraftPackagePreviewModel[]>(
    () =>
      pendingRecords.map((record) => {
        const existingCatalogItem = record.packageId ? catalogById.get(record.packageId.toLowerCase()) || null : null;
        return buildDraftPreviewModel({
          record,
          resolvedImages: resolvedMap[record.draftId] ?? null,
          existingCatalogItem,
          baseUrl,
        });
      }),
    [baseUrl, catalogById, pendingRecords, resolvedMap],
  );
}

export function useDraftPackagePreview(
  draftId: string | undefined,
  catalogItems: readonly CatalogStorePackage[],
  requestedLocale?: string | null,
) {
  const revision = useSyncExternalStore(subscribeRegisterDrafts, getRegisterDraftRevision, getRegisterDraftRevision);
  const [resolvedImages, setResolvedImages] = useState<DraftPreviewResolvedImages | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const objectUrlsRef = useRef<string[]>([]);

  const record = useMemo(() => {
    void revision;
    const normalizedId = String(draftId || '').trim();
    if (!normalizedId) return null;
    return getRegisterDraftById(normalizedId);
  }, [draftId, revision]);

  const existingCatalogItem = useMemo(() => {
    if (!record?.packageId) return null;
    return catalogItems.find((entry) => samePackageId(entry.id, record.packageId)) || null;
  }, [catalogItems, record?.packageId]);

  const recordNeedsBaseUrl = useMemo(() => (record ? needsCatalogBaseUrl(record) : false), [record]);

  useEffect(() => {
    if (!record || !recordNeedsBaseUrl) {
      setBaseUrl('');
      return;
    }
    let cancelled = false;
    void (async () => {
      const resolved = await resolveFallbackCatalogBaseUrl(requestedLocale);
      if (!cancelled) {
        setBaseUrl(resolved);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [record, recordNeedsBaseUrl, requestedLocale]);

  useEffect(() => {
    let cancelled = false;
    if (!record) {
      revokeDraftPreviewObjectUrls(objectUrlsRef.current);
      objectUrlsRef.current = [];
      setResolvedImages(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    void (async () => {
      const resolved = await resolveDraftPreviewImages(record, {
        baseUrl,
        fallbackThumbnailUrl: existingCatalogItem?.thumbnailUrl || '',
      });
      if (cancelled) {
        revokeDraftPreviewObjectUrls(resolved.objectUrls);
        return;
      }
      const prevUrls = objectUrlsRef.current;
      objectUrlsRef.current = resolved.objectUrls;
      setResolvedImages(resolved);
      setLoading(false);
      revokeDraftPreviewObjectUrls(prevUrls);
    })();

    return () => {
      cancelled = true;
    };
  }, [baseUrl, existingCatalogItem?.thumbnailUrl, record]);

  useEffect(() => {
    return () => {
      revokeDraftPreviewObjectUrls(objectUrlsRef.current);
      objectUrlsRef.current = [];
    };
  }, []);

  const model = useMemo(() => {
    if (!record) return null;
    return buildDraftPreviewModel({
      record,
      resolvedImages,
      existingCatalogItem,
      baseUrl,
    });
  }, [baseUrl, existingCatalogItem, record, resolvedImages]);

  return {
    found: Boolean(record),
    loading,
    model,
    warnings: resolvedImages?.warnings ?? [],
  };
}
