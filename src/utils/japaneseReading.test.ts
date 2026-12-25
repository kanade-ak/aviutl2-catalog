import { describe, expect, it } from 'vitest';
import {
  buildSearchOperatorSuggestions,
  filterSearchValueSuggestions,
  type SearchOperatorSuggestionLabels,
} from '@/features/home/model/searchSuggestions';
import type { PackageItem } from './catalogStore';
import {
  buildReadingNormalizedWithMap,
  buildReadingSearchData,
  collectKanjiTextsForReadingBatches,
  containsKanji,
} from './japaneseReading';
import { mapNormalizedRangeToOriginal } from './text';

describe('japaneseReading', () => {
  it('detects kanji characters including iteration marks', () => {
    expect(containsKanji('倍速プレビュー')).toBe(true);
    expect(containsKanji('日々')).toBe(true);
    expect(containsKanji('1ヶ月')).toBe(true);
    expect(containsKanji('〆切')).toBe(true);
    expect(containsKanji('𠮷野家')).toBe(true);
    expect(containsKanji('AviUtl ExEdit2')).toBe(false);
    expect(containsKanji('イージング')).toBe(false);
    expect(containsKanji('ぼかし')).toBe(false);
    expect(containsKanji('')).toBe(false);
  });

  it('maps kanji spans to IME readings while preserving character-level mapping for non-kanji spans', () => {
    const raw = '倍速プレビュー';
    const mapped = buildReadingNormalizedWithMap(raw, {
      reading: 'ばいそくぷれびゅー',
      spans: [
        { origStart: 0, origEnd: 2, readStart: 0, readEnd: 4 },
        { origStart: 2, origEnd: 7, readStart: 4, readEnd: 9 },
      ],
    });

    expect(mapped).not.toBeNull();
    expect(mapped!.normalizedText).toBe('ばいそくぷれびゅー');
    expect(mapNormalizedRangeToOriginal(mapped!, 0, 4)).toEqual([0, 2]);
    expect(raw.slice(0, 2)).toBe('倍速');
    // 入力途中の部分一致でも漢字スパン全体 [0, 2) へ対応する
    expect(mapNormalizedRangeToOriginal(mapped!, 0, 3)).toEqual([0, 2]);
    // 非漢字スパンは 1 文字単位のマップを維持する
    expect(mapNormalizedRangeToOriginal(mapped!, 4, 6)).toEqual([2, 4]);
    expect(raw.slice(2, 4)).toBe('プレ');
    expect(mapNormalizedRangeToOriginal(mapped!, 0, 9)).toEqual([0, 7]);
  });

  it('keeps non-kanji punctuation and emoji intact without adopting IME symbol substitutions', () => {
    const raw = '⚠️【非推奨】ダークモード化MOD';
    // MS-IME は全角括弧を () に置換することがあるが非漢字スパンは元文字を採用するため化けない
    const mapped = buildReadingNormalizedWithMap(raw, {
      reading: '⚠️(ひすいしょう)だーくもーどかMOD',
      spans: [
        { origStart: 0, origEnd: 2, readStart: 0, readEnd: 2 },
        { origStart: 2, origEnd: 3, readStart: 2, readEnd: 3 },
        { origStart: 3, origEnd: 6, readStart: 3, readEnd: 9 },
        { origStart: 6, origEnd: 7, readStart: 9, readEnd: 10 },
        { origStart: 7, origEnd: 13, readStart: 10, readEnd: 16 },
        { origStart: 13, origEnd: 14, readStart: 16, readEnd: 17 },
        { origStart: 14, origEnd: 17, readStart: 17, readEnd: 20 },
      ],
    });
    expect(mapped).not.toBeNull();
    expect(mapped!.normalizedText).toBe('⚠️【ひすいしょう】だーくもーどかmod');
    const idx = mapped!.normalizedText.indexOf('ひすいしょう');
    expect(mapNormalizedRangeToOriginal(mapped!, idx, idx + 6)).toEqual([3, 6]);
    expect(raw.slice(3, 6)).toBe('非推奨');

    // 絵文字が IME により "にやり" 等へ読まれても非漢字スパンとして元絵文字を保持し後続の漢字位置もずれない
    const emojiRaw = '絵文字😀と倍速';
    const emojiMapped = buildReadingNormalizedWithMap(emojiRaw, {
      reading: 'えもじにやりとばいそく',
      spans: [
        { origStart: 0, origEnd: 3, readStart: 0, readEnd: 3 },
        { origStart: 3, origEnd: 5, readStart: 3, readEnd: 6 },
        { origStart: 5, origEnd: 6, readStart: 6, readEnd: 7 },
        { origStart: 6, origEnd: 8, readStart: 7, readEnd: 11 },
      ],
    });
    expect(emojiMapped).not.toBeNull();
    expect(emojiMapped!.normalizedText).toBe('えもじ😀とばいそく');
    const baisokuStart = emojiMapped!.normalizedText.indexOf('ばいそく');
    const origRange = mapNormalizedRangeToOriginal(emojiMapped!, baisokuStart, baisokuStart + 4);
    expect(origRange).toEqual([6, 8]);
    expect(emojiRaw.slice(origRange![0], origRange![1])).toBe('倍速');
  });

  it('collects priority texts (name/author/tags) and summary texts into separate deduplicated batches', () => {
    const batches = collectKanjiTextsForReadingBatches([
      {
        name: '倍速プレビュー',
        author: '手羽先工房',
        tags: ['色調整', 'UI'],
        summary: '動画を倍速再生して確認できるツール',
      },
      {
        name: 'L-SMASH-Works',
        author: 'Mr-Ojii',
        originalAuthor: '手羽先工房',
        tags: ['色調整'],
        summary: '倍速プレビュー', // priority と重複する文字列は summary 側へ重複投入しない
      },
    ]);

    expect(batches.priorityTexts).toEqual(['倍速プレビュー', '手羽先工房', '色調整']);
    expect(batches.summaryTexts).toEqual(['動画を倍速再生して確認できるツール']);
  });

  it('surfaces kanji authors, tags, and ids in operator suggestions via reading keys', () => {
    const baisokuData = buildReadingSearchData('倍速プレビュー', {
      reading: 'ばいそくぷれびゅー',
      spans: [
        { origStart: 0, origEnd: 2, readStart: 0, readEnd: 4 },
        { origStart: 2, origEnd: 7, readStart: 4, readEnd: 9 },
      ],
    })!;
    const authorData = buildReadingSearchData('手羽先工房', {
      reading: 'てばさきこうぼう',
      spans: [
        { origStart: 0, origEnd: 3, readStart: 0, readEnd: 4 },
        { origStart: 3, origEnd: 5, readStart: 4, readEnd: 8 },
      ],
    })!;
    const tagData = buildReadingSearchData('色調整', {
      reading: 'いろちょうせい',
      spans: [{ origStart: 0, origEnd: 3, readStart: 0, readEnd: 7 }],
    })!;

    const pkg = {
      id: 'airiah7.widget--speed-preview',
      name: '倍速プレビュー',
      nameReadingKey: baisokuData.mapped.normalizedText,
      author: '手羽先工房',
      authorReadingKey: authorData.mapped.normalizedText,
      tags: ['色調整'],
      tagReadingKeys: [tagData.mapped.normalizedText],
      packageType: 'generalPlugin',
      licenses: ['MIT'],
      popularity: 100,
    } as unknown as PackageItem;

    const labels: SearchOperatorSuggestionLabels = {
      typeLabels: {
        core: '本体',
        mod: 'MOD',
        'input-plugin': '入力プラグイン',
        'output-plugin': '出力プラグイン',
        'general-plugin': '汎用プラグイン',
        'filter-plugin': 'フィルタプラグイン',
        script: 'スクリプト',
        other: 'その他',
      },
      sourceLabels: {
        github: 'GitHub',
        aviutlRoom: 'AviUtl2のお部屋',
        directUrl: '直接DL',
        googleDrive: 'Google Drive',
        booth: 'BOOTH',
      },
    };

    const suggestions = buildSearchOperatorSuggestions([pkg], labels);
    expect(filterSearchValueSuggestions(suggestions.tag, 'irotyousei').map((o) => o.value)).toEqual(['色調整']);
    expect(filterSearchValueSuggestions(suggestions.author, 'tebasaki').map((o) => o.value)).toEqual(['手羽先工房']);
    expect(filterSearchValueSuggestions(suggestions.id, 'baisoku').map((o) => o.value)).toEqual([
      'airiah7.widget--speed-preview',
    ]);
  });
});
