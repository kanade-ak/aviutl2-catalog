import { describe, expect, it } from 'vitest';
import { DEFAULT_BUG_FORM, FEEDBACK_X_HANDLE, FEEDBACK_X_URL } from './constants';
import {
  buildGitHubIssueBody,
  FEEDBACK_PACKAGE_TYPE_ORDER,
  groupAndSortInstalledPackages,
  toInstalledPackages,
  type FeedbackCatalogPackageMeta,
} from './helpers';

describe('feedback helpers', () => {
  it('exposes DM contact constants for X', () => {
    expect(FEEDBACK_X_HANDLE).toBe('@kanade_tuku');
    expect(FEEDBACK_X_URL).toBe('https://x.com/kanade_tuku');
  });

  it('orders attached installed packages from core through other matching the category filter order', () => {
    expect(FEEDBACK_PACKAGE_TYPE_ORDER).toEqual([
      'core',
      'mod',
      'input-plugin',
      'output-plugin',
      'general-plugin',
      'filter-plugin',
      'script',
      'other',
    ]);

    const catalogItems: FeedbackCatalogPackageMeta[] = [
      { id: 'pkg.other', name: 'OtherTool', packageType: 'custom' },
      { id: 'pkg.script.b', name: 'Script B', packageType: 'script' },
      { id: 'pkg.script.a', name: 'Script A', packageType: 'script' },
      { id: 'pkg.filter', name: 'Filter FX', packageType: 'filterPlugin' },
      { id: 'pkg.general', name: 'General Helper', packageType: 'generalPlugin' },
      { id: 'pkg.output', name: 'x264guiEx', packageType: 'outputPlugin' },
      { id: 'pkg.input', name: 'L-SMASH-Works', packageType: 'inputPlugin' },
      { id: 'pkg.mod', name: 'DarkMode MOD', packageType: 'mod' },
      { id: 'pkg.core', name: 'AviUtl ExEdit2', packageType: 'core' },
    ];

    const installedMap = {
      'pkg.unknown': '0.1',
      'pkg.script.b': '2.0',
      'pkg.other': '1.0',
      'pkg.filter': '1.2',
      'pkg.output': '4.12',
      'pkg.general': '1.5',
      'pkg.script.a': '1.0',
      'pkg.input': 'r1302',
      'pkg.mod': '1.1',
      'pkg.core': 'v2.1.23',
    };

    const groups = groupAndSortInstalledPackages(installedMap, catalogItems);
    expect(groups.map((g) => g.typeKey)).toEqual([
      'core',
      'mod',
      'input-plugin',
      'output-plugin',
      'general-plugin',
      'filter-plugin',
      'script',
      'other',
    ]);

    expect(groups.find((g) => g.typeKey === 'script')?.items.map((i) => i.id)).toEqual([
      'pkg.script.a',
      'pkg.script.b',
    ]);
    expect(groups.find((g) => g.typeKey === 'other')?.items.map((i) => i.id)).toEqual(['pkg.other', 'pkg.unknown']);

    const flat = toInstalledPackages(installedMap, catalogItems);
    expect(flat).toEqual([
      'pkg.core v2.1.23',
      'pkg.mod 1.1',
      'pkg.input r1302',
      'pkg.output 4.12',
      'pkg.general 1.5',
      'pkg.filter 1.2',
      'pkg.script.a 1.0',
      'pkg.script.b 2.0',
      'pkg.other 1.0',
      'pkg.unknown 0.1',
    ]);

    const body = buildGitHubIssueBody(
      { ...DEFAULT_BUG_FORM, title: 'Test', detail: 'Details', includeApp: true, includeDevice: false },
      {
        device: null,
        appVersion: '1.0.0-kanade.1',
        installedPackages: flat,
        installedPackageGroups: groups,
      },
    );
    const coreIdx = body.indexOf('- pkg.core v2.1.23');
    const modIdx = body.indexOf('- pkg.mod 1.1');
    const inputIdx = body.indexOf('- pkg.input r1302');
    const outputIdx = body.indexOf('- pkg.output 4.12');
    const generalIdx = body.indexOf('- pkg.general 1.5');
    const filterIdx = body.indexOf('- pkg.filter 1.2');
    const scriptAIdx = body.indexOf('- pkg.script.a 1.0');
    const otherIdx = body.indexOf('- pkg.other 1.0');
    expect(coreIdx).toBeGreaterThan(-1);
    expect(coreIdx).toBeLessThan(modIdx);
    expect(modIdx).toBeLessThan(inputIdx);
    expect(inputIdx).toBeLessThan(outputIdx);
    expect(outputIdx).toBeLessThan(generalIdx);
    expect(generalIdx).toBeLessThan(filterIdx);
    expect(filterIdx).toBeLessThan(scriptAIdx);
    expect(scriptAIdx).toBeLessThan(otherIdx);
  });
});
