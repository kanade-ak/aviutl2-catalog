import * as z from 'zod';
import {
  getDetectedVersion,
  isDetectedResult,
  isUnknownDetectResult,
  normalizeDetectResultMap,
  type DetectResultMap,
} from './detectResult';
import { formatUnknownError } from './errors';
import { getConfiguredCatalogSource } from './catalogSource';
import { pruneInstalledProvenance, removeInstalledProvenance, setInstalledProvenance } from './installed-provenance';
import { ipc } from './invokeIpc';
import { logError } from './logging';
import { InstallerRunnableItem } from './installer/types';

const stringMapSchema = z.record(z.string(), z.unknown()).transform((value): Record<string, string> => {
  const normalized: Record<string, string> = {};
  Object.entries(value).forEach(([key, raw]) => {
    normalized[key] = typeof raw === 'string' ? raw : '';
  });
  return normalized;
});

export interface InstalledMapOptions {
  expectedProfileId?: string;
}

export interface DetectVersionsOptions {
  bypassCache?: boolean;
  expectedProfileId?: string;
}

export async function loadInstalledMap(options?: InstalledMapOptions): Promise<Record<string, string>> {
  try {
    const raw = options?.expectedProfileId
      ? await ipc.getInstalledMapCmd({ expectedProfileId: options.expectedProfileId })
      : await ipc.getInstalledMapCmd();
    const parsed = stringMapSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data;
    }
    const err = new Error('INSTALLED_MAP_INVALID_SHAPE: invalid response shape from get_installed_map_cmd');
    try {
      await logError(`[loadInstalledMap] ${err.message}`);
    } catch {}
    throw err;
  } catch (e: unknown) {
    try {
      await logError(`[loadInstalledMap] failed: ${formatUnknownError(e)}`);
    } catch {}
    throw e;
  }
}

async function writeInstalledMap(
  map: Record<string, string>,
  expectedProfileId?: string,
): Promise<Record<string, string>> {
  try {
    return await ipc.saveInstalledMapCmd(expectedProfileId ? { map, expectedProfileId } : { map });
  } catch (e: unknown) {
    try {
      await logError(`[writeInstalledMap] failed: ${formatUnknownError(e)}`);
    } catch {}
    throw e;
  }
}

export async function addInstalledId(
  id: string,
  version: string = '',
  expectedProfileId?: string,
): Promise<Record<string, string>> {
  try {
    let sourceId = 'unknown';
    try {
      sourceId = (await getConfiguredCatalogSource()).sourceId;
    } catch {}
    const raw = await ipc.addInstalledIdCmd({
      id,
      version: String(version || ''),
      sourceId,
      ...(expectedProfileId ? { expectedProfileId } : {}),
    });
    const parsed = stringMapSchema.safeParse(raw);
    if (parsed.success) {
      setInstalledProvenance(id, sourceId);
      return parsed.data;
    }
    return await loadInstalledMap(expectedProfileId ? { expectedProfileId } : undefined);
  } catch (e: unknown) {
    try {
      await logError(`[addInstalledId] invoke failed: ${formatUnknownError(e)}`);
    } catch {}
    throw e;
  }
}

export async function removeInstalledId(id: string, expectedProfileId?: string): Promise<Record<string, string>> {
  try {
    const raw = await ipc.removeInstalledIdCmd(expectedProfileId ? { id, expectedProfileId } : { id });
    const parsed = stringMapSchema.safeParse(raw);
    if (parsed.success) {
      removeInstalledProvenance(id);
      return parsed.data;
    }
    return await loadInstalledMap(expectedProfileId ? { expectedProfileId } : undefined);
  } catch (e: unknown) {
    try {
      await logError(`[removeInstalledId] invoke failed: ${formatUnknownError(e)}`);
    } catch {}
    throw e;
  }
}

export async function saveInstalledSnapshot(
  detectedMap: DetectResultMap,
  fallbackMap?: Record<string, string>,
  options?: InstalledMapOptions,
): Promise<Record<string, string>> {
  const previous = fallbackMap ?? (await loadInstalledMap(options));
  const previousLower = new Map<string, string>();
  for (const [key, value] of Object.entries(previous)) {
    const trimmed = String(value ?? '').trim();
    if (trimmed) previousLower.set(key.toLowerCase(), trimmed);
  }
  const snapshot: Record<string, string> = {};
  const detectedIds = new Set(Object.keys(detectedMap).map((id) => id.toLowerCase()));
  // 今回のカタログに存在しない ID は検出対象外なので実ファイルを確認せずに消さない。
  for (const [id, version] of Object.entries(previous)) {
    const trimmed = String(version ?? '').trim();
    if (!detectedIds.has(id.toLowerCase())) {
      snapshot[id] = trimmed;
    }
  }
  for (const [id, result] of Object.entries(detectedMap)) {
    if (isDetectedResult(result)) {
      snapshot[id] = getDetectedVersion(result);
      continue;
    }
    if (isUnknownDetectResult(result)) {
      // 不明バージョンでも既存の記録済みバージョンを消さない (旧小文字IDからの移行にも対応)
      snapshot[id] = String(previous[id] ?? previousLower.get(id.toLowerCase()) ?? '').trim();
    }
  }
  const written = await writeInstalledMap(snapshot, options?.expectedProfileId);
  pruneInstalledProvenance(written);
  return written;
}

export async function detectInstalledVersionsMap(
  items: InstallerRunnableItem[],
  options?: DetectVersionsOptions,
): Promise<DetectResultMap> {
  const list = Array.isArray(items) ? items : [];
  const res = await ipc.detectVersionsMap({
    items: list,
    ...(options?.bypassCache ? { bypassCache: true } : {}),
    ...(options?.expectedProfileId ? { expectedProfileId: options.expectedProfileId } : {}),
  });
  const parsed = normalizeDetectResultMap(res);
  if (Object.keys(parsed).length > 0 || (res && typeof res === 'object' && !Array.isArray(res))) return parsed;
  const err = new Error('DETECT_VERSIONS_INVALID_SHAPE: invalid response shape from detect_versions_map');
  try {
    await logError(`[detectInstalledVersionsMap] ${err.message}`);
  } catch {}
  throw err;
}
