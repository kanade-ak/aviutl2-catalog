import { invoke } from '@tauri-apps/api/core';
import * as tauriShell from '@tauri-apps/plugin-shell';

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function resolveExternalHref(rawHref: unknown): string {
  const trimmed = String(rawHref ?? '').trim();
  if (!trimmed || trimmed.startsWith('#')) return '';
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function canOpenExternalLink(rawHref: unknown): boolean {
  return resolveExternalHref(rawHref) !== '';
}

export async function openExternalLink(rawHref: unknown): Promise<void> {
  const href = resolveExternalHref(rawHref);
  if (!href) {
    throw new Error('Invalid external link URL');
  }
  const inTauri = isTauriRuntime();
  let tauriError: unknown = null;

  if (inTauri) {
    try {
      await invoke('open_external_url', { url: href });
      return;
    } catch (error: unknown) {
      tauriError = error;
      console.warn('Failed to open link via open_external_url command, trying shell plugin', error);
    }
  }

  try {
    await tauriShell.open(href);
    return;
  } catch (error: unknown) {
    tauriError = error;
    console.warn('Failed to open link via Tauri shell plugin', error);
  }

  // Tauri (WebView2) では window.open が既定ブラウザではなく別ウィンドウを開くため使用しない
  if (inTauri) {
    throw new Error(`Failed to open external link: ${href}`, tauriError ? { cause: tauriError } : undefined);
  }

  try {
    const popup = typeof window !== 'undefined' ? window.open(href, '_blank', 'noopener,noreferrer') : null;
    if (popup) {
      return;
    }
    throw new Error(`Failed to open external link: ${href}`, tauriError ? { cause: tauriError } : undefined);
  } catch (error: unknown) {
    console.warn('Failed to open external link via window.open', error);
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(`Failed to open external link: ${href}`, { cause: error });
  }
}
