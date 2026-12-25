import { describe, expect, it } from 'vitest';
import { buildReadingSearchData } from './japaneseReading';
import { parseSearchQuery } from './searchQuery';
import {
  analyzePackageSearchHighlight,
  findHighlightRanges,
  splitTextWithHighlights,
  type HighlightablePackageCardItem,
} from './searchHighlight';
import { mapNormalizedRangeToOriginal, normalize, normalizeWithMap } from './text';

const sampleItem: HighlightablePackageCardItem = {
  id: 'Book-0225.EAP2',
  name: 'Extended Audio Plugin 2',
  author: 'Book-0225',
  originalAuthor: 'Legacy Sound Dev',
  summary: '音声のイージングとフィルタを強化するプラグイン',
  tags: ['音声', 'エフェクト', 'フィルタ', 'イージング', '補助'],
  packageType: 'filterPlugin',
  niconiCommonsId: 'nc516522',
  licenses: ['MIT'],
  packagePageUrl: 'https://github.com/Book-0225/EAP2-Audio',
  installationSource: {
    type: 'githubRelease',
    owner: 'Book-0225',
    repo: 'EAP2-Audio',
    pattern: '.*\\.zip$',
  },
  versions: [{ files: [{ path: '{pluginsDir}/eap2_audio.auf2' }] }],
};

describe('normalizeWithMap and indexMap precision', () => {
  it('maps trimmed, full-width, katakana, and surrogate-pair text back to exact original UTF-16 ranges', () => {
    const raw = '  🎬Ｌ－ＳＭＡＳＨ　ワークス  ';
    const mapped = normalizeWithMap(raw);
    expect(mapped.normalizedText).toBe(normalize(raw));
    expect(mapped.normalizedText).toBe('🎬l-smash わーくす');
    expect(mapped.indexMap).toHaveLength(mapped.normalizedText.length);
    expect(mapped.endIndexMap).toHaveLength(mapped.normalizedText.length);

    const lsmashStart = mapped.normalizedText.indexOf('l-smash');
    const lsmashOrig = mapNormalizedRangeToOriginal(mapped, lsmashStart, lsmashStart + 'l-smash'.length);
    expect(lsmashOrig).not.toBeNull();
    expect(raw.slice(lsmashOrig![0], lsmashOrig![1])).toBe('Ｌ－ＳＭＡＳＨ');

    const worksStart = mapped.normalizedText.indexOf('わーくす');
    const worksOrig = mapNormalizedRangeToOriginal(mapped, worksStart, worksStart + 'わーくす'.length);
    expect(worksOrig).not.toBeNull();
    expect(raw.slice(worksOrig![0], worksOrig![1])).toBe('ワークス');
  });
});

describe('custom search highlight engine', () => {
  it('highlights exact/substring matches of 2+ chars with exact kind and ignores 1-char needles', () => {
    expect(findHighlightRanges('AviUtl ExEdit2', ['a'])).toEqual([]);

    const ranges = findHighlightRanges('  Ｌ－ＳＭＡＳＨ　ワークス  ', ['l-smash', 'わーくす']);
    expect(ranges).toEqual([
      { start: 2, end: 9, kind: 'exact' },
      { start: 10, end: 14, kind: 'exact' },
    ]);
    expect(splitTextWithHighlights('  Ｌ－ＳＭＡＳＨ　ワークス  ', ranges)).toEqual([
      { text: '  ', kind: 'plain' },
      { text: 'Ｌ－ＳＭＡＳＨ', kind: 'exact' },
      { text: '　', kind: 'plain' },
      { text: 'ワークス', kind: 'exact' },
      { text: '  ', kind: 'plain' },
    ]);
  });

  it('highlights typo-rescue hits as fuzzy with only 2+ consecutive matched characters', () => {
    const transposed = findHighlightRanges('Easing Script', ['easign']);
    expect(transposed).toEqual([{ start: 0, end: 6, kind: 'fuzzy' }]);

    // 1文字置換 (すくりぶと <-> すくりぷと) は連続3文字のみハイライトし孤立1文字は付けない
    const substituted = findHighlightRanges('イージングスクリプト', ['すくりぶと']);
    expect(substituted).toEqual([{ start: 5, end: 8, kind: 'fuzzy' }]);
    expect('イージングスクリプト'.slice(substituted[0].start, substituted[0].end)).toBe('スクリ');

    // 1文字挿入 (lsmash <-> l-smash): allowCompact=false のタイポ救済パスで連続5文字のみ fuzzy
    const inserted = findHighlightRanges('L-SMASH-Works', ['lsmash'], { allowCompact: false });
    expect(inserted).toEqual([{ start: 2, end: 7, kind: 'fuzzy' }]);
    expect('L-SMASH-Works'.slice(inserted[0].start, inserted[0].end)).toBe('SMASH');

    // 記号無視コンパクト一致 (discordrpc -> Discord_RPC 等) は exact ハイライト
    const compactDiscord = findHighlightRanges('AviUtl2_Discord_RPC', ['discordrpc']);
    expect(compactDiscord).toEqual([{ start: 8, end: 19, kind: 'exact' }]);
    expect('AviUtl2_Discord_RPC'.slice(compactDiscord[0].start, compactDiscord[0].end)).toBe('Discord_RPC');

    const compactLsmash = findHighlightRanges('L-SMASH Works', ['lsmash']);
    expect(compactLsmash).toEqual([{ start: 0, end: 7, kind: 'exact' }]);
    expect('L-SMASH Works'.slice(compactLsmash[0].start, compactLsmash[0].end)).toBe('L-SMASH');

    // バラバラな1文字一致は一切ハイライトしない
    expect(findHighlightRanges('a123456x123456b', ['axb'])).toEqual([]);
  });

  it('gives exact matches priority over overlapping fuzzy matches', () => {
    const ranges = findHighlightRanges('Easing Script', ['easign', 'ing']);
    expect(splitTextWithHighlights('Easing Script', ranges)).toEqual([
      { text: 'Eas', kind: 'fuzzy' },
      { text: 'ing', kind: 'exact' },
      { text: ' Script', kind: 'plain' },
    ]);
  });

  it('emits hidden-field match badges for ID, Niconi Commons ID, folded tags, files, licenses, and URLs', () => {
    // 一覧カードに表示されない ID 一致はバッジになる
    const idResult = analyzePackageSearchHighlight(
      sampleItem,
      parseSearchQuery('Book-0225.EAP2'),
      'フィルタプラグイン',
    );
    expect(idResult.nameRanges).toEqual([]);
    expect(idResult.matchBadges).toHaveLength(1);
    expect(idResult.matchBadges[0]).toMatchObject({
      kind: 'id',
      value: 'Book-0225.EAP2',
      valueRanges: [{ start: 0, end: 14, kind: 'exact' }],
    });

    const commonsResult = analyzePackageSearchHighlight(
      sampleItem,
      parseSearchQuery('https://commons.nicovideo.jp/works/nc516522'),
      'フィルタプラグイン',
    );
    expect(commonsResult.matchBadges).toEqual([
      {
        kind: 'commons',
        value: 'nc516522',
        valueRanges: [{ start: 0, end: 8, kind: 'exact' }],
      },
    ]);

    // 折り畳まれたタグ (4個目以降) の一致はタグ一致バッジになる
    const hiddenTagResult = analyzePackageSearchHighlight(sampleItem, parseSearchQuery('補助'), 'フィルタプラグイン');
    expect(hiddenTagResult.matchBadges).toEqual([
      {
        kind: 'tag',
        value: '補助',
        valueRanges: [{ start: 0, end: 2, kind: 'exact' }],
      },
    ]);

    // 表示タグの一致はタグチップをハイライトし重複バッジは出さない
    const visibleTagResult = analyzePackageSearchHighlight(
      sampleItem,
      parseSearchQuery('エフェクト'),
      'フィルタプラグイン',
    );
    expect(visibleTagResult.visibleTagRanges[1]).toEqual([{ start: 0, end: 5, kind: 'exact' }]);
    expect(visibleTagResult.matchBadges).toEqual([]);

    const fileResult = analyzePackageSearchHighlight(
      sampleItem,
      parseSearchQuery('eap2_audio.auf2'),
      'フィルタプラグイン',
    );
    expect(fileResult.matchBadges[0]).toMatchObject({
      kind: 'file',
      value: 'eap2_audio.auf2',
    });

    const licenseResult = analyzePackageSearchHighlight(
      sampleItem,
      parseSearchQuery('license:MIT'),
      'フィルタプラグイン',
    );
    expect(licenseResult.matchBadges[0]).toMatchObject({
      kind: 'license',
      value: 'MIT',
    });

    const urlResult = analyzePackageSearchHighlight(
      sampleItem,
      parseSearchQuery('https://github.com/Book-0225/EAP2-Audio/releases'),
      'フィルタプラグイン',
    );
    expect(urlResult.matchBadges[0]).toMatchObject({
      kind: 'url',
      value: 'Book-0225/EAP2-Audio',
    });

    // 除外語 (-MOD) はハイライトもバッジも生成しない
    const negOnlyResult = analyzePackageSearchHighlight(sampleItem, parseSearchQuery('-MOD'), 'フィルタプラグイン');
    expect(negOnlyResult.nameRanges).toEqual([]);
    expect(negOnlyResult.matchBadges).toEqual([]);

    // シノニム/ローマ字ハイライト (audio -> 音声 / lw -> L-SMASH)
    const audioResult = analyzePackageSearchHighlight(sampleItem, parseSearchQuery('audio'), 'フィルタプラグイン');
    expect(audioResult.summaryRanges).toEqual([{ start: 0, end: 2, kind: 'exact' }]);
    expect(sampleItem.summary.slice(audioResult.summaryRanges[0].start, audioResult.summaryRanges[0].end)).toBe('音声');

    const lsmashCard: HighlightablePackageCardItem = {
      id: 'Mr-Ojii.L-SMASH-Works',
      name: 'L-SMASH Works',
      author: 'Mr-Ojii',
      summary: '入力プラグイン',
      tags: ['入力'],
      packageType: 'inputPlugin',
    };
    const lwResult = analyzePackageSearchHighlight(lsmashCard, parseSearchQuery('lw'), '入力プラグイン');
    expect(lwResult.nameRanges).toEqual([{ start: 0, end: 7, kind: 'exact' }]);
    expect(lsmashCard.name.slice(lwResult.nameRanges[0].start, lwResult.nameRanges[0].end)).toBe('L-SMASH');

    // 記号無視の ID 検索でも ID 一致バッジになる
    const compactIdResult = analyzePackageSearchHighlight(
      sampleItem,
      parseSearchQuery('book0225eap2'),
      'フィルタプラグイン',
    );
    expect(compactIdResult.matchBadges[0]).toMatchObject({
      kind: 'id',
      value: 'Book-0225.EAP2',
      valueRanges: [{ start: 0, end: 14, kind: 'exact' }],
    });

    // 母音入力途中のローマ字 (ennk / ennko- / ennko-d) でもハイライトが途切れない
    const encodeCard: HighlightablePackageCardItem = {
      id: 'rigaya.x264guiex',
      name: 'x264guiEx',
      author: 'rigaya',
      summary: 'エンコードを行う出力プラグイン',
      tags: ['出力'],
      packageType: 'outputPlugin',
    };
    const ennkHighlight = analyzePackageSearchHighlight(encodeCard, parseSearchQuery('ennk'), '出力プラグイン');
    expect(encodeCard.summary.slice(ennkHighlight.summaryRanges[0].start, ennkHighlight.summaryRanges[0].end)).toBe(
      'エンコ',
    );
    const ennkoDashHighlight = analyzePackageSearchHighlight(encodeCard, parseSearchQuery('ennko-'), '出力プラグイン');
    expect(
      encodeCard.summary.slice(ennkoDashHighlight.summaryRanges[0].start, ennkoDashHighlight.summaryRanges[0].end),
    ).toBe('エンコー');
    const ennkoDHighlight = analyzePackageSearchHighlight(encodeCard, parseSearchQuery('ennko-d'), '出力プラグイン');
    expect(encodeCard.summary.slice(ennkoDHighlight.summaryRanges[0].start, ennkoDHighlight.summaryRanges[0].end)).toBe(
      'エンコード',
    );

    // コンパクトキー上のタイポ救済 (discordrcp -> Discord_RPC) を fuzzy 下線で表示
    const discordCard: HighlightablePackageCardItem = {
      id: 'dev.aviutl2-discord-rpc',
      name: 'AviUtl2_Discord_RPC',
      author: 'dev',
      summary: 'Discord 連携',
      tags: ['便利'],
      packageType: 'generalPlugin',
    };
    const discordFuzzy = analyzePackageSearchHighlight(discordCard, parseSearchQuery('discordrcp'), '汎用プラグイン');
    expect(discordFuzzy.nameRanges).toEqual([{ start: 8, end: 19, kind: 'fuzzy' }]);
    expect(discordCard.name.slice(discordFuzzy.nameRanges[0].start, discordFuzzy.nameRanges[0].end)).toBe(
      'Discord_RPC',
    );

    // ローマ字タイポ (i-jigu -> イージング) でも fuzzy 下線が付く
    const romajiTypo = analyzePackageSearchHighlight(sampleItem, parseSearchQuery('i-jigu'), 'フィルタプラグイン');
    expect(romajiTypo.summaryRanges).toEqual([{ start: 3, end: 6, kind: 'fuzzy' }]);
    expect(sampleItem.summary.slice(romajiTypo.summaryRanges[0].start, romajiTypo.summaryRanges[0].end)).toBe('イージ');

    // ID のタイポ救済でも ID一致 バッジに fuzzy 下線が付く
    const idTypo = analyzePackageSearchHighlight(sampleItem, parseSearchQuery('book0225eap3'), 'フィルタプラグイン');
    expect(idTypo.matchBadges[0]).toMatchObject({
      kind: 'id',
      value: 'Book-0225.EAP2',
      valueRanges: [{ start: 0, end: 13, kind: 'fuzzy' }],
    });

    // 漢字読み仮名 (IFELanguage WDD スパン) によるハイライト
    const baisokuReadingData = buildReadingSearchData('倍速プレビュー', {
      reading: 'ばいそくぷれびゅー',
      spans: [
        { origStart: 0, origEnd: 2, readStart: 0, readEnd: 4 },
        { origStart: 2, origEnd: 7, readStart: 4, readEnd: 9 },
      ],
    })!;
    const iroTagReadingData = buildReadingSearchData('色調整', {
      reading: 'いろちょうせい',
      spans: [{ origStart: 0, origEnd: 3, readStart: 0, readEnd: 7 }],
    })!;
    const kanjiCard: HighlightablePackageCardItem = {
      id: 'airiah7.widget--speed-preview',
      name: '倍速プレビュー',
      nameReadingData: baisokuReadingData,
      author: 'airiah7',
      summary: 'プレビュー再生速度を変更',
      tags: ['UI', 'ウィジェット', '便利ツール', '色調整'],
      tagReadingDataList: [null, null, null, iroTagReadingData],
      packageType: 'generalPlugin',
    };

    const baisokuExact = analyzePackageSearchHighlight(kanjiCard, parseSearchQuery('baisoku'), '汎用プラグイン');
    expect(baisokuExact.nameRanges).toEqual([{ start: 0, end: 2, kind: 'exact' }]);
    expect(kanjiCard.name.slice(baisokuExact.nameRanges[0].start, baisokuExact.nameRanges[0].end)).toBe('倍速');
    expect(baisokuExact.matchBadges).toEqual([]);

    const baisMidVowel = analyzePackageSearchHighlight(kanjiCard, parseSearchQuery('bais'), '汎用プラグイン');
    expect(baisMidVowel.nameRanges).toEqual([{ start: 0, end: 2, kind: 'exact' }]);

    const basokuTypo = analyzePackageSearchHighlight(kanjiCard, parseSearchQuery('basoku'), '汎用プラグイン');
    expect(basokuTypo.nameRanges).toEqual([{ start: 0, end: 2, kind: 'fuzzy' }]);

    const fullRomaji = analyzePackageSearchHighlight(kanjiCard, parseSearchQuery('baisokupurebyu-'), '汎用プラグイン');
    expect(fullRomaji.nameRanges).toEqual([{ start: 0, end: 7, kind: 'exact' }]);

    const hiddenKanjiTag = analyzePackageSearchHighlight(
      kanjiCard,
      parseSearchQuery('tag:irotyousei'),
      '汎用プラグイン',
      { visibleTagLimit: 3 },
    );
    expect(hiddenKanjiTag.matchBadges).toEqual([
      {
        kind: 'tag',
        value: '色調整',
        valueRanges: [{ start: 0, end: 3, kind: 'exact' }],
      },
    ]);
  });
});
