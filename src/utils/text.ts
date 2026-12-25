const pad2 = (n: number | string): string => String(n).padStart(2, '0');

export interface NormalizedTextWithMap {
  normalizedText: string;
  /** normalizedText[i] が元文字列のどの UTF-16 開始位置に対応するか */
  indexMap: number[];
  /** normalizedText[i] が元文字列のどの UTF-16 排他終了位置に対応するか */
  endIndexMap: number[];
}

const COMBINING_MARK_RE = /\p{M}/u;
const COMPACT_STRIP_RE = /[\s\p{P}\p{S}]/u;

function isHalfwidthVoiceMark(codeUnit: number): boolean {
  return codeUnit === 0xff9e || codeUnit === 0xff9f;
}

function isHalfwidthKatakanaBase(codeUnit: number): boolean {
  return codeUnit >= 0xff66 && codeUnit <= 0xff9d;
}

function normalizeClusterText(cluster: string): string {
  // NFKC (全角英数/記号->半角, 半角カナ+濁点->全角カナ, 合字展開) -> 小文字化 -> カタカナ->ひらがな
  return cluster
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c: string): string => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** 前後の空白をトリムせず NFKC/小文字化/カタカナ->ひらがな変換し baseOrigOffset 起点で indexMap/endIndexMap を構築する */
export function normalizeSegmentWithMap(raw: string, baseOrigOffset = 0): NormalizedTextWithMap {
  if (!raw) {
    return { normalizedText: '', indexMap: [], endIndexMap: [] };
  }

  let normalizedText = '';
  const indexMap: number[] = [];
  const endIndexMap: number[] = [];
  const len = raw.length;

  let i = 0;
  while (i < len) {
    const origStart = i;
    const baseCp = raw.codePointAt(i);
    let origEnd = Math.min(i + (baseCp !== undefined && baseCp > 0xffff ? 2 : 1), len);

    // 結合文字 (NFD 濁点等) と半角カナ直後の半角濁点/半濁点 (ﾞ/ﾟ) を同一クラスタに束ねてから NFKC を掛ける
    while (origEnd < len) {
      const nextCodeUnit = raw.charCodeAt(origEnd);
      if (
        isHalfwidthVoiceMark(nextCodeUnit) &&
        origEnd === origStart + 1 &&
        isHalfwidthKatakanaBase(raw.charCodeAt(origStart))
      ) {
        origEnd += 1;
        continue;
      }
      const nextCp = raw.codePointAt(origEnd);
      const nextStep = nextCp !== undefined && nextCp > 0xffff ? 2 : 1;
      const nextChar = raw.slice(origEnd, Math.min(origEnd + nextStep, len));
      if (COMBINING_MARK_RE.test(nextChar)) {
        origEnd = Math.min(origEnd + nextStep, len);
        continue;
      }
      break;
    }

    const cluster = raw.slice(origStart, origEnd);
    const transformed = normalizeClusterText(cluster);

    if (transformed.length > 0) {
      normalizedText += transformed;
      for (let k = 0; k < transformed.length; k += 1) {
        indexMap.push(baseOrigOffset + origStart);
        endIndexMap.push(baseOrigOffset + origEnd);
      }
    }

    i = origEnd;
  }

  return { normalizedText, indexMap, endIndexMap };
}

/**
 * NFKC/小文字化/カタカナ->ひらがな変換を行い
 * 正規化後の各 UTF-16 文字位置から元文字列上の位置へ逆引きできる indexMap/endIndexMap を構築する。
 * 半角カナ濁点結合 (例: `ｶﾞ` -> `が`)/NFD/合字展開/サロゲートペアを含めて正確な `<mark>` 範囲を算出できる。
 */
export function normalizeWithMap(input: unknown): NormalizedTextWithMap {
  if (!input) {
    return { normalizedText: '', indexMap: [], endIndexMap: [] };
  }
  const raw = String(input);
  const trimmedStart = raw.length - raw.trimStart().length;
  const trimmedEnd = raw.trimEnd().length;
  if (trimmedStart >= trimmedEnd) {
    return { normalizedText: '', indexMap: [], endIndexMap: [] };
  }

  return normalizeSegmentWithMap(raw.slice(trimmedStart, trimmedEnd), trimmedStart);
}

/** NormalizedTextWithMap から空白/記号/区切り文字を除去し元文字列への indexMap/endIndexMap を維持したコンパクト版を生成する */
export function compactNormalizedWithMap(base: NormalizedTextWithMap): NormalizedTextWithMap {
  if (!base.normalizedText) return base;

  let compactText = '';
  const indexMap: number[] = [];
  const endIndexMap: number[] = [];

  let i = 0;
  while (i < base.normalizedText.length) {
    const cp = base.normalizedText.codePointAt(i);
    const step = cp !== undefined && cp > 0xffff ? 2 : 1;
    const ch = base.normalizedText.slice(i, i + step);
    if (!COMPACT_STRIP_RE.test(ch)) {
      compactText += ch;
      for (let k = 0; k < step; k += 1) {
        indexMap.push(base.indexMap[i + k]);
        endIndexMap.push(base.endIndexMap[i + k]);
      }
    }
    i += step;
  }

  return { normalizedText: compactText, indexMap, endIndexMap };
}

/**
 * normalizeWithMap の結果から空白/記号/区切り文字 (`-`, `_`, `.`, `/` 等) を除去したコンパクト正規化キーと
 * 元文字列への indexMap/endIndexMap を構築する。例: `L-SMASH Works` -> `lsmashworks`
 * 長音符 `ー` (\u30FC, Unicode カテゴリ Lm) は日本語語彙の弁別のため保持する。
 */
export function normalizeCompactWithMap(input: unknown): NormalizedTextWithMap {
  return compactNormalizedWithMap(normalizeWithMap(input));
}

/** normalizedText 上の半開区間 [normStart, normEnd) を元文字列上の [origStart, origEnd) へ変換する */
export function mapNormalizedRangeToOriginal(
  mapped: NormalizedTextWithMap,
  normStart: number,
  normEnd: number,
): [number, number] | null {
  const len = mapped.normalizedText.length;
  if (len === 0) return null;
  const clampedStart = Math.max(0, Math.min(normStart, len));
  const clampedEnd = Math.max(clampedStart, Math.min(normEnd, len));
  if (clampedStart >= clampedEnd) return null;

  const origStart = mapped.indexMap[clampedStart];
  const origEnd = mapped.endIndexMap[clampedEnd - 1];
  if (origStart === undefined || origEnd === undefined || origStart >= origEnd) return null;
  return [origStart, origEnd];
}

export function normalize(input: unknown): string {
  return normalizeWithMap(input).normalizedText;
}

export function normalizeCompact(input: unknown): string {
  return normalizeCompactWithMap(input).normalizedText;
}

export function formatDate(ts: unknown): string {
  if (ts == null) return '';
  const dateInput = ts instanceof Date || typeof ts === 'string' || typeof ts === 'number' ? ts : Number.NaN;
  const d = new Date(dateInput);
  if (isNaN(+d)) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
