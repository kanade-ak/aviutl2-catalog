import { ipc } from './invokeIpc';
import { compactNormalizedWithMap, normalize, normalizeSegmentWithMap, type NormalizedTextWithMap } from './text';

export interface JapaneseReadingSpan {
  /** 元文字列上の UTF-16 開始位置 */
  origStart: number;
  /** 元文字列上の UTF-16 排他終了位置 */
  origEnd: number;
  /** reading 上の UTF-16 開始位置 */
  readStart: number;
  /** reading 上の UTF-16 排他終了位置 */
  readEnd: number;
}

export interface JapaneseReadingEntry {
  reading: string;
  spans: JapaneseReadingSpan[];
}

export type JapaneseReadingMap = Readonly<Record<string, JapaneseReadingEntry>>;

export interface JapaneseReadingSearchData {
  /** NFKC/小文字/かな正規化済みの読みと元文字列位置マップ */
  mapped: NormalizedTextWithMap;
  /** 記号/空白除去のコンパクト読みと元文字列位置マップ */
  compactMapped: NormalizedTextWithMap;
}

const KANJI_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3005\u3006\u30F5\u30F6\u{20000}-\u{2FA1F}]/u;
const READING_IPC_CHUNK_SIZE = 1500;

export function containsKanji(text: string | null | undefined): boolean {
  if (!text) return false;
  return KANJI_CHAR_RE.test(text);
}

function trimNormalizedMap(mapped: NormalizedTextWithMap): NormalizedTextWithMap {
  const { normalizedText, indexMap, endIndexMap } = mapped;
  if (!normalizedText) return mapped;
  const start = normalizedText.length - normalizedText.trimStart().length;
  const end = normalizedText.trimEnd().length;
  if (start >= end) {
    return { normalizedText: '', indexMap: [], endIndexMap: [] };
  }
  if (start === 0 && end === normalizedText.length) {
    return mapped;
  }
  return {
    normalizedText: normalizedText.slice(start, end),
    indexMap: indexMap.slice(start, end),
    endIndexMap: endIndexMap.slice(start, end),
  };
}

/**
 * MS-IME (IFELanguage) の読みと WDD スパン配列を検索/ハイライト用の `NormalizedTextWithMap` へ変換する。
 * 漢字スパンは IME の読みを正規化し全文字を元テキストのスパン範囲へ対応付ける。
 * 非漢字スパンは元テキストを文字単位で正規化し記号化けや絵文字の誤読を防ぐ。
 */
export function buildReadingNormalizedWithMap(
  rawText: string,
  entry: JapaneseReadingEntry | null | undefined,
): NormalizedTextWithMap | null {
  if (!rawText || !entry || !entry.reading || !containsKanji(rawText)) {
    return null;
  }

  let normalizedText = '';
  const indexMap: number[] = [];
  const endIndexMap: number[] = [];

  const spans = Array.isArray(entry.spans) ? entry.spans : [];
  let cursorOrig = 0;

  if (spans.length > 0) {
    for (const span of spans) {
      const origStart = Math.max(cursorOrig, Math.min(span.origStart, rawText.length));
      const origEnd = Math.max(origStart, Math.min(span.origEnd, rawText.length));

      // スパン間に欠落がある場合は元テキストで補完する
      if (origStart > cursorOrig) {
        const gapMapped = normalizeSegmentWithMap(rawText.slice(cursorOrig, origStart), cursorOrig);
        if (gapMapped.normalizedText) {
          normalizedText += gapMapped.normalizedText;
          indexMap.push(...gapMapped.indexMap);
          endIndexMap.push(...gapMapped.endIndexMap);
        }
      }

      if (origEnd > origStart) {
        const origSlice = rawText.slice(origStart, origEnd);
        if (containsKanji(origSlice)) {
          const readStart = Math.max(0, Math.min(span.readStart, entry.reading.length));
          const readEnd = Math.max(readStart, Math.min(span.readEnd, entry.reading.length));
          const readSlice = entry.reading.slice(readStart, readEnd);
          const readNorm = normalizeSegmentWithMap(readSlice, 0).normalizedText;
          if (readNorm) {
            normalizedText += readNorm;
            for (let k = 0; k < readNorm.length; k += 1) {
              indexMap.push(origStart);
              endIndexMap.push(origEnd);
            }
          } else {
            const fallback = normalizeSegmentWithMap(origSlice, origStart);
            normalizedText += fallback.normalizedText;
            indexMap.push(...fallback.indexMap);
            endIndexMap.push(...fallback.endIndexMap);
          }
        } else {
          const origMapped = normalizeSegmentWithMap(origSlice, origStart);
          if (origMapped.normalizedText) {
            normalizedText += origMapped.normalizedText;
            indexMap.push(...origMapped.indexMap);
            endIndexMap.push(...origMapped.endIndexMap);
          }
        }
      }

      cursorOrig = origEnd;
    }

    if (cursorOrig < rawText.length) {
      const tailMapped = normalizeSegmentWithMap(rawText.slice(cursorOrig), cursorOrig);
      if (tailMapped.normalizedText) {
        normalizedText += tailMapped.normalizedText;
        indexMap.push(...tailMapped.indexMap);
        endIndexMap.push(...tailMapped.endIndexMap);
      }
    }
  } else {
    const readNorm = normalizeSegmentWithMap(entry.reading, 0).normalizedText;
    if (!readNorm) return null;
    normalizedText = readNorm;
    for (let k = 0; k < readNorm.length; k += 1) {
      indexMap.push(0);
      endIndexMap.push(rawText.length);
    }
  }

  const trimmed = trimNormalizedMap({ normalizedText, indexMap, endIndexMap });
  if (!trimmed.normalizedText) return null;

  // 漢字がまったく読み変換されず通常正規化テキストと同一なら不要
  if (trimmed.normalizedText === normalize(rawText)) {
    return null;
  }

  return trimmed;
}

export function buildReadingSearchData(
  rawText: string,
  entry: JapaneseReadingEntry | null | undefined,
): JapaneseReadingSearchData | null {
  const mapped = buildReadingNormalizedWithMap(rawText, entry);
  if (!mapped) return null;
  const compactMapped = compactNormalizedWithMap(mapped);
  return { mapped, compactMapped };
}

function isTauriIpcAvailable(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// セッション内メモリキャッシュ (カタログ再読み込み/更新時の再 IPC を防ぐ)
const sessionReadingCache = new Map<string, JapaneseReadingEntry>();

export function getCachedJapaneseReadings(): JapaneseReadingMap {
  if (sessionReadingCache.size === 0) return {};
  return Object.fromEntries(sessionReadingCache.entries());
}

export function clearSessionJapaneseReadingCache(): void {
  sessionReadingCache.clear();
}

export async function resolveJapaneseReadingsViaIpc(texts: readonly string[]): Promise<JapaneseReadingMap> {
  if (!isTauriIpcAvailable() || texts.length === 0) {
    return {};
  }

  const resolved: Record<string, JapaneseReadingEntry> = {};
  const missing: string[] = [];
  const seen = new Set<string>();

  for (const raw of texts) {
    if (!raw || !containsKanji(raw) || seen.has(raw)) continue;
    seen.add(raw);
    const cached = sessionReadingCache.get(raw);
    if (cached) {
      resolved[raw] = cached;
    } else {
      missing.push(raw);
    }
  }

  if (missing.length > 0) {
    try {
      for (let offset = 0; offset < missing.length; offset += READING_IPC_CHUNK_SIZE) {
        const chunk = missing.slice(offset, offset + READING_IPC_CHUNK_SIZE);
        const fetched = await ipc.resolveJapaneseReadings({ texts: chunk });
        if (fetched && typeof fetched === 'object') {
          for (const [key, entry] of Object.entries(fetched)) {
            if (entry && typeof entry.reading === 'string' && Array.isArray(entry.spans)) {
              sessionReadingCache.set(key, entry);
              resolved[key] = entry;
            }
          }
        }
      }
    } catch {
      // 非 Windows 環境や IME 利用不可時は通常検索へ安全にフォールバックする
    }
  }

  return resolved;
}

export function collectKanjiTextsForReadingBatches(
  items: ReadonlyArray<{
    name?: string;
    author?: string;
    originalAuthor?: string;
    tags?: readonly string[];
    summary?: string;
  }>,
): { priorityTexts: string[]; summaryTexts: string[] } {
  const prioritySet = new Set<string>();
  const summarySet = new Set<string>();

  for (const item of items) {
    if (item.name && containsKanji(item.name)) prioritySet.add(item.name);
    if (item.author && containsKanji(item.author)) prioritySet.add(item.author);
    if (item.originalAuthor && containsKanji(item.originalAuthor)) prioritySet.add(item.originalAuthor);
    for (const tag of item.tags ?? []) {
      if (tag && containsKanji(tag)) prioritySet.add(tag);
    }
  }

  for (const item of items) {
    if (item.summary && containsKanji(item.summary) && !prioritySet.has(item.summary)) {
      summarySet.add(item.summary);
    }
  }

  return {
    priorityTexts: Array.from(prioritySet),
    summaryTexts: Array.from(summarySet),
  };
}
