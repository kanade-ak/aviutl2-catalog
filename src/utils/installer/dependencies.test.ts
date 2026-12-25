import { describe, expect, it } from 'vitest';
import type { CatalogInstallPackage } from '../catalog-schema/distribution/installSchema';
import { planInstalledSync, resolveDependencyInstallPlan } from './dependencies';

function pkg(...requires: string[]): CatalogInstallPackage {
  return {
    relations: { requires },
    installation: {
      source: { type: 'directUrl', url: 'https://example.com/file.zip' },
      installSteps: [],
      uninstallSteps: [],
    },
  };
}

const installPackages = { a: pkg('b'), b: pkg('c'), c: pkg(), other: pkg() };

describe('dependency-aware sync', () => {
  it('keeps explicitly requested updates even if visited as installed dependencies first', () => {
    for (const rootIds of [
      ['a', 'b'],
      ['b', 'a'],
    ]) {
      expect(resolveDependencyInstallPlan({ rootIds, installPackages, installedIdSet: new Set(['b']) })).toEqual({
        orderedIds: ['c', 'b', 'a'],
        missingDependencyIds: ['c'],
      });
    }
  });

  it('retains transitive dependencies even when no root needs installation', () => {
    expect(planInstalledSync(['a'], new Set(), ['a', 'b', 'c', 'other'], installPackages)).toEqual({
      toInstall: [],
      toRemove: ['other'],
    });
  });

  it('repairs a missing dependency of an unchanged package before updating another', () => {
    expect(planInstalledSync(['a', 'b'], new Set(['b']), ['a', 'b'], installPackages)).toEqual({
      toInstall: ['c', 'b'],
      toRemove: [],
    });
  });

  it('rejects incomplete graphs and cycles before any changes', () => {
    expect(() => planInstalledSync(['a'], new Set(), ['a'], { a: pkg('missing') })).toThrow('missing');
    expect(() => planInstalledSync(['a'], new Set(), ['a'], { a: pkg('b'), b: pkg('a') })).toThrow('Circular');
  });
});
