import { useEffect, useState } from 'react';
import { loadMarkdown } from '@/utils/catalogClient';
import { escapeHtml } from '@/utils/escapeHtml';
import { isMarkdownFilePath, resolveMarkdownUrl } from '../../model/helpers';

interface UsePackageMarkdownParams {
  markdownSource?: string;
  baseUrl?: string;
  githubRef?: string;
  loadFailedMessage: string;
  forceInline?: boolean;
}

export default function usePackageMarkdown({
  markdownSource,
  baseUrl,
  githubRef,
  loadFailedMessage,
  forceInline = false,
}: UsePackageMarkdownParams) {
  const [html, setHtml] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const source = typeof markdownSource === 'string' ? markdownSource.trim() : '';

    if (!source) {
      setHtml('');
      setError('');
      setLoading(false);
      return;
    }

    const shouldFetchRemote = !forceInline && isMarkdownFilePath(source);
    setLoading(shouldFetchRemote);
    setError('');

    void (async () => {
      try {
        const { renderMarkdownAsync } = await import('@/utils/markdown');
        if (!shouldFetchRemote) {
          const rendered = await renderMarkdownAsync(source, baseUrl || githubRef ? { baseUrl, githubRef } : undefined);
          if (!cancelled) {
            setHtml(rendered);
            setLoading(false);
          }
          return;
        }

        const markdownText = await loadMarkdown(source, baseUrl || '');
        const resolvedBaseUrl = resolveMarkdownUrl(source, baseUrl || '');
        const rendered = await renderMarkdownAsync(markdownText, {
          baseUrl: resolvedBaseUrl,
          githubRef,
        });
        if (!cancelled) {
          setHtml(rendered);
        }
      } catch {
        if (!cancelled) {
          setHtml(escapeHtml(loadFailedMessage));
          setError(loadFailedMessage);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [baseUrl, forceInline, githubRef, loadFailedMessage, markdownSource]);

  return {
    html,
    loading,
    error,
  };
}
