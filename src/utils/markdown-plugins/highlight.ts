import { createBundledHighlighter } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { escapeHtml } from '../escapeHtml';

const HIGHLIGHT_THEME = 'dark-plus';

type HighlightLanguage = 'json' | 'jsonc' | 'lua' | 'markdown' | 'powershell' | 'toml';

const supportedLanguageAliases: Record<string, HighlightLanguage> = {
  json: 'json',
  jsonc: 'jsonc',
  lua: 'lua',
  markdown: 'markdown',
  md: 'markdown',
  powershell: 'powershell',
  ps: 'powershell',
  ps1: 'powershell',
  toml: 'toml',
};

const FENCED_CODE_LANG_RE = /(?:^|\n)[ \t>*-]*(?:`{3,}|~{3,})[ \t]*([^\s`~]+)/g;

const createHighlighter = createBundledHighlighter<HighlightLanguage, typeof HIGHLIGHT_THEME>({
  langs: {
    json: () => import('shiki/dist/langs/json.mjs'),
    jsonc: () => import('shiki/dist/langs/jsonc.mjs'),
    lua: () => import('shiki/dist/langs/lua.mjs'),
    markdown: () => import('shiki/dist/langs/markdown.mjs'),
    powershell: () => import('shiki/dist/langs/powershell.mjs'),
    toml: () => import('shiki/dist/langs/toml.mjs'),
  },
  themes: {
    [HIGHLIGHT_THEME]: () => import('shiki/dist/themes/dark-plus.mjs'),
  },
  engine: () => createJavaScriptRegexEngine(),
});

type BundledHighlighter = Awaited<ReturnType<typeof createHighlighter>>;

let highlighterPromise: Promise<BundledHighlighter> | null = null;
let resolvedHighlighter: BundledHighlighter | null = null;

function normalizeLanguage(lang: string): HighlightLanguage | null {
  const normalized = lang.trim().toLowerCase();
  return supportedLanguageAliases[normalized] ?? null;
}

export function hasHighlightableCodeBlock(markdown: string): boolean {
  FENCED_CODE_LANG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FENCED_CODE_LANG_RE.exec(markdown)) !== null) {
    if (normalizeLanguage(match[1])) {
      return true;
    }
  }
  return false;
}

export async function ensureHighlighterLoaded(): Promise<void> {
  if (resolvedHighlighter) return;
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      langs: ['json', 'jsonc', 'lua', 'markdown', 'powershell', 'toml'],
      themes: [HIGHLIGHT_THEME],
    })
      .then((instance) => {
        resolvedHighlighter = instance;
        return instance;
      })
      .catch((error) => {
        highlighterPromise = null;
        throw error;
      });
  }
  await highlighterPromise;
}

export function highlight(code: string, lang: string): string {
  const normalizedLang = normalizeLanguage(lang);
  if (normalizedLang && resolvedHighlighter) {
    try {
      return resolvedHighlighter.codeToHtml(code, { lang: normalizedLang, theme: HIGHLIGHT_THEME });
    } catch {}
  }
  const trimmedLang = lang.trim();
  const langClass = trimmedLang ? ` class="language-${escapeHtml(trimmedLang)}"` : '';
  return `<pre><code${langClass}>${escapeHtml(code)}</code></pre>`;
}
