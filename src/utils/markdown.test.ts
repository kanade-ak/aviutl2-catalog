import { describe, expect, it } from 'vitest';
import { renderMarkdown, renderMarkdownAsync } from './markdown';

describe('markdown rendering, sanitization, details, and highlighting (NEW-03, SEC-02)', () => {
  it('preserves inline HTML links/formatting and single-line <details><summary> blocks', () => {
    const html = renderMarkdown(
      '<a href="https://example.com" target="_blank">Example</a> and <b>bold</b>\n\n<details><summary>More info</summary>\n\n**inside**\n</details>',
    );
    expect(html).toContain('<a href="https://example.com" target="_blank">Example</a>');
    expect(html).toContain('<b>bold</b>');
    expect(html).toContain('<details>');
    expect(html).toContain('<summary>More info</summary>');
    expect(html).toContain('<strong>inside</strong>');
    expect(html).toContain('</details>');
  });

  it('strips XSS payloads, unsafe schemes, event handlers, and arbitrary UI overlay classes', () => {
    const html = renderMarkdown(
      '<script>alert(1)</script><img src="javascript:alert(1)" onerror="alert(1)"><a href="javascript:alert(1)">bad</a><div class="fixed inset-0">overlay</div>',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('fixed');
    expect(html).toContain('overlay');
  });

  it('preserves GitHub alert blocks with SVG icons and highlights code synchronously via renderMarkdownAsync without DOM polling', async () => {
    const alertHtml = renderMarkdown('> [!NOTE]\n> Helpful note');
    expect(alertHtml).toContain('markdown-alert-note');
    expect(alertHtml).toContain('<svg');

    const codeHtml = await renderMarkdownAsync('```lua\nlocal x = 1\n```');
    expect(codeHtml).toContain('class="shiki dark-plus"');
    expect(codeHtml).not.toContain('data-highlight-nonce');
    expect(codeHtml).toContain('local');
  });
});
