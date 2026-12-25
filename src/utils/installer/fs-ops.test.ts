import { describe, expect, it } from 'vitest';
import { ensureAbsolutePath, ensurePathWithinAllowedRoots, hasUnsafePathSegments } from './fs-ops';

describe('installer path safety guards (PATH-01)', () => {
  const roots = [
    'C:\\AviUtl2',
    'C:\\AviUtl2\\data',
    'C:\\AviUtl2\\data\\Plugin',
    'C:\\AviUtl2\\data\\Script',
    'C:\\Temp\\aviutl2_tmp',
  ];

  it('detects .. traversal segments and NUL bytes', () => {
    expect(hasUnsafePathSegments('{pluginsDir}/../evil.dll')).toBe(true);
    expect(hasUnsafePathSegments('C:\\AviUtl2\\Plugin\\..\\..\\Windows\\system32')).toBe(true);
    expect(hasUnsafePathSegments('C:\\AviUtl2\\Plugin\\ok.auf2\0.txt')).toBe(true);
    expect(hasUnsafePathSegments('C:\\AviUtl2\\Plugin\\v1..2\\ok.auf2')).toBe(false);
  });

  it('rejects relative and traversal paths in ensureAbsolutePath', () => {
    expect(() => ensureAbsolutePath('relative\\file.dll', 'test')).toThrow('absolute path');
    expect(() => ensureAbsolutePath('C:\\AviUtl2\\..\\Windows\\evil.dll', 'test')).toThrow('parent traversal');
  });

  it('rejects paths outside allowed AviUtl2/temp roots and forbids deleting root itself', () => {
    expect(ensurePathWithinAllowedRoots('C:\\AviUtl2\\data\\Plugin\\a.auf2', 'copy', roots)).toBe(
      'C:\\AviUtl2\\data\\Plugin\\a.auf2',
    );
    expect(ensurePathWithinAllowedRoots('C:\\AviUtl2\\data\\Plugin', 'copy', roots)).toBe('C:\\AviUtl2\\data\\Plugin');
    expect(() =>
      ensurePathWithinAllowedRoots('C:\\AviUtl2\\data\\Plugin', 'delete', roots, { requireStrictDescendant: true }),
    ).toThrow('allowed AviUtl2');
    expect(() => ensurePathWithinAllowedRoots('C:\\Windows\\System32\\cmd.exe', 'delete', roots)).toThrow(
      'allowed AviUtl2',
    );
    expect(() => ensurePathWithinAllowedRoots('C:\\AviUtl2\\data\\Plugin\\a.auf2', 'copy', [])).toThrow(
      'no allowed AviUtl2 directories',
    );
  });
});
