import { describe, expect, it } from 'vitest';
import { loadLocaleResources, namespaces } from './resources';
import { SUPPORTED_UI_LOCALES } from './uiLocale';

const sourceFiles = import.meta.glob(['/src/**/*.ts', '/src/**/*.tsx', '!/src/**/*.test.ts', '!/src/**/*.test.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return prefix ? [prefix] : [];
  }
  const out: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...flattenKeys(v, next));
    } else {
      out.push(next);
    }
  }
  return out.toSorted();
}

describe('i18n resources completeness and parity (I18N-01)', () => {
  it('maintains identical key sets across all supported locales', async () => {
    const jaResources = await loadLocaleResources('ja');
    for (const locale of SUPPORTED_UI_LOCALES) {
      if (locale === 'ja') continue;
      const target = await loadLocaleResources(locale);
      for (const ns of namespaces) {
        expect(flattenKeys(target[ns]), `Locale ${locale} namespace ${ns}`).toEqual(flattenKeys(jaResources[ns]));
      }
    }
  });

  it('defines every explicit namespace:key translation referenced in source code', async () => {
    const jaResources = await loadLocaleResources('ja');
    const knownByNamespace = new Map<string, Set<string>>();
    for (const ns of namespaces) {
      knownByNamespace.set(ns, new Set(flattenKeys(jaResources[ns])));
    }

    const nsPattern = namespaces.join('|');
    const explicitKeyRe = new RegExp(`(?:\\bt|\\bi18n\\.t)\\(\\s*['"\`](${nsPattern}):([A-Za-z0-9_.-]+)['"\`]`, 'g');
    const missing: string[] = [];

    expect(Object.keys(sourceFiles).length).toBeGreaterThan(50);
    for (const [filePath, content] of Object.entries(sourceFiles)) {
      for (const match of content.matchAll(explicitKeyRe)) {
        const ns = match[1];
        const key = match[2];
        if (!knownByNamespace.get(ns)?.has(key)) {
          missing.push(`${filePath} -> ${ns}:${key}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });
});
