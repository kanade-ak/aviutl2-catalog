import { describe, expect, it } from 'vitest';
import {
  convertRomajiToHiragana,
  expandSearchTermVariants,
  expandSynonymTerms,
  extractPartialRomajiPrefix,
} from './searchExpansion';

describe('convertRomajiToHiragana', () => {
  it('supports both Kunrei-shiki and Hepburn-shiki core syllables', () => {
    expect(convertRomajiToHiragana('si')).toEqual(['し']);
    expect(convertRomajiToHiragana('shi')).toEqual(['し']);
    expect(convertRomajiToHiragana('ti')).toEqual(['ち']);
    expect(convertRomajiToHiragana('chi')).toEqual(['ち']);
    expect(convertRomajiToHiragana('tu')).toEqual(['つ']);
    expect(convertRomajiToHiragana('tsu')).toEqual(['つ']);
    expect(convertRomajiToHiragana('hu')).toEqual(['ふ']);
    expect(convertRomajiToHiragana('fu')).toEqual(['ふ']);
    expect(convertRomajiToHiragana('zi')).toEqual(['じ']);
    expect(convertRomajiToHiragana('ji')).toEqual(['じ']);
  });

  it('supports palatalized (youon) variants in Kunrei, Hepburn, and IME styles', () => {
    expect(convertRomajiToHiragana('sya')).toEqual(['しゃ']);
    expect(convertRomajiToHiragana('sha')).toEqual(['しゃ']);
    expect(convertRomajiToHiragana('syu')).toEqual(['しゅ']);
    expect(convertRomajiToHiragana('shu')).toEqual(['しゅ']);
    expect(convertRomajiToHiragana('syo')).toEqual(['しょ']);
    expect(convertRomajiToHiragana('sho')).toEqual(['しょ']);
    expect(convertRomajiToHiragana('sye')).toEqual(['しぇ']);
    expect(convertRomajiToHiragana('she')).toEqual(['しぇ']);

    expect(convertRomajiToHiragana('tya')).toEqual(['ちゃ']);
    expect(convertRomajiToHiragana('cha')).toEqual(['ちゃ']);
    expect(convertRomajiToHiragana('cya')).toEqual(['ちゃ']);
    expect(convertRomajiToHiragana('tyu')).toEqual(['ちゅ']);
    expect(convertRomajiToHiragana('chu')).toEqual(['ちゅ']);
    expect(convertRomajiToHiragana('cyu')).toEqual(['ちゅ']);
    expect(convertRomajiToHiragana('tyo')).toEqual(['ちょ']);
    expect(convertRomajiToHiragana('cho')).toEqual(['ちょ']);
    expect(convertRomajiToHiragana('cyo')).toEqual(['ちょ']);
    expect(convertRomajiToHiragana('tye')).toEqual(['ちぇ']);
    expect(convertRomajiToHiragana('che')).toEqual(['ちぇ']);

    expect(convertRomajiToHiragana('zya')).toEqual(['じゃ']);
    expect(convertRomajiToHiragana('ja')).toEqual(['じゃ']);
    expect(convertRomajiToHiragana('jya')).toEqual(['じゃ']);
    expect(convertRomajiToHiragana('zyu')).toEqual(['じゅ']);
    expect(convertRomajiToHiragana('ju')).toEqual(['じゅ']);
    expect(convertRomajiToHiragana('jyu')).toEqual(['じゅ']);
    expect(convertRomajiToHiragana('zyo')).toEqual(['じょ']);
    expect(convertRomajiToHiragana('jo')).toEqual(['じょ']);
    expect(convertRomajiToHiragana('jyo')).toEqual(['じょ']);
    expect(convertRomajiToHiragana('je')).toEqual(['じぇ']);
    expect(convertRomajiToHiragana('zye')).toEqual(['じぇ']);
    expect(convertRomajiToHiragana('jye')).toEqual(['じぇ']);

    expect(convertRomajiToHiragana('di')).toEqual(['ぢ']);
    expect(convertRomajiToHiragana('du')).toEqual(['づ']);
    expect(convertRomajiToHiragana('dya')).toEqual(['ぢゃ']);
    expect(convertRomajiToHiragana('dyu')).toEqual(['ぢゅ']);
    expect(convertRomajiToHiragana('dyo')).toEqual(['ぢょ']);
  });

  it('supports extended foreign-sound kana, small kana, and prolonged sound hyphen', () => {
    expect(convertRomajiToHiragana('thi')).toEqual(['てぃ']);
    expect(convertRomajiToHiragana('dhi')).toEqual(['でぃ']);
    expect(convertRomajiToHiragana('twu')).toEqual(['とぅ']);
    expect(convertRomajiToHiragana('dwu')).toEqual(['どぅ']);
    expect(convertRomajiToHiragana('tsa')).toEqual(['つぁ']);
    expect(convertRomajiToHiragana('tsi')).toEqual(['つぃ']);
    expect(convertRomajiToHiragana('tse')).toEqual(['つぇ']);
    expect(convertRomajiToHiragana('tso')).toEqual(['つぉ']);
    expect(convertRomajiToHiragana('fa')).toEqual(['ふぁ']);
    expect(convertRomajiToHiragana('fi')).toEqual(['ふぃ']);
    expect(convertRomajiToHiragana('fe')).toEqual(['ふぇ']);
    expect(convertRomajiToHiragana('fo')).toEqual(['ふぉ']);
    expect(convertRomajiToHiragana('va')).toEqual(['ゔぁ']);
    expect(convertRomajiToHiragana('vi')).toEqual(['ゔぃ']);
    expect(convertRomajiToHiragana('vu')).toEqual(['ゔ']);
    expect(convertRomajiToHiragana('ve')).toEqual(['ゔぇ']);
    expect(convertRomajiToHiragana('vo')).toEqual(['ゔぉ']);
    expect(convertRomajiToHiragana('wi')).toEqual(['うぃ']);
    expect(convertRomajiToHiragana('we')).toEqual(['うぇ']);
    expect(convertRomajiToHiragana('wo')).toEqual(['を']);
    expect(convertRomajiToHiragana('kwa')).toEqual(['くぁ']);
    expect(convertRomajiToHiragana('gwa')).toEqual(['ぐぁ']);

    expect(convertRomajiToHiragana('xa')).toEqual(['ぁ']);
    expect(convertRomajiToHiragana('lo')).toEqual(['ぉ']);
    expect(convertRomajiToHiragana('xtu')).toEqual(['っ']);
    expect(convertRomajiToHiragana('ltu')).toEqual(['っ']);
    expect(convertRomajiToHiragana('xtsu')).toEqual(['っ']);
    expect(convertRomajiToHiragana('ltsu')).toEqual(['っ']);
    expect(convertRomajiToHiragana('xya')).toEqual(['ゃ']);
    expect(convertRomajiToHiragana('lyo')).toEqual(['ょ']);

    expect(convertRomajiToHiragana('i-jingu')).toEqual(['いーじんぐ']);
    expect(convertRomajiToHiragana('i-zingu')).toEqual(['いーじんぐ']);
    expect(convertRomajiToHiragana('fe-do')).toEqual(['ふぇーど']);
    expect(convertRomajiToHiragana('ka-bu')).toEqual(['かーぶ']);
    expect(convertRomajiToHiragana('furi-zu')).toEqual(['ふりーず']);
  });

  it('converts sokuon (double consonants, tch) and moraic n/m accurately', () => {
    expect(convertRomajiToHiragana('tte')).toEqual(['って']);
    expect(convertRomajiToHiragana('kk')).toEqual([]);
    expect(convertRomajiToHiragana('kakko')).toEqual(['かっこ']);
    expect(convertRomajiToHiragana('ketchaku')).toEqual(['けっちゃく']);
    expect(convertRomajiToHiragana('matcha')).toEqual(['まっちゃ']);
    expect(convertRomajiToHiragana('kocchi')).toEqual(['こっち']);
    expect(convertRomajiToHiragana('hossoku')).toEqual(['ほっそく']);
    expect(convertRomajiToHiragana('kappatsu')).toEqual(['かっぱつ']);
    expect(convertRomajiToHiragana('bakku')).toEqual(['ばっく']);

    expect(convertRomajiToHiragana('nn')).toEqual(['ん']);
    expect(convertRomajiToHiragana('kann')).toEqual(['かん']);
    expect(convertRomajiToHiragana("kan'i")).toEqual(['かんい']);
    expect(convertRomajiToHiragana("sin'ya")).toEqual(['しんや']);
    expect(convertRomajiToHiragana('konnichiwa')).toEqual(['こんにちわ']);
    expect(convertRomajiToHiragana('konnichiha')).toEqual(['こんにちは']);
    expect(convertRomajiToHiragana('annai')).toEqual(['あんない']);
    expect(convertRomajiToHiragana('onngaku')).toEqual(['おんがく']);
    expect(convertRomajiToHiragana('tempo')).toEqual(['てんぽ']);
    expect(convertRomajiToHiragana('shimbun')).toEqual(['しんぶん']);
    expect(convertRomajiToHiragana('hampuku')).toEqual(['はんぷく']);
  });

  it('converts real AviUtl2 Japanese query words identically in Kunrei and Hepburn', () => {
    expect(convertRomajiToHiragana('tatie')).toEqual(['たちえ']);
    expect(convertRomajiToHiragana('tachie')).toEqual(['たちえ']);
    expect(convertRomajiToHiragana('bokasi')).toEqual(['ぼかし']);
    expect(convertRomajiToHiragana('bokashi')).toEqual(['ぼかし']);
    expect(convertRomajiToHiragana('kage')).toEqual(['かげ']);
    expect(convertRomajiToHiragana('onsei')).toEqual(['おんせい']);
    expect(convertRomajiToHiragana('hutidori')).toEqual(['ふちどり']);
    expect(convertRomajiToHiragana('fuchidori')).toEqual(['ふちどり']);
  });

  it('returns empty array for English words, non-romaji strings, and short inputs', () => {
    for (const nonRomaji of [
      '',
      'a',
      'n',
      '-',
      '--a',
      '-ka',
      'ka-',
      'blur',
      'shadow',
      'encode',
      'script',
      'discord',
      'lsmash',
      'plugin',
      'github',
      'psd',
      'ぼかし',
      '影',
      'mp4',
      'x264',
    ]) {
      expect(convertRomajiToHiragana(nonRomaji)).toEqual([]);
    }
  });
});

describe('expandSynonymTerms', () => {
  it('expands required bidirectional AviUtl2 synonym pairs without returning self', () => {
    expect(expandSynonymTerms('blur')).toEqual(expect.arrayContaining(['ぼかし', 'ぶらー']));
    expect(expandSynonymTerms('blur')).not.toContain('blur');
    expect(expandSynonymTerms('ぼかし')).toEqual(expect.arrayContaining(['blur', 'ぶらー']));
    expect(expandSynonymTerms('ブラー')).toEqual(expect.arrayContaining(['blur', 'ぼかし']));
    expect(expandSynonymTerms('ブラー')).not.toContain('ぶらー');

    expect(expandSynonymTerms('shadow')).toEqual(expect.arrayContaining(['影', 'しゃどう', 'かげ']));
    expect(expandSynonymTerms('影')).toEqual(expect.arrayContaining(['shadow', 'しゃどう', 'かげ']));
    expect(expandSynonymTerms('かげ')).toEqual(expect.arrayContaining(['shadow', '影', 'しゃどう']));

    expect(expandSynonymTerms('audio')).toEqual(expect.arrayContaining(['音声', 'おーでぃお', 'sound']));
    expect(expandSynonymTerms('音声')).toEqual(expect.arrayContaining(['audio', 'sound', 'おんせい']));

    expect(expandSynonymTerms('encode')).toEqual(expect.arrayContaining(['えんこーど', '出力', '書き出し', 'export']));
    expect(expandSynonymTerms('エンコード')).toEqual(expect.arrayContaining(['encode', '出力', '書き出し', 'export']));
    expect(expandSynonymTerms('出力')).toEqual(expect.arrayContaining(['encode', 'えんこーど', '書き出し', 'export']));

    expect(expandSynonymTerms('lw')).toEqual(expect.arrayContaining(['l-smash', 'lsmash']));
    expect(expandSynonymTerms('l-smash')).toEqual(expect.arrayContaining(['lw', 'lsmash']));
    expect(expandSynonymTerms('l smash')).toEqual(expect.arrayContaining(['lw', 'l-smash']));

    expect(expandSynonymTerms('psd')).toEqual(expect.arrayContaining(['立ち絵', 'たちえ']));
    expect(expandSynonymTerms('立ち絵')).toEqual(expect.arrayContaining(['psd', 'たちえ']));
  });

  it('expands curated AviUtl2 editing domain groups accurately', () => {
    expect(expandSynonymTerms('easing')).toContain('いーじんぐ');
    expect(expandSynonymTerms('イージング')).toContain('easing');
    expect(expandSynonymTerms('outline')).toContain('縁取り');
    expect(expandSynonymTerms('glow')).toContain('発光');
    expect(expandSynonymTerms('chromakey')).toContain('透過');
    expect(expandSynonymTerms('transition')).toContain('しーんちぇんじ');
    expect(expandSynonymTerms('drop shadow')).toContain('影');
    expect(expandSynonymTerms('h.265')).toContain('x265');
    expect(expandSynonymTerms('svt-av1')).toContain('av1');
    expect(expandSynonymTerms('unknowntermxyz')).toEqual([]);
  });
});

describe('expandSearchTermVariants', () => {
  it('chains romaji-to-hiragana conversion into synonym expansion without duplicates', () => {
    const bokasi = expandSearchTermVariants('bokasi');
    expect(bokasi.romajiHiragana).toEqual(['ぼかし']);
    expect(bokasi.synonyms).toEqual(expect.arrayContaining(['blur', 'ぶらー']));
    expect(bokasi.synonyms).not.toContain('ぼかし');
    expect(bokasi.synonyms).not.toContain('bokasi');

    const tatie = expandSearchTermVariants('tatie');
    expect(tatie.romajiHiragana).toEqual(['たちえ']);
    expect(tatie.synonyms).toEqual(expect.arrayContaining(['立ち絵', 'psd']));
    expect(tatie.synonyms).not.toContain('たちえ');

    const tachie = expandSearchTermVariants('tachie');
    expect(tachie.romajiHiragana).toEqual(['たちえ']);
    expect(tachie.synonyms).toEqual(expect.arrayContaining(['立ち絵', 'psd']));

    const kage = expandSearchTermVariants('kage');
    expect(kage.romajiHiragana).toEqual(['かげ']);
    expect(kage.synonyms).toEqual(expect.arrayContaining(['影', 'shadow', 'しゃどう']));
    expect(kage.synonyms).not.toContain('かげ');
  });

  it('returns empty romajiHiragana and direct synonyms for English or Japanese keywords', () => {
    const blur = expandSearchTermVariants('BLUR');
    expect(blur.romajiHiragana).toEqual([]);
    expect(blur.synonyms).toEqual(expect.arrayContaining(['ぼかし', 'ぶらー']));

    expect(expandSearchTermVariants('   ')).toEqual({ romajiHiragana: [], synonyms: [] });
  });
});

describe('extractPartialRomajiPrefix', () => {
  it('handles mid-vowel romaji typing for encode, bokashi, sokuon, and trailing hyphen', () => {
    expect(extractPartialRomajiPrefix('ennk')).toEqual({
      completedKana: 'えん',
      pendingConsonant: 'k',
      candidates: ['えんか', 'えんき', 'えんく', 'えんけ', 'えんこ', 'えんっ'],
    });
    expect(extractPartialRomajiPrefix('ennko-')).toEqual({
      completedKana: 'えんこー',
      pendingConsonant: '',
      candidates: ['えんこー'],
    });
    expect(extractPartialRomajiPrefix('ennko-d')).toEqual({
      completedKana: 'えんこー',
      pendingConsonant: 'd',
      candidates: ['えんこーだ', 'えんこーぢ', 'えんこーづ', 'えんこーで', 'えんこーど', 'えんこーっ'],
    });
    expect(extractPartialRomajiPrefix('bokash')).toEqual({
      completedKana: 'ぼか',
      pendingConsonant: 'sh',
      candidates: ['ぼかし'],
    });
    expect(extractPartialRomajiPrefix('katt')).toEqual({
      completedKana: 'かっ',
      pendingConsonant: 't',
      candidates: ['かった', 'かっち', 'かっつ', 'かって', 'かっと'],
    });
    expect(extractPartialRomajiPrefix('ny')).toEqual({
      completedKana: '',
      pendingConsonant: 'ny',
      candidates: ['に'],
    });
    expect(extractPartialRomajiPrefix('sh')).toEqual({
      completedKana: '',
      pendingConsonant: 'sh',
      candidates: ['し'],
    });
    expect(extractPartialRomajiPrefix('ky')).toEqual({
      completedKana: '',
      pendingConsonant: 'ky',
      candidates: ['き'],
    });
    expect(extractPartialRomajiPrefix('match')).toEqual({
      completedKana: 'まっ',
      pendingConsonant: 'ch',
      candidates: ['まっち'],
    });
    expect(extractPartialRomajiPrefix('itch')).toEqual({
      completedKana: 'いっ',
      pendingConsonant: 'ch',
      candidates: ['いっち'],
    });
    expect(extractPartialRomajiPrefix('konny')).toEqual({
      completedKana: 'こん',
      pendingConsonant: 'ny',
      candidates: ['こんに'],
    });
    expect(extractPartialRomajiPrefix('enn')).toBeNull();
    expect(extractPartialRomajiPrefix('ennko')).toBeNull();
    expect(extractPartialRomajiPrefix('ennkx')).toBeNull();
    expect(extractPartialRomajiPrefix('blur')).toBeNull();
    expect(extractPartialRomajiPrefix('script')).toBeNull();
  });
});
