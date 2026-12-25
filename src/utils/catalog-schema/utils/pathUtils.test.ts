import { describe, expect, it } from 'vitest';
import { isWindowsAbsolutePath, normalizeLocalPathSegments, resolvePathOrUrl } from './pathUtils';

describe('pathUtils UNC and absolute path resolution (PATH-02)', () => {
  it('recognizes drive and UNC paths as Windows absolute paths', () => {
    expect(isWindowsAbsolutePath('C:\\catalog\\index.json')).toBe(true);
    expect(isWindowsAbsolutePath('D:/catalog/index.json')).toBe(true);
    expect(isWindowsAbsolutePath('\\\\server\\share\\README.md')).toBe(true);
    expect(isWindowsAbsolutePath('relative\\README.md')).toBe(false);
  });

  it('keeps UNC and rooted local paths intact instead of joining onto base', () => {
    expect(resolvePathOrUrl('C:\\catalog', '\\\\server\\share\\README.md')).toBe('\\\\server\\share\\README.md');
    expect(resolvePathOrUrl('C:\\catalog', '//server/share/README.md')).toBe('//server/share/README.md');
    expect(resolvePathOrUrl('/catalog', '/abs/README.md')).toBe('/abs/README.md');
    expect(resolvePathOrUrl('C:\\catalog', 'md/pkg.md')).toBe('C:\\catalog\\md\\pkg.md');
  });

  it('normalizes UNC paths without dropping their leading separators', () => {
    expect(normalizeLocalPathSegments('\\\\server\\share\\folder\\index.json')).toBe(
      '\\\\server\\share\\folder\\index.json',
    );
    expect(normalizeLocalPathSegments('//server/share/folder/../index.json')).toBe('\\\\server\\share\\index.json');
    expect(normalizeLocalPathSegments('//server/share/..')).toBe('\\\\server\\share');
  });

  it('continues resolving root-relative paths against HTTPS URLs', () => {
    expect(resolvePathOrUrl('https://example.com/a/b/index.json', '/docs/readme.md')).toBe(
      'https://example.com/docs/readme.md',
    );
  });
});
