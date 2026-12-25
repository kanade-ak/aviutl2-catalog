import { describe, expect, it } from 'vitest';
import {
  mapNormalizedRangeToOriginal,
  normalize,
  normalizeCompact,
  normalizeCompactWithMap,
  normalizeWithMap,
} from './text';

describe('Unicode NFKC normalization and compact key with indexMap', () => {
  it('normalizes full-width ASCII, half-width katakana with voiced marks, ligatures, and NFD dakuten accurately', () => {
    const halfwidth = 'ﾃｽﾄｶﾞｿﾞｳﾊﾟｯｸ';
    const mappedHalf = normalizeWithMap(halfwidth);
    expect(mappedHalf.normalizedText).toBe('てすとがぞうぱっく');
    const gaIdx = mappedHalf.normalizedText.indexOf('がぞう');
    const gaOrig = mapNormalizedRangeToOriginal(mappedHalf, gaIdx, gaIdx + 3);
    expect(gaOrig).not.toBeNull();
    expect(halfwidth.slice(gaOrig![0], gaOrig![1])).toBe('ｶﾞｿﾞｳ');

    const ligature = 'Proﬁle 10㌔';
    const mappedLig = normalizeWithMap(ligature);
    expect(mappedLig.normalizedText).toBe('profile 10きろ');
    const fiStart = mappedLig.normalizedText.indexOf('fi');
    const fiOrig = mapNormalizedRangeToOriginal(mappedLig, fiStart, fiStart + 2);
    expect(ligature.slice(fiOrig![0], fiOrig![1])).toBe('ﬁ');
    const kiroStart = mappedLig.normalizedText.indexOf('きろ');
    const kiroOrig = mapNormalizedRangeToOriginal(mappedLig, kiroStart, kiroStart + 2);
    expect(ligature.slice(kiroOrig![0], kiroOrig![1])).toBe('㌔');

    const nfd = 'ほ\u3099かし';
    const mappedNfd = normalizeWithMap(nfd);
    expect(mappedNfd.normalizedText).toBe('ぼかし');
    const bokaOrig = mapNormalizedRangeToOriginal(mappedNfd, 0, 3);
    expect(nfd.slice(bokaOrig![0], bokaOrig![1])).toBe('ほ\u3099かし');

    expect(normalize('ｳﾞｫｲｽｲｰｼﾞﾝｸﾞ')).toBe('ゔぉいすいーじんぐ');
    expect(normalize('①ＡＢＣ　ﾃｽﾄ')).toBe('1abc てすと');
  });

  it('builds symbol/delimiter-stripped compact keys with exact indexMap into original text', () => {
    const lsmash = 'L-SMASH Works';
    const lsmashCompact = normalizeCompactWithMap(lsmash);
    expect(lsmashCompact.normalizedText).toBe('lsmashworks');
    const lsmashIdx = lsmashCompact.normalizedText.indexOf('lsmash');
    const lsmashOrig = mapNormalizedRangeToOriginal(lsmashCompact, lsmashIdx, lsmashIdx + 'lsmash'.length);
    expect(lsmash.slice(lsmashOrig![0], lsmashOrig![1])).toBe('L-SMASH');

    const smashIdx = lsmashCompact.normalizedText.indexOf('smash');
    const smashOrig = mapNormalizedRangeToOriginal(lsmashCompact, smashIdx, smashIdx + 'smash'.length);
    expect(lsmash.slice(smashOrig![0], smashOrig![1])).toBe('SMASH');

    const discord = 'AviUtl2_Discord_RPC';
    const discordCompact = normalizeCompactWithMap(discord);
    expect(discordCompact.normalizedText).toBe('aviutl2discordrpc');
    const rpcIdx = discordCompact.normalizedText.indexOf('discordrpc');
    const rpcOrig = mapNormalizedRangeToOriginal(discordCompact, rpcIdx, rpcIdx + 'discordrpc'.length);
    expect(discord.slice(rpcOrig![0], rpcOrig![1])).toBe('Discord_RPC');

    expect(normalizeCompact('イージング・スクリプト (v2.0)')).toBe('いーじんぐすくりぷとv20');
  });
});
