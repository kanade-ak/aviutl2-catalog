import { describe, expect, it } from 'vitest';
import {
  collectUniqueFilesAcrossVersionEntries,
  isVersionAmbiguousDuplicate,
  resolveUniqueVersionEntry,
  resolveVersionEntryByFilePaths,
} from './version-utils';

const expandTestPaths = async (entry: { files: Array<{ path: string }> }) =>
  entry.files.map((f) => f.path.replace('{pluginsDir}', 'C:\\AviUtl2\\Plugin'));

describe('version-utils duplicate version handling', () => {
  it('resolves duplicate version entries to the newest entry without blocking official republished packages', () => {
    const conflicting = {
      latestVersion: 'v1.0.1',
      versions: [
        { version: 'v1.0.1', files: [{ path: '{pluginsDir}/a.obj2', xxh128: '1'.repeat(32) }] },
        { version: 'v1.0.1', files: [{ path: '{pluginsDir}/a.obj2', xxh128: '2'.repeat(32) }] },
      ],
    };
    const identical = {
      latestVersion: 'r3',
      versions: [
        { version: 'r3', files: [{ path: '{pluginsDir}/a.obj2', xxh128: '1'.repeat(32) }] },
        { version: 'r3', files: [{ path: '{pluginsDir}/a.obj2', xxh128: '1'.repeat(32) }] },
      ],
    };

    expect(isVersionAmbiguousDuplicate(conflicting.versions, 'v1.0.1')).toBe(true);
    expect(resolveUniqueVersionEntry(conflicting.versions, 'v1.0.1', 'pkg.conflict')?.files[0]?.xxh128).toBe(
      '2'.repeat(32),
    );
    expect(isVersionAmbiguousDuplicate(identical.versions, 'r3')).toBe(false);
    expect(resolveUniqueVersionEntry(identical.versions, 'r3', 'pkg.identical')?.version).toBe('r3');
  });

  it('disambiguates duplicate version entries only when the restored file-path set matches uniquely', async () => {
    const distinctPaths = [
      { version: '2025.11.02', files: [{ path: '{pluginsDir}/old.auf2', xxh128: '1'.repeat(32) }] },
      { version: '2025.11.02', files: [{ path: '{pluginsDir}/new.auf2', xxh128: '2'.repeat(32) }] },
    ];
    const samePathsDifferentHashes = [
      { version: 'v1.0.1', files: [{ path: '{pluginsDir}/same.obj2', xxh128: '1'.repeat(32) }] },
      { version: 'v1.0.1', files: [{ path: '{pluginsDir}/same.obj2', xxh128: '2'.repeat(32) }] },
    ];
    const matched = await resolveVersionEntryByFilePaths(
      distinctPaths,
      '2025.11.02',
      ['C:\\AviUtl2\\Plugin\\new.auf2'],
      expandTestPaths,
    );
    expect(matched?.files[0].path).toBe('{pluginsDir}/new.auf2');

    const unresolved = await resolveVersionEntryByFilePaths(
      samePathsDifferentHashes,
      'v1.0.1',
      ['C:\\AviUtl2\\Plugin\\same.obj2'],
      expandTestPaths,
    );
    expect(unresolved).toBeUndefined();
  });

  it('deduplicates candidate files across ambiguous older version entries for update backups', () => {
    const files = collectUniqueFilesAcrossVersionEntries([
      {
        version: 'r1158',
        files: [
          { path: '{pluginsDir}/L-SMASH_Works.aui2', xxh128: '1'.repeat(32) },
          { path: '{pluginsDir}/extra.dll', xxh128: '2'.repeat(32) },
        ],
      },
      {
        version: 'r1158',
        files: [
          { path: '{pluginsDir}\\l-smash_works.aui2', xxh128: '3'.repeat(32) },
          { path: '{pluginsDir}/other.dll', xxh128: '4'.repeat(32) },
        ],
      },
    ]);
    expect(files.map((f) => f.path)).toEqual([
      '{pluginsDir}/L-SMASH_Works.aui2',
      '{pluginsDir}/extra.dll',
      '{pluginsDir}/other.dll',
    ]);
  });
});
