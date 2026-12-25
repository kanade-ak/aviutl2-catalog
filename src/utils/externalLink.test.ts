import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openExternalLink } from './externalLink';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  shellOpen: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke,
}));

vi.mock('@tauri-apps/plugin-shell', () => ({
  open: mocks.shellOpen,
}));

const originalWindowOpen = window.open;

function clearTauriInternals() {
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
}

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.shellOpen.mockReset();
  clearTauriInternals();
});

afterEach(() => {
  window.open = originalWindowOpen;
  clearTauriInternals();
});

describe('openExternalLink failure propagation (LINK-01)', () => {
  it('rejects invalid URLs', async () => {
    await expect(openExternalLink('javascript:alert(1)')).rejects.toThrow('Invalid external link URL');
  });

  it('opens external URLs via native open_external_url command in Tauri runtime', async () => {
    Reflect.set(window, '__TAURI_INTERNALS__', {});
    mocks.invoke.mockResolvedValueOnce(undefined);

    await expect(openExternalLink('https://github.com/kanade-ak/aviutl2-catalog')).resolves.toBeUndefined();
    expect(mocks.invoke).toHaveBeenCalledWith('open_external_url', {
      url: 'https://github.com/kanade-ak/aviutl2-catalog',
    });
    expect(mocks.shellOpen).not.toHaveBeenCalled();
  });

  it('does not fall back to window.open popup inside Tauri runtime when native open fails', async () => {
    Reflect.set(window, '__TAURI_INTERNALS__', {});
    mocks.invoke.mockRejectedValueOnce(new Error('native open failed'));
    mocks.shellOpen.mockRejectedValueOnce(new Error('shell unavailable'));
    const windowOpenSpy = vi.fn(() => ({}) as Window);
    window.open = windowOpenSpy;

    await expect(openExternalLink('https://github.com/kanade-ak/aviutl2-catalog')).rejects.toThrow(
      'Failed to open external link',
    );
    expect(windowOpenSpy).not.toHaveBeenCalled();
  });

  it('rejects when Tauri shell fails and window.open returns null (popup blocked)', async () => {
    mocks.shellOpen.mockRejectedValueOnce(new Error('shell unavailable'));
    window.open = vi.fn(() => null);

    await expect(openExternalLink('https://github.com/kanade-ak/aviutl2-catalog')).rejects.toThrow(
      'Failed to open external link',
    );
  });

  it('resolves when fallback window.open succeeds', async () => {
    mocks.shellOpen.mockRejectedValueOnce(new Error('shell unavailable'));
    window.open = vi.fn(() => ({}) as Window);

    await expect(openExternalLink('https://github.com/kanade-ak/aviutl2-catalog')).resolves.toBeUndefined();
  });
});
