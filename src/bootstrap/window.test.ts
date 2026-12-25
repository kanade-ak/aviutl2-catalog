import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWindowMode } from './window';

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main', show: vi.fn(), setFocus: vi.fn() }),
}));

afterEach(() => {
  window.history.replaceState({}, '', '/');
});

describe('getWindowMode query parsing (UI-05)', () => {
  it('ignores substring matches inside other query parameters', () => {
    window.history.replaceState({}, '', '/?next=window=init-setup');
    expect(getWindowMode()).toBe('main');
  });

  it('returns init only when the window parameter equals init-setup', () => {
    window.history.replaceState({}, '', '/?window=init-setup');
    expect(getWindowMode()).toBe('init');
  });
});
