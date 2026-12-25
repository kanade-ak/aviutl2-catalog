import { describe, expect, it } from 'vitest';
import { normalize } from '@/utils/text';
import type { RegisterCatalogItem } from '../../model/types';
import { partitionRegisterCatalogPackages } from './useRegisterCatalogState';

function makePkg(id: string, author: string, originalAuthor?: string): RegisterCatalogItem {
  return {
    id,
    legacyId: id,
    packageType: 'script',
    packageRole: 'plugin',
    name: id,
    author,
    originalAuthor,
    summary: '',
    tags: [],
    latestVersion: '1.0.0',
    latestReleaseDate: '2026-12-25',
    popularity: 10,
    trend: 1,
  };
}

describe('partitionRegisterCatalogPackages', () => {
  const items: RegisterCatalogItem[] = [
    makePkg('other.one', 'Alice'),
    makePkg('mine.direct', 'Kanade'),
    makePkg('mine.original', 'PortAuthor', 'ｋａｎａｄｅ'),
    makePkg('other.two', 'Bob'),
  ];

  it('returns all items unchanged when no target authors are configured', () => {
    const res = partitionRegisterCatalogPackages(items, new Set(), false);
    expect(res.targetPackages).toEqual([]);
    expect(res.otherPackages).toEqual(items);
    expect(res.filteredPackages).toEqual(items);
  });

  it('prioritizes matching author/originalAuthor packages first when showOtherPackages is true', () => {
    const targets = new Set([normalize('Kanade')]);
    const res = partitionRegisterCatalogPackages(items, targets, true);
    expect(res.targetPackages.map((p) => p.id)).toEqual(['mine.direct', 'mine.original']);
    expect(res.otherPackages.map((p) => p.id)).toEqual(['other.one', 'other.two']);
    expect(res.filteredPackages.map((p) => p.id)).toEqual(['mine.direct', 'mine.original', 'other.one', 'other.two']);
  });

  it('shows only target author/originalAuthor packages when showOtherPackages is false', () => {
    const targets = new Set([normalize('Kanade')]);
    const res = partitionRegisterCatalogPackages(items, targets, false);
    expect(res.targetPackages.map((p) => p.id)).toEqual(['mine.direct', 'mine.original']);
    expect(res.otherPackages).toEqual([]);
    expect(res.filteredPackages.map((p) => p.id)).toEqual(['mine.direct', 'mine.original']);
  });
});
