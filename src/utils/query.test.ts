import { describe, expect, it } from 'vitest';
import {
  applySearchSuggestion,
  buildDownloadSourceSearchKeys,
  buildPackageFileSearchKeys,
  buildPackageTypeSearchKeys,
  buildPackageUrlSearchKeys,
  filterByTagsAndType,
  filterItemsBySearchQuery,
  formatSearchOperatorToken,
  getActiveSearchToken,
  getSorter,
  matchQuery,
  searchCatalogItems,
} from './query';

const item = {
  idKey: 'author.example-plugin',
  nameKey: 'example plugin',
  authorKey: 'author',
  originalAuthorKey: 'original dev',
  summaryKey: 'useful video editing tool',
  tagKeys: ['video', 'japanese', 'いーじんぐ'],
  tags: ['video', 'japanese', 'イージング'],
  packageType: 'generalPlugin',
  typeKeys: buildPackageTypeSearchKeys('generalPlugin'),
  licenseKeys: ['mit'],
  niconiCommonsKey: 'nc516522',
  ...buildPackageUrlSearchKeys('https://github.com/Mr-Ojii/L-SMASH-Works-Auto-Builds', {
    type: 'githubRelease',
    owner: 'Mr-Ojii',
    repo: 'L-SMASH-Works-Auto-Builds',
    pattern: '.*\\.zip$',
  }),
  sourceKeys: buildDownloadSourceSearchKeys({
    type: 'githubRelease',
    owner: 'Mr-Ojii',
    repo: 'L-SMASH-Works-Auto-Builds',
    pattern: '.*\\.zip$',
  }),
  fileKeys: buildPackageFileSearchKeys([{ files: [{ path: '{pluginsDir}/lsmash.aui2' }] }]),
};

const scriptItem = {
  idKey: 'nanashi.easing-script',
  nameKey: 'いーじんぐすくりぷと',
  authorKey: 'nanashi',
  originalAuthorKey: '',
  summaryKey: 'じまく や てきすと の あにめーしょん',
  tagKeys: ['いーじんぐ', 'てきすと'],
  tags: ['イージング', 'テキスト'],
  packageType: 'script',
  typeKeys: buildPackageTypeSearchKeys('script'),
  licenseKeys: ['apache-2.0'],
  niconiCommonsKey: 'sm46184276',
  ...buildPackageUrlSearchKeys('https://creator.booth.pm/items/12345', {
    type: 'booth',
    url: 'https://creator.booth.pm/items/12345',
  }),
  sourceKeys: buildDownloadSourceSearchKeys({
    type: 'booth',
    url: 'https://creator.booth.pm/items/12345',
  }),
  fileKeys: buildPackageFileSearchKeys([{ files: [{ path: '{scriptsDir}/Easing.anm2' }] }]),
};

describe('catalog search and filters', () => {
  it('searches IDs and tags with half-width and full-width space AND', () => {
    expect(matchQuery(item, 'example-plugin japanese')).toBe(true);
    expect(matchQuery(item, 'example-plugin　japanese')).toBe(true);
    expect(matchQuery(item, 'example-plugin missing')).toBe(false);
  });

  it('supports negation (-), exact phrase (""), and OR queries', () => {
    expect(matchQuery(item, 'example -missing')).toBe(true);
    expect(matchQuery(item, 'example -japanese')).toBe(false);
    expect(matchQuery(item, '"video editing"')).toBe(true);
    expect(matchQuery(item, '"video tool"')).toBe(false);
    expect(matchQuery(item, '-"video editing"')).toBe(false);
    expect(matchQuery(item, 'missing OR japanese')).toBe(true);
    expect(matchQuery(item, 'missing OR absent')).toBe(false);
    expect(matchQuery(scriptItem, '字幕 OR テキスト -Apache')).toBe(false);
    expect(matchQuery(scriptItem, '字幕 OR テキスト -MIT')).toBe(true);
    // Dangling trailing OR or lone "-" does not wipe out results while typing
    expect(matchQuery(item, 'example OR ')).toBe(true);
    expect(matchQuery(item, 'example -')).toBe(true);
  });

  it('matches direct GitHub URLs and Niconi Commons IDs / URLs', () => {
    expect(matchQuery(item, 'https://github.com/Mr-Ojii/L-SMASH-Works-Auto-Builds')).toBe(true);
    expect(matchQuery(item, 'https://github.com/Mr-Ojii/L-SMASH-Works-Auto-Builds/releases/tag/r1302')).toBe(true);
    expect(matchQuery(item, 'github.com/mr-ojii/l-smash-works-auto-builds.git')).toBe(true);
    expect(matchQuery(item, 'https://github.com/Mr-Ojii')).toBe(true);
    expect(matchQuery(item, 'https://github.com/other/repo')).toBe(false);

    expect(matchQuery(item, 'nc516522')).toBe(true);
    expect(matchQuery(item, 'n516522')).toBe(true);
    expect(matchQuery(item, 'https://commons.nicovideo.jp/works/nc516522')).toBe(true);
    expect(matchQuery(item, 'https://commons.nicovideo.jp/material/nc516522')).toBe(true);
    expect(matchQuery(item, 'https://nico.ms/nc516522')).toBe(true);
    expect(matchQuery(scriptItem, 'https://www.nicovideo.jp/watch/sm46184276')).toBe(true);
    expect(matchQuery(scriptItem, 'https://creator.booth.pm/items/12345')).toBe(true);
  });

  it('matches expanded search targets (originalAuthor, license, type, filename)', () => {
    expect(matchQuery(item, 'original dev')).toBe(true);
    expect(matchQuery(item, 'MIT')).toBe(true);
    expect(matchQuery(item, '汎用プラグイン')).toBe(true);
    expect(matchQuery(item, 'lsmash.aui2')).toBe(true);
    expect(matchQuery(scriptItem, 'Easing.anm2')).toBe(true);
  });

  it('supports field operators and negated / OR field operators', () => {
    expect(matchQuery(scriptItem, 'author:Nanashi')).toBe(true);
    expect(matchQuery(item, 'author:"original dev"')).toBe(true);
    expect(matchQuery(scriptItem, 'tag:イージング')).toBe(true);
    expect(matchQuery(scriptItem, 'type:script')).toBe(true);
    expect(matchQuery(scriptItem, 'type:スクリプト')).toBe(true);
    expect(matchQuery(item, 'license:MIT')).toBe(true);
    expect(matchQuery(scriptItem, 'license:MIT')).toBe(false);
    expect(matchQuery(scriptItem, 'source:booth')).toBe(true);
    expect(matchQuery(item, 'id:example-plugin')).toBe(true);
    expect(matchQuery(item, 'commons:nc516522')).toBe(true);
    expect(matchQuery(scriptItem, 'type:script OR type:mod')).toBe(true);
    expect(matchQuery(scriptItem, 'author:Nanashi -license:MIT')).toBe(true);
    expect(matchQuery(item, 'author:author -license:MIT')).toBe(false);
  });

  it('supports Unicode NFKC, compact delimiter-stripped keys, synonyms, and Kunrei/Hepburn romaji', () => {
    const lsmashItem = {
      idKey: 'mr-ojii.l-smash-works',
      nameKey: 'l-smash works',
      authorKey: 'mr-ojii',
      summaryKey: '入力プラグイン',
      tagKeys: ['入力', '動画'],
      packageType: 'inputPlugin',
    };
    const discordItem = {
      idKey: 'author.aviutl2-discord-rpc',
      nameKey: 'aviutl2_discord_rpc',
      authorKey: 'dev',
      summaryKey: 'discord 連携',
      tagKeys: ['便利ツール'],
      packageType: 'generalPlugin',
    };
    const blurItem = {
      idKey: 'dev.fast-bokashi',
      nameKey: '高速ぼかしフィルタ',
      authorKey: 'dev',
      summaryKey: '滑らかな影と立ち絵にも対応する音声連動スクリプト',
      tagKeys: ['ぼかし', '立ち絵', '出力'],
      packageType: 'script',
    };

    expect(matchQuery(lsmashItem, 'smash')).toBe(true);
    expect(matchQuery(lsmashItem, 'lsmash')).toBe(true);
    expect(matchQuery(lsmashItem, 'lsmashworks')).toBe(true);
    expect(matchQuery(discordItem, 'discordrpc')).toBe(true);
    expect(matchQuery(lsmashItem, 'author:mrojii')).toBe(true);

    expect(matchQuery(blurItem, 'blur')).toBe(true);
    expect(matchQuery(blurItem, 'shadow')).toBe(true);
    expect(matchQuery(blurItem, 'audio')).toBe(true);
    expect(matchQuery(blurItem, 'encode')).toBe(true);
    expect(matchQuery(lsmashItem, 'lw')).toBe(true);
    expect(matchQuery(blurItem, 'psd')).toBe(true);
    expect(matchQuery(blurItem, 'tag:blur')).toBe(true);

    expect(matchQuery(blurItem, 'bokasi')).toBe(true);
    expect(matchQuery(blurItem, 'bokashi')).toBe(true);
    expect(matchQuery(blurItem, 'tatie')).toBe(true);
    expect(matchQuery(blurItem, 'tachie')).toBe(true);
    expect(matchQuery(blurItem, 'kage')).toBe(true);
    expect(matchQuery(blurItem, 'onsei')).toBe(true);
    expect(matchQuery(scriptItem, 'i-jingu')).toBe(true);
    expect(matchQuery(scriptItem, 'i-zingu')).toBe(true);

    // フレーズ完全一致 ("") ではシノニム/記号無視を展開しない
    expect(matchQuery(blurItem, '"blur"')).toBe(false);
    expect(matchQuery(discordItem, '"discordrpc"')).toBe(false);
  });

  it('keeps matching continuously during mid-vowel romaji typing without flashing 0 results', () => {
    const encodeItem = {
      idKey: 'rigaya.x264guiex',
      nameKey: 'x264guiex',
      authorKey: 'rigaya',
      summaryKey: 'x264を使用してえんこーどを行う出力プラグイン',
      tagKeys: ['えんこーど', '出力'],
      packageType: 'outputPlugin',
    };
    const blurItem = {
      idKey: 'dev.fast-bokashi',
      nameKey: '高速ぼかしフィルタ',
      authorKey: 'dev',
      summaryKey: '滑らかなぼかしをかける',
      tagKeys: ['ぼかし'],
      packageType: 'filterPlugin',
    };
    const mitItem = {
      idKey: 'dev.apache-tool',
      nameKey: 'helper',
      authorKey: 'dev',
      summaryKey: '試してみてください',
      tagKeys: ['便利'],
      licenseKeys: ['apache-2.0'],
      packageType: 'generalPlugin',
    };
    const realMitItem = {
      idKey: 'dev.actual-mit',
      nameKey: 'actual mit plugin',
      authorKey: 'dev',
      summaryKey: 'mit license',
      tagKeys: ['便利'],
      licenseKeys: ['mit'],
      packageType: 'generalPlugin',
    };
    const catalog = [encodeItem, blurItem, mitItem, realMitItem];

    for (const step of ['enn', 'ennk', 'ennko', 'ennko-', 'ennko-d', 'ennko-do']) {
      expect(filterItemsBySearchQuery(catalog, step)).toContain(encodeItem);
    }

    for (const step of ['bok', 'boka', 'bokas', 'bokash', 'bokashi']) {
      expect(filterItemsBySearchQuery(catalog, step)).toContain(blurItem);
    }

    expect(filterItemsBySearchQuery(catalog, 'ennkx')).toEqual([]);

    // 短い英単語 (MIT) では "みて" へ誤展開されない
    const mitHits = filterItemsBySearchQuery(catalog, 'MIT');
    expect(mitHits).toContain(realMitItem);
    expect(mitHits).not.toContain(mitItem);
  });

  it('rescues typos via fuzzy search with relevance scoring without polluting exact hits', () => {
    const easingItem = {
      idKey: 'nanashi.easing-script',
      nameKey: 'easing script',
      authorKey: 'nanashi',
      summaryKey: 'いーじんぐ による なめらかな うごき',
      tagKeys: ['いーじんぐ', 'すくりぷと'],
      packageType: 'script',
    };
    const lsmashItem = {
      idKey: 'mr-ojii.l-smash-works',
      nameKey: 'l-smash works',
      authorKey: 'mr-ojii',
      summaryKey: 'どうが にゅうりょく ぷらぐいん',
      tagKeys: ['入力', '動画'],
      packageType: 'inputPlugin',
    };
    const discordItem = {
      idKey: 'dev.aviutl2-discord-rpc',
      nameKey: 'aviutl2_discord_rpc',
      authorKey: 'dev',
      summaryKey: 'discord ステータス表示',
      tagKeys: ['便利'],
      packageType: 'generalPlugin',
    };
    const x264Item = {
      idKey: 'rigaya.x264guiex',
      nameKey: 'x264guiex',
      authorKey: 'rigaya',
      summaryKey: 'h264 えんこーど 出力プラグイン',
      tagKeys: ['出力'],
      packageType: 'outputPlugin',
    };
    const x265Item = {
      idKey: 'rigaya.x265guiex',
      nameKey: 'x265guiex',
      authorKey: 'rigaya',
      summaryKey: 'h265 えんこーど 出力プラグイン',
      tagKeys: ['出力'],
      packageType: 'outputPlugin',
    };
    const summaryOnlyEasingItem = {
      idKey: 'dev.other-tool',
      nameKey: 'other utility',
      authorKey: 'other',
      summaryKey: 'supports easing curves',
      tagKeys: ['便利'],
      packageType: 'generalPlugin',
    };

    const catalog = [easingItem, lsmashItem, discordItem, x264Item, x265Item, summaryOnlyEasingItem];

    const easignRes = searchCatalogItems(catalog, 'easign');
    expect(easignRes.isFuzzyFallback).toBe(true);
    expect(easignRes.items).toContain(easingItem);
    expect(easignRes.items).toContain(summaryOnlyEasingItem);
    expect(easignRes.fuzzyScores.get(easingItem)!).toBeGreaterThan(easignRes.fuzzyScores.get(summaryOnlyEasingItem)!);

    expect(searchCatalogItems(catalog, 'イージグ').items).toContain(easingItem);
    expect(searchCatalogItems(catalog, 'すくりぶと').items).toContain(easingItem);
    expect(searchCatalogItems(catalog, 'sukuributo').items).toContain(easingItem);
    expect(searchCatalogItems(catalog, 'lsmsh').items).toContain(lsmashItem);
    expect(searchCatalogItems(catalog, 'discordrcp').items).toContain(discordItem);
    expect(searchCatalogItems(catalog, 'x246').items).toContain(x264Item);
    expect(searchCatalogItems(catalog, 'author:nanasi').items).toContain(easingItem);
    expect(searchCatalogItems(catalog, 'tag:イージグ').items).toContain(easingItem);

    expect(searchCatalogItems(catalog, 'easign script').items).toEqual([easingItem]);
    expect(searchCatalogItems(catalog, 'easign -utility').items).toEqual([easingItem]);

    // 正確な一致がある場合は他候補で汚染しない (x264 で x265 が混ざらない)
    const exactX264 = searchCatalogItems(catalog, 'x264');
    expect(exactX264.isFuzzyFallback).toBe(false);
    expect(exactX264.items).toEqual([x264Item]);

    // クォート完全一致ではタイポ救済しない
    expect(searchCatalogItems(catalog, '"easign"').items).toEqual([]);
  });

  it('matches kanji names, authors, tags, and summaries via Japanese reading keys (romaji, mid-vowel, kana, and fuzzy)', () => {
    const baisokuItem = {
      nameKey: '倍速ぷれびゅー',
      nameCompactKey: '倍速ぷれびゅー',
      nameReadingKey: 'ばいそくぷれびゅー',
      nameReadingCompactKey: 'ばいそくぷれびゅー',
      authorKey: '手羽先工房',
      authorCompactKey: '手羽先工房',
      authorReadingKey: 'てばさきこうぼう',
      authorReadingCompactKey: 'てばさきこうぼう',
      summaryKey: '動画を倍速再生するうぃじぇっと',
      summaryReadingKey: 'どうがをばいそくさいせいするうぃじぇっと',
      idKey: 'airiah7.widget--speed-preview',
      tagKeys: ['色調整', '便利つーる'],
      tagCompactKeys: ['色調整', '便利つーる'],
      tagReadingKeys: ['いろちょうせい', 'べんりつーる'],
      tagReadingCompactKeys: ['いろちょうせい', 'べんりつーる'],
      packageType: 'generalPlugin',
    };
    const otherItem = {
      nameKey: 'l-smash-works',
      nameCompactKey: 'lsmashworks',
      authorKey: 'mr-ojii',
      summaryKey: '入力ぷらぐいん',
      idKey: 'mr-ojii.l-smash-works',
      tagKeys: ['必須'],
      packageType: 'inputPlugin',
    };
    const catalog = [baisokuItem, otherItem];

    const romajiHit = searchCatalogItems(catalog, 'baisoku');
    expect(romajiHit.isFuzzyFallback).toBe(false);
    expect(romajiHit.items).toEqual([baisokuItem]);
    expect(searchCatalogItems(catalog, 'ばいそく').items).toEqual([baisokuItem]);
    expect(searchCatalogItems(catalog, '倍速').items).toEqual([baisokuItem]);

    expect(searchCatalogItems(catalog, 'bai').items).toEqual([baisokuItem]);
    expect(searchCatalogItems(catalog, 'bais').items).toEqual([baisokuItem]);
    expect(searchCatalogItems(catalog, 'baiso').items).toEqual([baisokuItem]);
    expect(searchCatalogItems(catalog, 'baisok').items).toEqual([baisokuItem]);

    expect(searchCatalogItems(catalog, 'tag:irotyousei').items).toEqual([baisokuItem]);
    expect(searchCatalogItems(catalog, 'author:tebasaki').items).toEqual([baisokuItem]);
    expect(searchCatalogItems(catalog, '-baisoku').items).toEqual([otherItem]);
    expect(searchCatalogItems(catalog, '"ばいそく"').items).toEqual([]);

    // ローマ字タイポでもあいまいフォールバックで救済される
    const typoHit = searchCatalogItems(catalog, 'basoku');
    expect(typoHit.isFuzzyFallback).toBe(true);
    expect(typoHit.items).toEqual([baisokuItem]);
  });

  it('extracts active token and applies operator/value suggestions cleanly', () => {
    const t1 = getActiveSearchToken('ぼかし author:nana', 15);
    expect(t1.field).toBe('author');
    expect(t1.value).toBe('nana');
    expect(t1.hasColon).toBe(true);

    const formatted = formatSearchOperatorToken('author', 'Mr Ojii', true);
    expect(formatted).toBe('-author:"Mr Ojii"');

    const applied = applySearchSuggestion(
      'ぼかし -author:mr',
      getActiveSearchToken('ぼかし -author:mr', 14),
      formatted,
      true,
    );
    expect(applied.nextQuery).toBe('ぼかし -author:"Mr Ojii" ');
  });

  it('supports any, all, and excluded tag conditions', () => {
    const items = [item, { ...item, tags: ['video'], tagKeys: ['video'] }];
    expect(filterByTagsAndType(items, ['video', 'japanese'], [], { tagMode: 'all' })).toHaveLength(1);
    expect(filterByTagsAndType(items, ['video', 'japanese'], [], { tagMode: 'any' })).toHaveLength(2);
    expect(filterByTagsAndType(items, [], [], { excludedTags: ['video'] })).toHaveLength(0);
  });

  it('sorts by actual addedAt timestamps rather than catalog order', () => {
    const older = { nameKey: 'older', addedAtTimestamp: 100, catalogIndex: 1 };
    const newer = { nameKey: 'newer', addedAtTimestamp: 200, catalogIndex: 0 };
    expect([older, newer].toSorted(getSorter('added', 'desc')).map((entry) => entry.nameKey)).toEqual([
      'newer',
      'older',
    ]);
    expect([older, newer].toSorted(getSorter('name', 'asc')).map((entry) => entry.nameKey)).toEqual(['newer', 'older']);
  });

  it('respects asc and desc directions in author sorter and matches ny/sh partial romaji (NEW-14, ADD-01)', () => {
    const alice = { nameKey: 'pkg1', authorKey: 'alice' };
    const zoe = { nameKey: 'pkg2', authorKey: 'zoe' };
    expect([zoe, alice].toSorted(getSorter('author', 'asc')).map((e) => e.authorKey)).toEqual(['alice', 'zoe']);
    expect([alice, zoe].toSorted(getSorter('author', 'desc')).map((e) => e.authorKey)).toEqual(['zoe', 'alice']);

    const nyItems = [
      { idKey: 'a', nameKey: 'にゃんこ', authorKey: 'x', summaryKey: '', tagKeys: [] },
      { idKey: 'b', nameKey: 'んやし', authorKey: 'x', summaryKey: '', tagKeys: [] },
      { idKey: 'c', nameKey: 'にゅーす', authorKey: 'x', summaryKey: '', tagKeys: [] },
      { idKey: 'd', nameKey: 'しゃどー', authorKey: 'x', summaryKey: '', tagKeys: [] },
    ];
    expect(searchCatalogItems(nyItems, 'ny').items.map((e) => e.idKey)).toEqual(['a', 'c']);
    expect(searchCatalogItems(nyItems, 'sh').items.map((e) => e.idKey)).toEqual(['b', 'd']);
  });
});
