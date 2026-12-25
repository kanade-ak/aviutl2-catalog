import { normalize, normalizeCompact } from './text';

const ASCII_ROMAJI_INPUT_RE = /^[a-z'-]+$/;
const ASCII_LETTER_RE = /[a-z]/g;
const VOWEL_RE = /[aiueo]/;
const SOKUON_CONSONANT_RE = /[bcdfghjklmpqrstvwxz]/;

const ROMAJI_TO_HIRAGANA_TABLE: Readonly<Record<string, string>> = {
  xtsu: 'っ',
  ltsu: 'っ',

  sha: 'しゃ',
  shi: 'し',
  shu: 'しゅ',
  she: 'しぇ',
  sho: 'しょ',
  sya: 'しゃ',
  syi: 'しぃ',
  syu: 'しゅ',
  sye: 'しぇ',
  syo: 'しょ',

  chi: 'ち',
  cha: 'ちゃ',
  chu: 'ちゅ',
  che: 'ちぇ',
  cho: 'ちょ',
  tya: 'ちゃ',
  tyi: 'ちぃ',
  tyu: 'ちゅ',
  tye: 'ちぇ',
  tyo: 'ちょ',
  cya: 'ちゃ',
  cyi: 'ちぃ',
  cyu: 'ちゅ',
  cye: 'ちぇ',
  cyo: 'ちょ',

  tsu: 'つ',
  tsa: 'つぁ',
  tsi: 'つぃ',
  tse: 'つぇ',
  tso: 'つぉ',

  thi: 'てぃ',
  dhi: 'でぃ',
  twu: 'とぅ',
  dwu: 'どぅ',

  zya: 'じゃ',
  zyi: 'じぃ',
  zyu: 'じゅ',
  zye: 'じぇ',
  zyo: 'じょ',
  jya: 'じゃ',
  jyi: 'じぃ',
  jyu: 'じゅ',
  jye: 'じぇ',
  jyo: 'じょ',

  dya: 'ぢゃ',
  dyi: 'ぢぃ',
  dyu: 'ぢゅ',
  dye: 'ぢぇ',
  dyo: 'ぢょ',

  kya: 'きゃ',
  kyi: 'きぃ',
  kyu: 'きゅ',
  kye: 'きぇ',
  kyo: 'きょ',
  gya: 'ぎゃ',
  gyi: 'ぎぃ',
  gyu: 'ぎゅ',
  gye: 'ぎぇ',
  gyo: 'ぎょ',
  nya: 'にゃ',
  nyi: 'にぃ',
  nyu: 'にゅ',
  nye: 'にぇ',
  nyo: 'にょ',
  hya: 'ひゃ',
  hyi: 'ひぃ',
  hyu: 'ひゅ',
  hye: 'ひぇ',
  hyo: 'ひょ',
  bya: 'びゃ',
  byi: 'びぃ',
  byu: 'びゅ',
  bye: 'びぇ',
  byo: 'びょ',
  pya: 'ぴゃ',
  pyi: 'ぴぃ',
  pyu: 'ぴゅ',
  pye: 'ぴぇ',
  pyo: 'ぴょ',
  mya: 'みゃ',
  myi: 'みぃ',
  myu: 'みゅ',
  mye: 'みぇ',
  myo: 'みょ',
  rya: 'りゃ',
  ryi: 'りぃ',
  ryu: 'りゅ',
  rye: 'りぇ',
  ryo: 'りょ',

  fya: 'ふゃ',
  fyu: 'ふゅ',
  fyo: 'ふょ',
  vya: 'ゔゃ',
  vyu: 'ゔゅ',
  vyo: 'ゔょ',
  kwa: 'くぁ',
  gwa: 'ぐぁ',

  xtu: 'っ',
  ltu: 'っ',
  xya: 'ゃ',
  xyu: 'ゅ',
  xyo: 'ょ',
  lya: 'ゃ',
  lyu: 'ゅ',
  lyo: 'ょ',
  xwa: 'ゎ',
  lwa: 'ゎ',
  xka: 'ゕ',
  lka: 'ゕ',
  xke: 'ゖ',
  lke: 'ゖ',

  ka: 'か',
  ki: 'き',
  ku: 'く',
  ke: 'け',
  ko: 'こ',
  sa: 'さ',
  si: 'し',
  su: 'す',
  se: 'せ',
  so: 'そ',
  ta: 'た',
  ti: 'ち',
  tu: 'つ',
  te: 'て',
  to: 'と',
  na: 'な',
  ni: 'に',
  nu: 'ぬ',
  ne: 'ね',
  no: 'の',
  ha: 'は',
  hi: 'ひ',
  hu: 'ふ',
  he: 'へ',
  ho: 'ほ',
  ma: 'ま',
  mi: 'み',
  mu: 'む',
  me: 'め',
  mo: 'も',
  ya: 'や',
  yu: 'ゆ',
  yo: 'よ',
  ra: 'ら',
  ri: 'り',
  ru: 'る',
  re: 'れ',
  ro: 'ろ',
  wa: 'わ',
  wi: 'うぃ',
  we: 'うぇ',
  wo: 'を',

  ga: 'が',
  gi: 'ぎ',
  gu: 'ぐ',
  ge: 'げ',
  go: 'ご',
  za: 'ざ',
  zi: 'じ',
  zu: 'ず',
  ze: 'ぜ',
  zo: 'ぞ',
  da: 'だ',
  di: 'ぢ',
  du: 'づ',
  de: 'で',
  do: 'ど',
  ba: 'ば',
  bi: 'び',
  bu: 'ぶ',
  be: 'べ',
  bo: 'ぼ',
  pa: 'ぱ',
  pi: 'ぴ',
  pu: 'ぷ',
  pe: 'ぺ',
  po: 'ぽ',

  ja: 'じゃ',
  ji: 'じ',
  ju: 'じゅ',
  je: 'じぇ',
  jo: 'じょ',

  fa: 'ふぁ',
  fi: 'ふぃ',
  fu: 'ふ',
  fe: 'ふぇ',
  fo: 'ふぉ',

  va: 'ゔぁ',
  vi: 'ゔぃ',
  vu: 'ゔ',
  ve: 'ゔぇ',
  vo: 'ゔぉ',

  xa: 'ぁ',
  xi: 'ぃ',
  xu: 'ぅ',
  xe: 'ぇ',
  xo: 'ぉ',
  la: 'ぁ',
  li: 'ぃ',
  lu: 'ぅ',
  le: 'ぇ',
  lo: 'ぉ',

  a: 'あ',
  i: 'い',
  u: 'う',
  e: 'え',
  o: 'お',
  '-': 'ー',
};

function parseRomajiStrictly(text: string): string | null {
  let out = '';
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i];

    // 撥音 'ん': n' / nn / 子音前/末尾の n
    if (ch === 'n') {
      const next = text[i + 1];
      if (next === "'") {
        out += 'ん';
        i += 2;
        continue;
      }
      if (next === 'n') {
        const afterNext = text[i + 2];
        // konnichiwa / annai / sannen のように母音や y が続く場合は 1 文字だけ消費して次を na/ni/nya 等に譲る
        if (afterNext !== undefined && (VOWEL_RE.test(afterNext) || afterNext === 'y')) {
          out += 'ん';
          i += 1;
        } else {
          out += 'ん';
          i += 2;
        }
        continue;
      }
      if (next === undefined || (!VOWEL_RE.test(next) && next !== 'y')) {
        out += 'ん';
        i += 1;
        continue;
      }
    }

    // ヘボン式撥音: b / p の直前の m -> ん (例: tempo, shimbun, hampuku)
    if (ch === 'm') {
      const next = text[i + 1];
      if (next === 'b' || next === 'p') {
        out += 'ん';
        i += 1;
        continue;
      }
    }

    // 促音 'っ': tch -> っち 等
    if (ch === 't' && text[i + 1] === 'c' && text[i + 2] === 'h') {
      out += 'っ';
      i += 1;
      continue;
    }

    // 促音 'っ': 連続する同一子音 (n 以外/3 連続は無効扱い)
    if (i + 1 < len && ch !== 'n' && SOKUON_CONSONANT_RE.test(ch) && text[i + 1] === ch && text[i + 2] !== ch) {
      out += 'っ';
      i += 1;
      continue;
    }

    let matched = false;
    for (let size = 4; size >= 1; size -= 1) {
      if (i + size > len) continue;
      const chunk = text.slice(i, i + size);
      const kana = ROMAJI_TO_HIRAGANA_TABLE[chunk];
      if (kana !== undefined) {
        out += kana;
        i += size;
        matched = true;
        break;
      }
    }

    if (!matched) {
      return null;
    }
  }

  return out;
}

/**
 * 訓令式/ヘボン式と主要 IME 入力表記に対応したローマ字 -> ひらがな変換。
 * 全体をひらがな (と長音符 `ー`) に変換できる場合のみ候補を返し英単語などは空配列を返す。
 */
export function convertRomajiToHiragana(input: string): string[] {
  const normalized = normalize(input);
  if (!normalized || !ASCII_ROMAJI_INPUT_RE.test(normalized)) {
    return [];
  }
  if (normalized.startsWith('-') || normalized.endsWith('-') || normalized.includes('--')) {
    return [];
  }
  const letterCount = normalized.match(ASCII_LETTER_RE)?.length ?? 0;
  if (letterCount < 2) {
    return [];
  }

  const converted = parseRomajiStrictly(normalized);
  if (!converted) {
    return [];
  }

  return [converted];
}

const PENDING_CONSONANT_CANDIDATES: Readonly<Record<string, readonly string[]>> = {
  k: ['か', 'き', 'く', 'け', 'こ', 'っ'],
  ky: ['き'],
  s: ['さ', 'し', 'す', 'せ', 'そ', 'っ'],
  sh: ['し'],
  sy: ['し'],
  t: ['た', 'ち', 'つ', 'て', 'と', 'っ'],
  ts: ['つ'],
  ty: ['ち'],
  th: ['てぃ'],
  tw: ['とぅ'],
  tc: ['っち'],
  c: ['ち', 'っ'],
  ch: ['ち'],
  cy: ['ち'],
  n: ['ん', 'な', 'に', 'ぬ', 'ね', 'の'],
  ny: ['に'],
  h: ['は', 'ひ', 'ふ', 'へ', 'ほ', 'っ'],
  hy: ['ひ'],
  f: ['ふ', 'っ'],
  fy: ['ふ'],
  m: ['ま', 'み', 'む', 'め', 'も', 'ん', 'っ'],
  my: ['み'],
  y: ['や', 'ゆ', 'よ'],
  r: ['ら', 'り', 'る', 'れ', 'ろ', 'っ'],
  ry: ['り'],
  w: ['わ', 'うぃ', 'うぇ', 'を'],
  g: ['が', 'ぎ', 'ぐ', 'げ', 'ご', 'っ'],
  gy: ['ぎ'],
  gw: ['ぐぁ'],
  kw: ['くぁ'],
  z: ['ざ', 'じ', 'ず', 'ぜ', 'ぞ', 'っ'],
  zy: ['じ'],
  j: ['じ', 'っ'],
  jy: ['じ'],
  d: ['だ', 'ぢ', 'づ', 'で', 'ど', 'っ'],
  dy: ['ぢ'],
  dh: ['でぃ'],
  dw: ['どぅ'],
  b: ['ば', 'び', 'ぶ', 'べ', 'ぼ', 'っ'],
  by: ['び'],
  p: ['ぱ', 'ぴ', 'ぷ', 'ぺ', 'ぽ', 'っ'],
  py: ['ぴ'],
  v: ['ゔ', 'っ'],
  vy: ['ゔ'],
  x: ['ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ', 'っ', 'ゃ', 'ゅ', 'ょ'],
  l: ['ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ', 'っ', 'ゃ', 'ゅ', 'ょ'],
  xt: ['っ'],
  lt: ['っ'],
  xts: ['っ'],
  lts: ['っ'],
  xy: ['ゃ', 'ゅ', 'ょ'],
  ly: ['ゃ', 'ゅ', 'ょ'],
};

const SMALL_KANA_START_RE = /^[ぁぃぅぇぉっゃゅょゎゕゖ]/;

export interface PartialRomajiPrefix {
  /** 確定済みのひらがな (長音符含む) プレフィックス。例: "ennk" -> "えん", "ennko-" -> "えんこー" */
  completedKana: string;
  /** 母音待ちの末尾子音部分。末尾が "-" の場合は空文字 */
  pendingConsonant: string;
  /** 次に母音が入った際に成立し得る前方一致候補。例: "ennk" -> ["えんか","えんき","えんく","えんけ","えんこ","えんっ"] */
  candidates: string[];
}

/**
 * 母音入力途中のローマ字 (例: `ennk`, `ennko-`, `bokas`, `katt`) から
 * 確定済みひらがなプレフィックスと次候補を抽出する。
 * 確定済みのローマ字や不正な入力は `null` を返す。
 */
export function extractPartialRomajiPrefix(input: string): PartialRomajiPrefix | null {
  const normalized = normalize(input);
  if (!normalized || !ASCII_ROMAJI_INPUT_RE.test(normalized)) return null;
  if (normalized.startsWith('-') || normalized.includes('--')) return null;

  // すでに完全なローマ字として変換できる場合は partial 扱いにしない
  if (convertRomajiToHiragana(normalized).length > 0) return null;

  const letterCount = normalized.match(ASCII_LETTER_RE)?.length ?? 0;
  if (letterCount < 1) return null;

  // 末尾が長音ハイフン `-` のみで終わっているケース (例: "ennko-" -> "えんこー", "i-" -> "いー")
  if (normalized.endsWith('-')) {
    const body = normalized.slice(0, -1);
    if (!body) return null;
    const completed = parseRomajiStrictly(body);
    if (!completed || SMALL_KANA_START_RE.test(completed)) return null;
    const withLong = `${completed}ー`;
    return {
      completedKana: withLong,
      pendingConsonant: '',
      candidates: [withLong],
    };
  }

  if (letterCount < 2) return null;

  // 末尾 3 から 1 文字の長い順に母音待ち子音を切り出す (例: "ny" を "n"+"y" ではなく "ny" として解釈する)
  for (let suffixLen = 3; suffixLen >= 1; suffixLen -= 1) {
    if (normalized.length < suffixLen) continue;
    const pending = normalized.slice(-suffixLen);
    const tailCandidates = PENDING_CONSONANT_CANDIDATES[pending];
    if (!tailCandidates) continue;

    const head = normalized.slice(0, -suffixLen);
    if (head.startsWith('-')) continue;

    // 2-3 文字の拗音/外来音待ち子音のみ (例: "sh", "ch", "ky", "ny")
    if (!head) {
      const candidates = Array.from(new Set(tailCandidates.filter((tail) => !SMALL_KANA_START_RE.test(tail))));
      if (candidates.length > 0) {
        return {
          completedKana: '',
          pendingConsonant: pending,
          candidates,
        };
      }
      continue;
    }

    // 通常の確定プレフィックス + 待ち子音 (例: "enn" + "k", "ennko-" + "d", "boka" + "sh")
    const directCompleted = parseRomajiStrictly(head);
    if (directCompleted && !SMALL_KANA_START_RE.test(directCompleted)) {
      const candidates = Array.from(new Set(tailCandidates.map((tail) => `${directCompleted}${tail}`)));
      return {
        completedKana: directCompleted,
        pendingConsonant: pending,
        candidates,
      };
    }

    // 促音 (同一子音 2 連続または tch) + 待ち子音 (例: "katt" -> "ka"+"t"+"t", "match" -> "ma"+"t"+"ch")
    const isDoubleConsonantSokuon =
      SOKUON_CONSONANT_RE.test(pending[0]) &&
      pending[0] !== 'n' &&
      head.endsWith(pending[0]) &&
      !head.endsWith(`${pending[0]}${pending[0]}`);
    const isTchSokuon = pending === 'ch' && head.endsWith('t') && !head.endsWith('tt');
    if (head.length >= 2 && (isDoubleConsonantSokuon || isTchSokuon)) {
      const beforeSokuon = head.slice(0, -1);
      const sokuonBase = parseRomajiStrictly(beforeSokuon);
      if (sokuonBase && !SMALL_KANA_START_RE.test(sokuonBase)) {
        const completedKana = `${sokuonBase}っ`;
        const candidates = Array.from(
          new Set(tailCandidates.filter((tail) => tail !== 'っ').map((tail) => `${completedKana}${tail}`)),
        );
        if (candidates.length > 0) {
          return {
            completedKana,
            pendingConsonant: pending,
            candidates,
          };
        }
      }
    }
  }

  return null;
}

/**
 * AviUtl2 カタログ向け双方向シノニムグループ。
 * normalize() 後の値で索引化されるためカタカナとひらがなは同一視される。
 */
const RAW_SYNONYM_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ['blur', 'ぼかし', 'ブラー'],
  ['shadow', '影', 'シャドウ', 'ドロップシャドウ', 'dropshadow', 'かげ'],
  ['audio', '音声', 'オーディオ', 'サウンド', 'sound', 'おんせい'],
  ['encode', 'エンコード', '出力', 'しゅつりょく', '書き出し', 'かきだし', 'export', 'えんこーど'],
  ['lw', 'l-smash', 'lsmash'],
  ['psd', '立ち絵', 'たちえ'],

  ['easing', 'イージング', '緩急'],
  ['motionblur', 'モーションブラー'],
  ['text', 'テキスト', '字幕', 'じまく', 'テロップ', 'subtitle', '文字', 'もじ'],
  ['font', 'フォント', '書体', 'しょたい'],
  ['border', 'outline', '縁取り', 'ふちどり'],
  ['glow', 'グロー', '発光', 'はっこう'],
  ['fade', 'フェード'],
  ['mosaic', 'モザイク'],
  ['camera', 'カメラ'],
  ['color', '色調整', '色調', 'カラー'],
  ['aberration', '色収差', '色ずれ'],
  ['keyframe', 'キーフレーム', '中間点'],
  ['transition', 'トランジション', 'シーンチェンジ'],
  ['trackbar', 'トラックバー'],
  ['timecontrol', '時間制御'],
  ['voice', 'tts', '読み上げ', '音声合成'],
  ['lipsync', '口パク', 'くちぱく'],
  ['waveform', '波形', 'スペクトラム', 'spectrum'],
  ['music', '音楽', 'おんがく', 'bgm'],
  ['sfx', '効果音', 'こうかおん', 'soundeffect'],
  ['ui', 'theme', 'テーマ', '外観'],
  ['widget', 'ウィジェット'],
  ['shortcut', 'ショートカット'],
  ['timeline', 'タイムライン'],
  ['layer', 'レイヤー'],
  ['mask', 'マスク'],
  ['crop', 'clip', 'clipping', 'クリッピング', '切り抜き', 'きりぬき'],
  ['shader', 'シェーダー'],
  ['3d', '3dcg', '立体'],
  ['particle', 'パーティクル'],
  ['glitch', 'グリッチ'],
  ['shake', '振動', 'しんどう', '揺れ'],
  ['zoom', '拡大', 'かくだい', 'ズーム', 'リサイズ', 'resize'],
  ['rotate', 'rotation', '回転', 'かいてん'],
  ['transform', 'deform', '変形', 'へんけい'],
  ['noise', 'ノイズ'],
  ['chromakey', 'クロマキー', '透過', 'とうか', '背景透過'],
  ['gradient', 'グラデーション'],
  ['rounded', 'roundrect', '角丸', 'かどまる'],
  ['bezier', 'ベジェ', 'ベジェ曲線'],
  ['delay', 'ディレイ'],
  ['lighting', 'ライティング', '照明'],
  ['preset', 'プリセット'],
  ['backup', 'バックアップ'],
  ['input', '入力', 'にゅうりょく', '読み込み', 'import'],
  ['script', 'スクリプト'],
  ['plugin', 'プラグイン'],
  ['filter', 'フィルタ', 'フィルター'],
  ['effect', 'エフェクト'],
  ['motion', 'モーション', '動き'],
  ['animation', 'アニメーション'],
  ['image', '画像', 'がぞう'],
  ['video', 'movie', '動画', 'どうが'],
  ['background', '背景', 'はいけい'],
  ['search', '検索', 'けんさく'],
  ['alias', 'エイリアス'],
  ['framebuffer', 'フレームバッファ'],
  ['halftone', 'ハーフトーン', 'ドット'],
  ['customobject', 'カスタムオブジェクト'],
  ['utility', 'ツール', 'tool', '便利ツール'],
  ['language', '言語', 'げんご', '言語ファイル'],
  ['tracking', 'トラッキング'],
  ['stabilize', '手ブレ補正', '手ぶれ補正'],
  ['upscale', 'アップスケーリング', '超解像'],
  ['lens', 'レンズ'],
  ['glass', 'ガラス'],
  ['wave', 'ウェーブ', '波'],
  ['shape', '図形', 'ずけい'],
  ['layout', 'レイアウト', '配置'],
  ['ripple', 'リップル削除'],
  ['h264', 'x264', 'avc'],
  ['h265', 'x265', 'hevc'],
  ['av1', 'svtav1', 'svt-av1'],
];

const SYNONYM_INDEX: ReadonlyMap<string, ReadonlyArray<string>> = (() => {
  const index = new Map<string, Set<string>>();

  const addGroupMembers = (key: string, members: string[]): void => {
    if (!key) return;
    let bucket = index.get(key);
    if (!bucket) {
      bucket = new Set<string>();
      index.set(key, bucket);
    }
    for (const member of members) {
      bucket.add(member);
    }
  };

  for (const rawGroup of RAW_SYNONYM_GROUPS) {
    const normalizedMembers: string[] = [];
    const seen = new Set<string>();
    for (const term of rawGroup) {
      const norm = normalize(term);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        normalizedMembers.push(norm);
      }
    }

    for (const member of normalizedMembers) {
      addGroupMembers(member, normalizedMembers);
      const compact = normalizeCompact(member);
      if (compact && compact !== member) {
        addGroupMembers(compact, normalizedMembers);
      }
    }
  }

  const frozen = new Map<string, ReadonlyArray<string>>();
  for (const [key, set] of index.entries()) {
    frozen.set(key, Array.from(set));
  }
  return frozen;
})();

/** 正規化完全一致/コンパクト完全一致キーから入力語自身を除いた重複なしシノニム候補を返す */
export function expandSynonymTerms(input: string): string[] {
  const normalized = normalize(input);
  if (!normalized) return [];

  const compact = normalizeCompact(normalized);
  const candidates = new Set<string>();

  const direct = SYNONYM_INDEX.get(normalized);
  if (direct) {
    for (const term of direct) {
      if (term !== normalized) candidates.add(term);
    }
  }

  if (compact && compact !== normalized) {
    const compactHit = SYNONYM_INDEX.get(compact);
    if (compactHit) {
      for (const term of compactHit) {
        if (term !== normalized) candidates.add(term);
      }
    }
  }

  return Array.from(candidates);
}

export interface ExpandedSearchVariants {
  romajiHiragana: string[];
  synonyms: string[];
}

/** 検索語からローマ字->ひらがな候補とシノニム候補を展開する。変換後のかな起点のシノニムも含む */
export function expandSearchTermVariants(rawOrNormalizedTerm: string): ExpandedSearchVariants {
  const normalized = normalize(rawOrNormalizedTerm);
  if (!normalized) {
    return { romajiHiragana: [], synonyms: [] };
  }

  const romajiHiragana = convertRomajiToHiragana(normalized);
  const excluded = new Set<string>([normalized, ...romajiHiragana]);
  const synonymSet = new Set<string>();

  for (const term of expandSynonymTerms(normalized)) {
    if (!excluded.has(term)) {
      synonymSet.add(term);
    }
  }

  for (const kana of romajiHiragana) {
    for (const term of expandSynonymTerms(kana)) {
      if (!excluded.has(term)) {
        synonymSet.add(term);
      }
    }
  }

  return {
    romajiHiragana,
    synonyms: Array.from(synonymSet),
  };
}
