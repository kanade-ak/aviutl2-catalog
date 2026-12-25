import { describe, expect, it } from 'vitest';
import { resolveUniqueVersionEntry } from './installer/version-utils';
import { adaptLegacyCatalogIndex, validateLegacyCatalogIndex } from './legacyCatalogAdapter';

function validEntry(id = 'author.package') {
  return {
    id,
    name: 'Package',
    author: 'Author',
    type: '汎用プラグイン',
    summary: 'Summary',
    description: './md/author.package.md',
    repoURL: 'https://github.com/author/package',
    version: [
      {
        version: '1.0.0',
        release_date: '2026-01-01',
        file: [{ path: '{pluginsDir}/test.auf2', XXH3_128: '0'.repeat(32) }],
      },
    ],
  };
}

describe('validateLegacyCatalogIndex', () => {
  it('accepts and normalizes a valid V1 catalog', () => {
    const payload = [validEntry()];
    expect(() => validateLegacyCatalogIndex(payload)).not.toThrow();
    const bundle = adaptLegacyCatalogIndex(payload);
    expect(bundle.list.packages[0]?.id).toBe('author.package');
    expect(bundle.versions.packages['author.package']?.versions[0]?.version).toBe('1.0.0');
  });

  it('rejects duplicate package IDs', () => {
    expect(() => validateLegacyCatalogIndex([validEntry(), validEntry()])).toThrow('Duplicate catalog package ID');
  });

  it('rejects a version with a missing file hash', () => {
    const entry = validEntry();
    entry.version[0].file = [{ path: '{pluginsDir}/test.auf2' } as { path: string; XXH3_128: string }];
    expect(() => validateLegacyCatalogIndex([entry])).toThrow('path and hash are required');
  });

  it('rejects a V2 manifest object', () => {
    expect(() => validateLegacyCatalogIndex({ schemaVersion: 1, paths: {} })).toThrow('V1 index.json array');
  });

  it('resolves duplicate version entries to the newest entry without throwing', () => {
    const entry = validEntry();
    const other = structuredClone(entry.version[0]);
    other.file[0].XXH3_128 = '1'.repeat(32);
    entry.version.push(other);
    expect(() => validateLegacyCatalogIndex([entry])).not.toThrow();
    const bundle = adaptLegacyCatalogIndex([entry]);
    const versions = bundle.versions.packages['author.package']?.versions ?? [];
    expect(versions).toHaveLength(2);
    expect(resolveUniqueVersionEntry(versions, '1.0.0', 'author.package')?.files[0]?.xxh128).toBe('1'.repeat(32));
  });

  it('rejects impossible calendar release dates instead of substituting 2025-01-01 (DATA-01)', () => {
    const entry = validEntry();
    entry.version[0].release_date = '2026-02-31';
    expect(() => validateLegacyCatalogIndex([entry])).toThrow('Invalid release_date for author.package@1.0.0');
    expect(() => adaptLegacyCatalogIndex([entry])).toThrow('Invalid release_date for author.package@1.0.0');
  });

  it('rejects non-string installer run args instead of silently dropping them (DATA-01)', () => {
    const entry = {
      ...validEntry(),
      installer: {
        source: { direct: 'https://example.com/setup.exe' },
        install: [{ action: 'run', path: '{tmp}/setup.exe', args: ['/S', 123] }],
        uninstall: [],
      },
    };
    expect(() => validateLegacyCatalogIndex([entry])).toThrow('installer.install[0].args for author.package');
    expect(() => adaptLegacyCatalogIndex([entry])).toThrow('installer.install[0].args for author.package');
  });
});
