export const MIN_FUZZY_CONSECUTIVE_CHARS = 2;
export const MIN_FUZZY_PATTERN_CHARS = 3;
export const MAX_FUZZY_TARGET_CHARS = 400;

export interface CodePointSeq {
  chars: string[];
  utf16Starts: number[];
  utf16Ends: number[];
}

export interface FuzzyCodePointRun {
  start: number;
  end: number;
}

export interface FuzzyAlignmentResult {
  distance: number;
  maxEdits: number;
  /** 正規化済みターゲット文字列上のコードポイント単位の連続2文字以上一致区間 */
  matchedRuns: FuzzyCodePointRun[];
  /** 一致度スコア (0..1 で高いほど高精度) */
  similarity: number;
}

export function toCodePointSeq(text: string): CodePointSeq {
  const chars: string[] = [];
  const utf16Starts: number[] = [];
  const utf16Ends: number[] = [];
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i);
    const step = cp !== undefined && cp > 0xffff ? 2 : 1;
    chars.push(text.slice(i, i + step));
    utf16Starts.push(i);
    utf16Ends.push(i + step);
    i += step;
  }
  return { chars, utf16Starts, utf16Ends };
}

export function countCodePoints(text: string): number {
  let count = 0;
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i);
    i += cp !== undefined && cp > 0xffff ? 2 : 1;
    count += 1;
  }
  return count;
}

export function maxFuzzyEditsForLength(patternLen: number): number {
  if (patternLen < MIN_FUZZY_PATTERN_CHARS) return 0;
  if (patternLen <= 5) return 1;
  return Math.min(2, Math.floor(patternLen / 3));
}

/**
 * 半大域 Damerau-Levenshtein アライメントでタイポ救済の一致区間とスコアを算出する。
 * 誤爆防止: 3文字未満は対象外。3文字語は先頭一致か先頭2文字の転置を必須。連続2文字以上の一致区間が必要。
 * 完全一致 (dist === 0) は exact パス側で処理するため null を返す。
 */
export function findBestFuzzyAlignment(
  normalizedTarget: string,
  normalizedPattern: string,
  targetSeqOverride?: CodePointSeq,
): FuzzyAlignmentResult | null {
  if (!normalizedTarget || !normalizedPattern) return null;

  const patternSeq = toCodePointSeq(normalizedPattern);
  const m = patternSeq.chars.length;
  const maxEdits = maxFuzzyEditsForLength(m);
  if (maxEdits <= 0) return null;

  const fullTargetSeq = targetSeqOverride ?? toCodePointSeq(normalizedTarget);
  const n = Math.min(fullTargetSeq.chars.length, MAX_FUZZY_TARGET_CHARS);
  if (n < MIN_FUZZY_CONSECUTIVE_CHARS) return null;

  // ターゲット長がパターンより極端に短い場合は距離内に収まらない
  if (m - n > maxEdits) return null;

  const P = patternSeq.chars;
  const T = fullTargetSeq.chars;
  const cols = n + 1;
  const dp = new Uint16Array((m + 1) * cols);

  // dp[0][j] = 0 (対象文字列の任意位置から開始可能)
  for (let i = 1; i <= m; i += 1) {
    dp[i * cols] = i;
  }

  for (let i = 1; i <= m; i += 1) {
    const pChar = P[i - 1];
    const rowOff = i * cols;
    const prevRowOff = (i - 1) * cols;
    const prev2RowOff = (i - 2) * cols;
    for (let j = 1; j <= n; j += 1) {
      const cost = pChar === T[j - 1] ? 0 : 1;
      let best = dp[prevRowOff + j - 1] + cost;
      const del = dp[prevRowOff + j] + 1;
      if (del < best) best = del;
      const ins = dp[rowOff + j - 1] + 1;
      if (ins < best) best = ins;
      if (i > 1 && j > 1 && pChar === T[j - 2] && P[i - 2] === T[j - 1]) {
        const transp = dp[prev2RowOff + j - 2] + 1;
        if (transp < best) best = transp;
      }
      dp[rowOff + j] = best;
    }
  }

  let bestDist = maxEdits + 1;
  const lastRowOff = m * cols;
  for (let j = 1; j <= n; j += 1) {
    const dist = dp[lastRowOff + j];
    if (dist < bestDist) {
      bestDist = dist;
    }
  }

  // 完全一致 (dist === 0) は exact パスで処理済み/maxEdits 超えは不採用
  if (bestDist === 0 || bestDist > maxEdits) return null;

  // 最小編集距離の候補の中から一致文字数 (rawMatchedCount) が最大のアライメントを選ぶ
  let bestMatched: Uint8Array | null = null;
  let bestRawMatchedCount = -1;
  let bestSpanStart = -1;
  let bestSpanEnd = -1;

  for (let candidateEndJ = 1; candidateEndJ <= n; candidateEndJ += 1) {
    if (dp[lastRowOff + candidateEndJ] !== bestDist) continue;
    const matched = new Uint8Array(n);
    let rawMatchedCount = 0;
    let i = m;
    let j = candidateEndJ;

    while (i > 0) {
      const cur = dp[i * cols + j];
      if (j > 0 && P[i - 1] === T[j - 1] && cur === dp[(i - 1) * cols + (j - 1)]) {
        matched[j - 1] = 1;
        rawMatchedCount += 1;
        i -= 1;
        j -= 1;
      } else if (
        i > 1 &&
        j > 1 &&
        P[i - 1] === T[j - 2] &&
        P[i - 2] === T[j - 1] &&
        cur === dp[(i - 2) * cols + (j - 2)] + 1
      ) {
        matched[j - 2] = 1;
        matched[j - 1] = 1;
        rawMatchedCount += 2;
        i -= 2;
        j -= 2;
      } else if (
        j > 1 &&
        cur === dp[i * cols + (j - 1)] + 1 &&
        P[i - 1] === T[j - 2] &&
        dp[i * cols + (j - 1)] === dp[(i - 1) * cols + (j - 2)]
      ) {
        // 挿入を挟むことで直前文字が一致するケース (例: `ばそく` vs `ばいそく`) を置換より優先する
        j -= 1;
      } else if (
        i > 1 &&
        j > 0 &&
        cur === dp[(i - 1) * cols + j] + 1 &&
        P[i - 2] === T[j - 1] &&
        dp[(i - 1) * cols + j] === dp[(i - 2) * cols + (j - 1)]
      ) {
        // 削除を挟むことで次文字が一致するケースを置換より優先する
        i -= 1;
      } else if (j > 0 && cur === dp[(i - 1) * cols + (j - 1)] + 1) {
        i -= 1;
        j -= 1;
      } else if (j > 0 && cur === dp[i * cols + (j - 1)] + 1) {
        j -= 1;
      } else {
        i -= 1;
      }
    }

    const spanStart = j;
    const spanEnd = candidateEndJ;

    // 3文字クエリは先頭一致または先頭2文字の隣接転置のみ許可し3文字語の誤爆を抑制する
    if (m === 3) {
      const startsAligned =
        (spanStart < n && T[spanStart] === P[0]) ||
        (spanStart + 1 < n && T[spanStart] === P[1] && T[spanStart + 1] === P[0]);
      if (!startsAligned || spanEnd - spanStart > 4) {
        continue;
      }
    }

    if (rawMatchedCount > bestRawMatchedCount) {
      bestRawMatchedCount = rawMatchedCount;
      bestMatched = matched;
      bestSpanStart = spanStart;
      bestSpanEnd = spanEnd;
    }
  }

  if (!bestMatched || bestRawMatchedCount < Math.max(MIN_FUZZY_CONSECUTIVE_CHARS, m - bestDist)) {
    return null;
  }

  const matchedRuns: FuzzyCodePointRun[] = [];
  let runStart = -1;
  for (let idx = 0; idx <= n; idx += 1) {
    if (idx < n && bestMatched[idx] === 1) {
      if (runStart < 0) runStart = idx;
    } else if (runStart >= 0) {
      if (idx - runStart >= MIN_FUZZY_CONSECUTIVE_CHARS) {
        matchedRuns.push({ start: runStart, end: idx });
      }
      runStart = -1;
    }
  }

  if (matchedRuns.length === 0) return null;

  // スパンが極端に間延びしている場合を弾く
  const spanLen = Math.max(1, bestSpanEnd - bestSpanStart);
  if (spanLen > m + bestDist) return null;

  const similarity = Math.max(0, 1 - bestDist / m);
  return {
    distance: bestDist,
    maxEdits,
    matchedRuns,
    similarity,
  };
}

export function matchFuzzyTextScore(normalizedTarget: string, normalizedPattern: string): number {
  const alignment = findBestFuzzyAlignment(normalizedTarget, normalizedPattern);
  if (!alignment) return 0;
  return alignment.similarity;
}
