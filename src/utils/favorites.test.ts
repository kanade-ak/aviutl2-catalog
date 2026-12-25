import { beforeEach, describe, expect, it } from 'vitest';
import { toggleFavoritePackage, useFavoritePackageIds } from './favorites';
import { act, renderHook } from '@testing-library/react';

describe('favorite packages', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists and toggles favorites', () => {
    const { result } = renderHook(() => useFavoritePackageIds());
    act(() => toggleFavoritePackage('author.package'));
    expect(result.current.has('author.package')).toBe(true);
    expect(JSON.parse(localStorage.getItem('favoritePackageIds') || '[]')).toEqual(['author.package']);
    act(() => toggleFavoritePackage('author.package'));
    expect(result.current.has('author.package')).toBe(false);
  });
});
