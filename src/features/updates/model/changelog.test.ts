import { describe, expect, it } from 'vitest';
import { sliceRelevantChangelogMarkdownWithMeta } from './changelog';
import type { UpdatesItem } from './types';

describe('sliceRelevantChangelogMarkdownWithMeta (CHANGE-01)', () => {
  it('terminates known sections at unknown version headings so unrelated content never leaks', () => {
    const item = {
      id: 'author.pkg',
      installedVersion: '0.9.0',
      versions: [
        { version: '0.9.0', releaseDate: '2026-01-01', files: [] },
        { version: '1.0.0', releaseDate: '2026-01-10', files: [] },
        { version: '2.0.0', releaseDate: '2026-02-01', files: [] },
      ],
    } as unknown as UpdatesItem;

    const markdown = [
      '## 1.0.0 (2026-01-10)',
      '- First release note',
      '',
      '## 9.9.9 (2026-01-20)',
      '- Unrelated draft release note',
      '',
      '## 2.0.0 (2026-02-01)',
      '- Second release note',
    ].join('\n');

    const sections = sliceRelevantChangelogMarkdownWithMeta(item, markdown);
    expect(sections.map((s) => s.version)).toEqual(['1.0.0', '2.0.0']);
    expect(sections[0].markdown).toContain('First release note');
    expect(sections[0].markdown).not.toContain('9.9.9');
    expect(sections[0].markdown).not.toContain('Unrelated draft release note');
    expect(sections[1].markdown).toContain('Second release note');
  });
});
