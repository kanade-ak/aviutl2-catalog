import { createMarkdownExit } from 'markdown-exit';
import { escapeHtml } from './escapeHtml';
import { ensureHighlighterLoaded, hasHighlightableCodeBlock, highlight } from './markdown-plugins/highlight';
import { sanitizeMarkdownHtml } from './markdown-plugins/safeHtml';
import { resolveGithubLink } from './markdown-plugins/githubLink';
import { alertBlock } from './markdown-plugins/alertBlock';
import { detailsBlock } from './markdown-plugins/detailsBlock';
import { fixImageUrl } from './markdown-plugins/fixImageUrl';
// eslint-disable-next-line import/no-unassigned-import
import 'markdown-it-github-alerts/styles/github-colors-light.css';
// eslint-disable-next-line import/no-unassigned-import
import 'markdown-it-github-alerts/styles/github-colors-dark-media.css';
// eslint-disable-next-line import/no-unassigned-import
import 'markdown-it-github-alerts/styles/github-base.css';

const md = createMarkdownExit({
  html: true,
  breaks: true,
  highlight,
});
md.use(resolveGithubLink);
md.use(alertBlock);
md.use(detailsBlock);
md.use(fixImageUrl);

export interface RenderMarkdownOptions {
  baseUrl?: string;
  githubRef?: string;
}

function normalizeBadgeParagraphs(html: string): string {
  return html.replace(/<p>([\s\S]*?)<\/p>/g, (paragraph, content) => {
    const badgeLinks = content.match(/<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>/gi) || [];
    if (badgeLinks.length === 0) return paragraph;

    const normalized = content
      .replace(/<br\s*\/?>/gi, '')
      .replace(/<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>/gi, '')
      .trim();
    if (normalized) return paragraph;

    return `<p class="markdown-badges">${badgeLinks.join('')}</p>`;
  });
}

export function renderMarkdown(markdown: string, options: RenderMarkdownOptions = {}): string {
  if (!markdown) return '';
  try {
    const rendered = md
      .render(markdown, {
        baseUrl: options.baseUrl,
        githubRef: options.githubRef,
      })
      .trim();
    return sanitizeMarkdownHtml(normalizeBadgeParagraphs(rendered));
  } catch {
    return escapeHtml(markdown).replaceAll('\n', '<br>');
  }
}

export async function renderMarkdownAsync(markdown: string, options: RenderMarkdownOptions = {}): Promise<string> {
  if (!markdown) return '';
  if (hasHighlightableCodeBlock(markdown)) {
    try {
      await ensureHighlighterLoaded();
    } catch {
      // ハイライターの読込に失敗しても通常のコードブロックとして安全に描画する
    }
  }
  return renderMarkdown(markdown, options);
}
