import { describe, expect, it } from 'vitest';
import { normalizeInstalledImportEnvelope } from './helpers';

describe('installed import envelope', () => {
  it('preserves package versions and source metadata', () => {
    expect(
      normalizeInstalledImportEnvelope({
        formatVersion: 2,
        sourceId: 'github:owner/repo@main#abc',
        packages: { 'author.package': '1.2.3' },
      }),
    ).toEqual({
      map: { 'author.package': '1.2.3' },
      sourceId: 'github:owner/repo@main#abc',
    });
  });

  it('continues to accept legacy ID arrays', () => {
    expect(normalizeInstalledImportEnvelope(['author.package'])).toEqual({
      map: { 'author.package': '' },
      sourceId: '',
    });
  });
});
