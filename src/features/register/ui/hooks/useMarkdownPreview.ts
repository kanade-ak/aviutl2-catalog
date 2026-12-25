/**
 * Markdown プレビュー
 */
import { useDeferredValue, useEffect, useState } from 'react';
import type { RegisterMarkdownTab } from '../types';

export default function useMarkdownPreview(
  markdownText: string,
  tab: RegisterMarkdownTab,
  baseUrl = '',
  githubRef?: string,
) {
  const [previewHtml, setPreviewHtml] = useState('');
  const deferredMarkdownText = useDeferredValue(tab === 'preview' ? markdownText : '');

  useEffect(() => {
    if (tab !== 'preview') {
      setPreviewHtml('');
      return;
    }
    const text = deferredMarkdownText;
    let cancelled = false;
    let idleId: number | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (cancelled) return;
      void (async () => {
        const { renderMarkdownAsync } = await import('@/utils/markdown');
        const rendered = await renderMarkdownAsync(text, baseUrl || githubRef ? { baseUrl, githubRef } : undefined);
        if (!cancelled) {
          setPreviewHtml(rendered);
        }
      })();
    };
    // Defer rendering so typing stays responsive for long Markdown bodies.
    if (typeof requestIdleCallback === 'function') {
      idleId = requestIdleCallback(run, { timeout: 500 });
    } else {
      timeoutId = setTimeout(run, 200);
    }
    return () => {
      cancelled = true;
      if (idleId != null && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(idleId);
      }
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [tab, deferredMarkdownText, baseUrl, githubRef]);

  return previewHtml;
}
