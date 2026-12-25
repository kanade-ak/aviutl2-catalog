import { describe, expect, it } from 'vitest';
import type { CatalogStorePackage } from '@/utils/catalogStore';
import { MISSING_DETECT_RESULT } from '@/utils/detectResult';
import {
  buildInitialSelectedMap,
  buildNiconiCommonsExportPackagesFromDetectedMap,
  buildNiconiCommonsExportPackagesFromSelectedItems,
  isInstalledNiconiCommonsItem,
  mergeDeselectedNiconiCommonsIds,
} from './selection';
import type { EligibleItem } from './types';

function makeStoreItem(id: string, niconiCommonsId: string, installed: boolean): CatalogStorePackage {
  return {
    id,
    legacyId: id,
    name: id,
    author: 'author',
    summary: '',
    packageType: 'plugin',
    packageRole: 'plugin',
    addedAt: '2026-01-01',
    tags: [],
    latestVersion: '1.0.0',
    latestReleaseDate: '2026-01-01',
    versions: [],
    thumbnailUrl: '',
    popularity: 0,
    trend: 0,
    niconiCommonsId,
    updatedAt: null,
    nameKey: id,
    authorKey: 'author',
    summaryKey: '',
    idKey: id,
    tagKeys: [],
    addedAtTimestamp: null,
    installed,
    detectedResult: installed ? { kind: 'detected', version: '1.0.0' } : MISSING_DETECT_RESULT,
    catalogIndex: 0,
  };
}

describe('niconi-commons selection and export consistency (C16)', () => {
  it('preserves deselected IDs that are not present in the current eligible list', () => {
    const visible: EligibleItem[] = [makeStoreItem('pkg.a', 'nc1', true) as EligibleItem];

    expect(mergeDeselectedNiconiCommonsIds(['pkg.other', 'pkg.a'], [], {})).toEqual(['pkg.a', 'pkg.other']);
    expect(mergeDeselectedNiconiCommonsIds(['pkg.other', 'pkg.a'], visible, { 'pkg.a': true })).toEqual(['pkg.other']);
    expect(mergeDeselectedNiconiCommonsIds(['pkg.other'], visible, { 'pkg.a': false })).toEqual(['pkg.a', 'pkg.other']);
  });

  it('produces identical export packages between screen selection and startup detected map without block filtering', () => {
    const items = [
      makeStoreItem('pkg.a', 'nc100', true),
      makeStoreItem('pkg.blocked', 'nc200', true),
      makeStoreItem('pkg.uninstalled', 'nc300', false),
    ];
    const deselected = ['pkg.a'];

    const eligible = items.filter(isInstalledNiconiCommonsItem);
    const selectedMap = buildInitialSelectedMap(eligible, deselected);
    const fromScreen = buildNiconiCommonsExportPackagesFromSelectedItems(eligible, selectedMap);
    const fromStartup = buildNiconiCommonsExportPackagesFromDetectedMap(
      items,
      {
        'pkg.a': { kind: 'detected', version: '1.0.0' },
        'pkg.blocked': { kind: 'detected', version: '1.0.0' },
        'pkg.uninstalled': MISSING_DETECT_RESULT,
      },
      deselected,
    );

    expect(fromScreen).toEqual([{ packageId: 'pkg.blocked', name: 'pkg.blocked', niconiCommonsId: 'nc200' }]);
    expect(fromStartup).toEqual(fromScreen);
  });
});
