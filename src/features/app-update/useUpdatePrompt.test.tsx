import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUpdatePrompt } from './useUpdatePrompt';

const mocks = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  check: vi.fn(),
  relaunch: vi.fn(),
  message: vi.fn(),
  translate: vi.fn((key: string) => key),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: mocks.isTauri }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: mocks.check }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: mocks.relaunch }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ message: mocks.message }));
vi.mock('@/utils/logging', () => ({ logError: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mocks.translate }),
}));

beforeEach(() => {
  mocks.isTauri.mockReset();
  mocks.isTauri.mockReturnValue(true);
  mocks.check.mockReset();
  mocks.relaunch.mockReset();
  mocks.message.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('useUpdatePrompt', () => {
  it('reports a manual up-to-date result', async () => {
    mocks.check.mockResolvedValue(null);
    const { result } = renderHook(() => useUpdatePrompt({ autoCheck: false }));
    await act(async () => {
      await result.current.checkNow();
    });
    expect(result.current.checkStatus).toBe('upToDate');
    expect(result.current.updateInfo).toBeNull();
  });

  it('shares concurrent manual checks', async () => {
    const deferred = Promise.withResolvers<null>();
    mocks.check.mockReturnValue(deferred.promise);
    const { result } = renderHook(() => useUpdatePrompt({ autoCheck: false }));
    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.checkNow();
      second = result.current.checkNow();
    });
    expect(mocks.check).toHaveBeenCalledTimes(1);
    await act(async () => {
      deferred.resolve(null);
      await Promise.all([first, second]);
    });
    expect(result.current.checkStatus).toBe('upToDate');
  });

  it('shares an automatic check with a manual request', async () => {
    const deferred = Promise.withResolvers<null>();
    mocks.check.mockReturnValue(deferred.promise);
    const { result } = renderHook(() => useUpdatePrompt({ autoCheckInDevelopment: true }));
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(1));
    let manual: Promise<void> = Promise.resolve();
    act(() => {
      manual = result.current.checkNow();
    });
    await act(async () => {
      deferred.resolve(null);
      await manual;
    });
    expect(mocks.check).toHaveBeenCalledTimes(1);
    expect(result.current.checkStatus).toBe('upToDate');
  });

  it('keeps update information after an install failure', async () => {
    const downloadAndInstall = vi.fn().mockRejectedValue(new Error('install failed'));
    mocks.check.mockResolvedValue({
      version: '2.0.0',
      body: 'notes',
      pubDate: '2026-01-01',
      downloadAndInstall,
    });
    const { result } = renderHook(() => useUpdatePrompt({ autoCheck: false }));
    await act(async () => {
      await result.current.checkNow();
    });
    expect(result.current.updateInfo?.version).toBe('2.0.0');
    await act(async () => {
      await result.current.confirmUpdate();
    });
    expect(result.current.updateInfo?.version).toBe('2.0.0');
    expect(result.current.updateError).toBe('updateDialog.failed');
    expect(result.current.updateBusy).toBe(false);
  });

  it('distinguishes a check failure', async () => {
    mocks.check.mockRejectedValue(new Error('network failed'));
    const { result } = renderHook(() => useUpdatePrompt({ autoCheck: false }));
    await act(async () => {
      await result.current.checkNow();
    });
    expect(result.current.checkStatus).toBe('error');
    expect(result.current.checkError).toBe('updateDialog.checkFailed');
  });

  it('reports unsupported when running outside Tauri', async () => {
    mocks.isTauri.mockReturnValue(false);
    const { result } = renderHook(() => useUpdatePrompt({ autoCheck: false }));
    await act(async () => {
      await result.current.checkNow();
    });
    expect(mocks.check).not.toHaveBeenCalled();
    expect(result.current.checkStatus).toBe('error');
    expect(result.current.checkError).toBe('updateDialog.unsupported');
  });
});
