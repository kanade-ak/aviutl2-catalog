import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../markdown';
import { parseRawGithubUrl } from './githubLink';

describe('resolveGithubLink with slash-containing GitHub refs (UI-02)', () => {
  it('parses branch names containing slashes when explicit githubRef is supplied', () => {
    expect(
      parseRawGithubUrl('https://raw.githubusercontent.com/owner/repo/feature/sub/docs/README.md', 'feature/sub'),
    ).toEqual({
      user: 'owner',
      repo: 'repo',
      branch: 'feature/sub',
      path: 'docs/README.md',
    });
  });

  it('resolves relative and root links accurately on branches containing slashes', () => {
    const html = renderMarkdown('[Guide](./guide.md) [License](/LICENSE) [Top](#top)', {
      baseUrl: 'https://raw.githubusercontent.com/owner/repo/feature/sub/docs/README.md',
      githubRef: 'feature/sub',
    });

    expect(html).toContain('href="https://github.com/owner/repo/blob/feature/sub/docs/guide.md"');
    expect(html).toContain('href="https://github.com/owner/repo/blob/feature/sub/LICENSE"');
    expect(html).toContain('href="#top"');
  });
});
