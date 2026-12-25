/** ZIP / .au2pkg.zip / 単体ファイル (.aui2 / .auf2 / .dll / .anm2 等) から手順/バージョンファイル/xxh128 を一括生成するモジュール */
import type { ZipPackageEntryInfo } from '@/utils/invokeIpc';
import { AU2PKG_ALLOWED_ROOTS, isAu2pkgFileName, type Au2pkgRoot } from './au2pkg';
import type { RegisterInstallStep, RegisterUninstallStep, RegisterVersionFile } from './types';

export const ZIP_TARGET_BASE_OPTIONS = [
  '{pluginsDir}',
  '{scriptsDir}',
  '{dataDir}/Language',
  '{dataDir}/Alias',
  '{dataDir}/Figure',
  '{dataDir}/Transition',
  '{dataDir}/Preset',
  '{dataDir}/Default',
  '{appDir}',
  '{dataDir}',
] as const;

export type ZipImportTargetBase = (typeof ZIP_TARGET_BASE_OPTIONS)[number];

export type ZipEntryCategory = 'plugin' | 'script' | 'language' | 'data' | 'asset' | 'doc' | 'installer' | 'other';

export interface AnalyzedZipFileItem {
  key: string;
  archivePath: string;
  size: number;
  xxh128: string;
  category: ZipEntryCategory;
  targetBase: ZipImportTargetBase;
  relativeInstallPath: string;
  selected: boolean;
  includeInVersion: boolean;
}

export interface AnalyzedZipPackage {
  fileName: string;
  isArchive: boolean;
  isAu2pkg: boolean;
  strippedWrapperDir: string;
  suggestedVersion: string;
  suggestedReleaseDate: string;
  detectedAuoSetupPath: string;
  detectedSingleExecutable: boolean;
  sourceLabel: string;
  items: AnalyzedZipFileItem[];
}

export interface AnalyzePackageEntriesOptions {
  isArchive?: boolean;
  sourceUrl?: string;
  versionHint?: string;
  releaseDateHint?: string;
  sourceLabel?: string;
}

const IGNORED_PATH_RE = /(?:^|\/)(?:__MACOSX|\.git|\.svn|Thumbs\.db|desktop\.ini|\.DS_Store)(?:\/|$)/i;
const DOC_FILE_RE =
  /(?:^|\/)(?:readme|license|licence|copying|changelog|changes|history|notice|authors|install|manual)(?:[._-].*)?$/i;
const DOC_EXT_SET = new Set(['txt', 'md', 'markdown', 'html', 'htm', 'pdf', 'rtf', 'url', 'lnk']);
const PLUGIN_EXT_SET = new Set(['auf2', 'aui2', 'auo2', 'aux2', 'mod2', 'auc2', 'auf', 'aui', 'auo', 'auc']);
const SCRIPT_EXT_SET = new Set(['anm2', 'obj2', 'cam2', 'scn2', 'tra2', 'anm', 'obj', 'cam', 'scn', 'tra', 'lua']);
const LANGUAGE_EXT_SET = new Set(['aul2', 'aul']);
const ALIAS_EXT_SET = new Set(['object', 'effect', 'alias']);
const DEFAULT_DATA_EXT_SET = new Set(['palette']);
const PRIMARY_VERSION_EXT_SET = new Set([
  ...PLUGIN_EXT_SET,
  ...SCRIPT_EXT_SET,
  ...LANGUAGE_EXT_SET,
  ...ALIAS_EXT_SET,
  ...DEFAULT_DATA_EXT_SET,
]);

function normalizePath(path: string): string {
  const raw = String(path || '').trim();
  if (!raw || raw.includes('\0')) return '';
  const unified = raw.replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) return '';
  const safeSegments: string[] = [];
  for (const segment of unified.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..' || segment.includes(':')) return '';
    safeSegments.push(segment);
  }
  return safeSegments.join('/');
}

function getExtension(path: string): string {
  const fileName = path.split('/').pop() || '';
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return '';
  return fileName.slice(dot + 1).toLowerCase();
}

function resolveStandardRoot(segment: string): Au2pkgRoot | null {
  const lower = segment.toLowerCase();
  return AU2PKG_ALLOWED_ROOTS.find((root) => root.toLowerCase() === lower) ?? null;
}

function targetBaseFromStandardRoot(root: Au2pkgRoot): ZipImportTargetBase {
  if (root === 'Plugin') return '{pluginsDir}';
  if (root === 'Script') return '{scriptsDir}';
  return `{dataDir}/${root}` as ZipImportTargetBase;
}

function categoryFromStandardRoot(root: Au2pkgRoot): ZipEntryCategory {
  if (root === 'Plugin') return 'plugin';
  if (root === 'Script') return 'script';
  if (root === 'Language') return 'language';
  return 'data';
}

function isDocFile(normalizedPath: string): boolean {
  const fileName = normalizedPath.split('/').pop() || '';
  const ext = getExtension(fileName);
  return DOC_EXT_SET.has(ext) || DOC_FILE_RE.test(normalizedPath);
}

function detectCommonWrapperDir(paths: string[]): string {
  if (paths.length === 0) return '';
  const firstSegments = paths.map((p) => p.split('/'));
  if (!firstSegments.every((segs) => segs.length >= 2)) return '';
  const candidate = firstSegments[0][0];
  if (!candidate || resolveStandardRoot(candidate)) return '';
  if (firstSegments.every((segs) => segs[0] === candidate)) {
    return candidate;
  }
  return '';
}

function stripKnownFileExtension(fileName: string): string {
  const trimmed = String(fileName || '').trim();
  const compoundMatch = trimmed.match(/^(.+?)(?:\.au2pkg\.zip|\.tar\.gz|\.tar\.xz|\.tar\.bz2|\.tar\.zst)$/i);
  if (compoundMatch?.[1]) return compoundMatch[1].trim();
  const dot = trimmed.lastIndexOf('.');
  if (dot > 0 && dot < trimmed.length - 1) {
    return trimmed.slice(0, dot).trim();
  }
  return trimmed;
}

export function inferVersionFromZipName(fileName: string): string {
  const base = stripKnownFileExtension(fileName);
  if (!base) return '';

  const patterns = [
    /(?:^|[_\-\s])(v\d+(?:\.\d+)*(?:[a-z0-9._-]*)?)$/i,
    /(?:^|[_\-\s])(v\d+(?:\.\d+)+)/i,
    /(?:^|[_\-\s])(r\d+(?:[a-z0-9._-]*)?)(?:$|[_\-\s])/i,
    /(?:^|[_\-\s])(beta\d+[a-z0-9._-]*)/i,
    /(?:^|[_\-\s])(\d+\.\d+(?:\.\d+)*(?:[a-z0-9._-]*)?)(?:$|[_\-\s])/i,
  ];
  for (const re of patterns) {
    const match = base.match(re);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return '';
}

export function inferVersionFromUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  const segments = parsed.pathname
    .split('/')
    .map((seg) => {
      try {
        return decodeURIComponent(seg).trim();
      } catch {
        return seg.trim();
      }
    })
    .filter(Boolean);

  if (
    (parsed.hostname.toLowerCase() === 'github.com' || parsed.hostname.toLowerCase() === 'www.github.com') &&
    segments.length >= 6 &&
    segments[2] === 'releases' &&
    segments[3] === 'download' &&
    segments[4]
  ) {
    return segments[4];
  }

  // その他の URL は親セグメントからバージョンらしい文字列を拾う
  const parentSegments = segments.slice(0, -1).toReversed();
  for (const seg of parentSegments) {
    if (
      /^(?:v\d+(?:\.\d+)*(?:[-.][0-9A-Za-z.]+)?|r\d+|beta\d+[0-9A-Za-z._-]*|\d+\.\d+(?:\.\d+)*(?:[-.][0-9A-Za-z.]+)?)$/i.test(
        seg,
      )
    ) {
      return seg;
    }
  }
  return '';
}

export function formatIsoDateFromTimestamp(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'Asia/Tokyo',
    }).formatToParts(new Date(ts));
    let year = '';
    let month = '';
    let day = '';
    for (const part of parts) {
      if (part.type === 'year') year = part.value;
      if (part.type === 'month') month = part.value;
      if (part.type === 'day') day = part.value;
    }
    return year && month && day ? `${year}-${month}-${day}` : '';
  } catch {
    return '';
  }
}

export function getArchiveFileName(archivePath: string): string {
  const normalized = normalizePath(archivePath);
  return normalized.split('/').pop() || '';
}

export function getRelativeInstallSubdir(relativeInstallPath: string): string {
  const unified = String(relativeInstallPath || '').replace(/\\/g, '/');
  const lastSlash = unified.lastIndexOf('/');
  return lastSlash >= 0 ? unified.slice(0, lastSlash) : '';
}

export function composeRelativeInstallPath(subdir: string, fileName: string): string {
  const cleanedSubdir = String(subdir || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!cleanedSubdir) return fileName;
  return `${cleanedSubdir}/${fileName}`;
}

export function buildInstallDestination(
  targetBase: ZipImportTargetBase,
  relativeInstallPath: string,
): { installToDir: string; fullInstalledPath: string } {
  const trimmedRaw = String(relativeInstallPath || '').trim();
  const rel = normalizePath(trimmedRaw);
  if (trimmedRaw && !rel) {
    return { installToDir: targetBase, fullInstalledPath: '' };
  }
  const parts = rel.split('/').filter(Boolean);
  const fileName = parts[parts.length - 1] || '';
  const parentDir = parts.slice(0, -1).join('/');
  const installToDir = parentDir ? `${targetBase}/${parentDir}` : targetBase;
  const fullInstalledPath = fileName ? `${installToDir}/${fileName}` : installToDir;
  return { installToDir, fullInstalledPath };
}

export function resolveZipItemDestination(
  item: Pick<AnalyzedZipFileItem, 'archivePath' | 'targetBase' | 'relativeInstallPath'>,
): { installToDir: string; fullInstalledPath: string } {
  const sourceFileName = getArchiveFileName(item.archivePath);
  if (!sourceFileName) {
    return { installToDir: item.targetBase, fullInstalledPath: '' };
  }
  const rawSubdir = getRelativeInstallSubdir(item.relativeInstallPath).trim();
  if (!rawSubdir) {
    return { installToDir: item.targetBase, fullInstalledPath: `${item.targetBase}/${sourceFileName}` };
  }
  const normalizedSubdir = normalizePath(rawSubdir);
  if (!normalizedSubdir) {
    return { installToDir: item.targetBase, fullInstalledPath: '' };
  }
  const installToDir = `${item.targetBase}/${normalizedSubdir}`;
  return { installToDir, fullInstalledPath: `${installToDir}/${sourceFileName}` };
}

function getZipEntryCategoryPriority(cat: ZipEntryCategory): number {
  switch (cat) {
    case 'plugin':
      return 0;
    case 'script':
      return 1;
    case 'language':
      return 2;
    case 'data':
      return 3;
    case 'asset':
      return 4;
    case 'installer':
      return 5;
    case 'other':
      return 6;
    case 'doc':
      return 7;
  }
}

export function analyzeZipPackageEntries(
  entries: ZipPackageEntryInfo[],
  fileName: string,
  options: AnalyzePackageEntriesOptions = {},
): AnalyzedZipPackage {
  const isArchive = options.isArchive !== false;
  const normalizedEntries = entries
    .map((entry) => ({
      path: normalizePath(entry.path),
      size: entry.size,
      xxh128: String(entry.xxh128 || '')
        .trim()
        .toLowerCase(),
    }))
    .filter((entry) => entry.path && (!isArchive || !IGNORED_PATH_RE.test(entry.path)));

  const wrapperDir = isArchive ? detectCommonWrapperDir(normalizedEntries.map((entry) => entry.path)) : '';
  const stripWrapper = (archivePath: string): string =>
    wrapperDir && archivePath.startsWith(`${wrapperDir}/`) ? archivePath.slice(wrapperDir.length + 1) : archivePath;

  // プラグイン中心かスクリプト中心かを判定し付随アセット (.dll/.json 等) の既定コピー先に使う
  let pluginPrimaryCount = 0;
  let scriptPrimaryCount = 0;
  let detectedAuoSetupPath = '';
  for (const entry of normalizedEntries) {
    const rel = stripWrapper(entry.path);
    const ext = getExtension(rel);
    const leaf = (rel.split('/').pop() || '').toLowerCase();
    if (!detectedAuoSetupPath && /^auo_setup.*\.exe$/i.test(leaf)) {
      detectedAuoSetupPath = `{tmp}/${entry.path}`;
    }
    if (PLUGIN_EXT_SET.has(ext)) pluginPrimaryCount += 1;
    if (SCRIPT_EXT_SET.has(ext)) scriptPrimaryCount += 1;
  }
  const fallbackAssetTarget: ZipImportTargetBase =
    scriptPrimaryCount > 0 && pluginPrimaryCount === 0 ? '{scriptsDir}' : '{pluginsDir}';

  let detectedSingleExecutable = false;
  const items: AnalyzedZipFileItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < normalizedEntries.length; i += 1) {
    const entry = normalizedEntries[i];
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);

    const rel = stripWrapper(entry.path);
    const segments = rel.split('/');
    const leaf = segments[segments.length - 1] || rel;
    const ext = getExtension(leaf);
    const standardRoot = isArchive && segments.length >= 2 ? resolveStandardRoot(segments[0]) : null;
    const doc = isArchive && isDocFile(rel);

    if (standardRoot) {
      const underRootPath = segments.slice(1).join('/');
      const targetBase = targetBaseFromStandardRoot(standardRoot);
      const category = doc ? 'doc' : categoryFromStandardRoot(standardRoot);
      const isPrimary = PRIMARY_VERSION_EXT_SET.has(ext);
      items.push({
        key: `zip-${i}-${entry.path}`,
        archivePath: entry.path,
        size: entry.size,
        xxh128: entry.xxh128,
        category,
        targetBase,
        relativeInstallPath: underRootPath,
        selected: !doc,
        includeInVersion: !doc && isPrimary,
      });
      continue;
    }

    if (ext === 'exe') {
      if (!isArchive) {
        detectedSingleExecutable = true;
      }
      items.push({
        key: `zip-${i}-${entry.path}`,
        archivePath: entry.path,
        size: entry.size,
        xxh128: entry.xxh128,
        category: 'installer',
        targetBase: '{appDir}',
        relativeInstallPath: rel,
        selected: false,
        includeInVersion: false,
      });
      continue;
    }

    if (doc) {
      items.push({
        key: `zip-${i}-${entry.path}`,
        archivePath: entry.path,
        size: entry.size,
        xxh128: entry.xxh128,
        category: 'doc',
        targetBase: fallbackAssetTarget,
        relativeInstallPath: rel,
        selected: false,
        includeInVersion: false,
      });
      continue;
    }

    if (PLUGIN_EXT_SET.has(ext)) {
      items.push({
        key: `zip-${i}-${entry.path}`,
        archivePath: entry.path,
        size: entry.size,
        xxh128: entry.xxh128,
        category: 'plugin',
        targetBase: '{pluginsDir}',
        relativeInstallPath: rel,
        selected: true,
        includeInVersion: true,
      });
      continue;
    }

    if (SCRIPT_EXT_SET.has(ext)) {
      items.push({
        key: `zip-${i}-${entry.path}`,
        archivePath: entry.path,
        size: entry.size,
        xxh128: entry.xxh128,
        category: 'script',
        targetBase: '{scriptsDir}',
        relativeInstallPath: rel,
        selected: true,
        includeInVersion: true,
      });
      continue;
    }

    if (LANGUAGE_EXT_SET.has(ext)) {
      items.push({
        key: `zip-${i}-${entry.path}`,
        archivePath: entry.path,
        size: entry.size,
        xxh128: entry.xxh128,
        category: 'language',
        targetBase: '{dataDir}/Language',
        relativeInstallPath: leaf,
        selected: true,
        includeInVersion: true,
      });
      continue;
    }

    if (ALIAS_EXT_SET.has(ext)) {
      items.push({
        key: `zip-${i}-${entry.path}`,
        archivePath: entry.path,
        size: entry.size,
        xxh128: entry.xxh128,
        category: 'data',
        targetBase: '{dataDir}/Alias',
        relativeInstallPath: rel,
        selected: true,
        includeInVersion: true,
      });
      continue;
    }

    if (DEFAULT_DATA_EXT_SET.has(ext)) {
      items.push({
        key: `zip-${i}-${entry.path}`,
        archivePath: entry.path,
        size: entry.size,
        xxh128: entry.xxh128,
        category: 'data',
        targetBase: '{dataDir}/Default',
        relativeInstallPath: leaf,
        selected: true,
        includeInVersion: true,
      });
      continue;
    }

    items.push({
      key: `zip-${i}-${entry.path}`,
      archivePath: entry.path,
      size: entry.size,
      xxh128: entry.xxh128,
      category: 'asset',
      targetBase: fallbackAssetTarget,
      relativeInstallPath: rel,
      selected: true,
      includeInVersion: !isArchive,
    });
  }

  // バージョン検出対象が 0 件なら選択済みファイルの先頭 (最大 5 件) を自動チェックして空を防ぐ
  const selectedItems = items.filter((item) => item.selected);
  if (selectedItems.length > 0 && !selectedItems.some((item) => item.includeInVersion)) {
    selectedItems.slice(0, 5).forEach((item) => {
      item.includeInVersion = true;
    });
  }

  items.sort(
    (a, b) =>
      getZipEntryCategoryPriority(a.category) - getZipEntryCategoryPriority(b.category) ||
      a.archivePath.localeCompare(b.archivePath),
  );

  const suggestedVersion =
    String(options.versionHint || '').trim() ||
    inferVersionFromZipName(fileName) ||
    (options.sourceUrl ? inferVersionFromUrl(options.sourceUrl) : '');

  return {
    fileName,
    isArchive,
    isAu2pkg: isArchive && isAu2pkgFileName(fileName),
    strippedWrapperDir: wrapperDir,
    suggestedVersion,
    suggestedReleaseDate: formatIsoDateFromTimestamp(options.releaseDateHint),
    detectedAuoSetupPath,
    detectedSingleExecutable,
    sourceLabel: String(options.sourceLabel || '').trim(),
    items,
  };
}

export function buildInstallStepsFromZipItems(
  allItems: AnalyzedZipFileItem[],
  options: { groupByFolder?: boolean; isArchive?: boolean } = {},
): Array<Omit<RegisterInstallStep, 'key'>> {
  const isArchive = options.isArchive !== false;
  const selected = allItems.filter((item) => item.selected);
  const steps: Array<Omit<RegisterInstallStep, 'key'>> = [
    { action: 'download', path: '', argsText: '', from: '', to: '', elevate: false },
  ];
  if (isArchive) {
    steps.push({ action: 'extract', path: '', argsText: '', from: '', to: '', elevate: false });
  }

  if (!isArchive || !options.groupByFolder) {
    for (const item of selected) {
      const { installToDir } = resolveZipItemDestination(item);
      steps.push({
        action: 'copy',
        path: '',
        argsText: '',
        from: isArchive ? `{tmp}/${item.archivePath}` : '{download}',
        to: installToDir,
        elevate: false,
      });
    }
    return steps;
  }

  // 同一親フォルダの全ファイルが選択済みで同一 targetBase ならディレクトリ単位コピーにまとめる
  const byArchiveFolder = new Map<string, AnalyzedZipFileItem[]>();
  for (const item of allItems) {
    const parts = item.archivePath.split('/');
    const parent = parts.slice(0, -1).join('/');
    const list = byArchiveFolder.get(parent) ?? [];
    list.push(item);
    byArchiveFolder.set(parent, list);
  }

  const handledKeys = new Set<string>();
  for (const [folder, folderItems] of byArchiveFolder.entries()) {
    if (!folder || folderItems.length < 2) continue;
    if (!folderItems.every((item) => item.selected)) continue;
    const destinations = new Set(folderItems.map((item) => resolveZipItemDestination(item).installToDir));
    if (destinations.size !== 1) continue;
    // 子フォルダを含む場合は個別コピーにフォールバック
    const prefix = `${folder}/`;
    const hasSubdirs = allItems.some(
      (item) => item.archivePath.startsWith(prefix) && item.archivePath.slice(prefix.length).includes('/'),
    );
    if (hasSubdirs) continue;
    const [destDir] = Array.from(destinations);
    steps.push({
      action: 'copy',
      path: '',
      argsText: '',
      from: `{tmp}/${folder}`,
      to: destDir,
      elevate: false,
    });
    folderItems.forEach((item) => handledKeys.add(item.key));
  }

  for (const item of selected) {
    if (handledKeys.has(item.key)) continue;
    const { installToDir } = resolveZipItemDestination(item);
    steps.push({
      action: 'copy',
      path: '',
      argsText: '',
      from: `{tmp}/${item.archivePath}`,
      to: installToDir,
      elevate: false,
    });
  }

  return steps;
}

export function buildUninstallStepsFromZipItems(
  allItems: AnalyzedZipFileItem[],
): Array<Omit<RegisterUninstallStep, 'key'>> {
  const seen = new Set<string>();
  const steps: Array<Omit<RegisterUninstallStep, 'key'>> = [];
  for (const item of allItems) {
    if (!item.selected) continue;
    const { fullInstalledPath } = resolveZipItemDestination(item);
    if (!fullInstalledPath || seen.has(fullInstalledPath)) continue;
    seen.add(fullInstalledPath);
    steps.push({
      action: 'delete',
      path: fullInstalledPath,
      argsText: '',
      elevate: false,
    });
  }
  return steps;
}

export function buildVersionFilesFromZipItems(
  allItems: AnalyzedZipFileItem[],
): Array<Omit<RegisterVersionFile, 'key'>> {
  const seen = new Set<string>();
  const files: Array<Omit<RegisterVersionFile, 'key'>> = [];
  for (const item of allItems) {
    if (!item.selected || !item.includeInVersion) continue;
    const { fullInstalledPath } = resolveZipItemDestination(item);
    if (!fullInstalledPath || seen.has(fullInstalledPath)) continue;
    seen.add(fullInstalledPath);
    files.push({
      path: fullInstalledPath,
      xxh128: item.xxh128.toLowerCase(),
      fileName: getArchiveFileName(item.archivePath) || item.archivePath,
    });
  }
  return files;
}
