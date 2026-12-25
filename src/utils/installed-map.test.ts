import { describe, expect, it, vi } from 'vitest';
import { saveInstalledSnapshot } from './installed-map';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
}));

vi.mock('./invokeIpc', () => ({
  ipc: {
    saveInstalledMapCmd: mocks.save,
  },
}));

vi.mock('./logging', () => ({
  logError: vi.fn(),
}));

describe('saveInstalledSnapshot', () => {
  it('preserves IDs absent from the current catalog and removes only detected missing IDs', async () => {
    mocks.save.mockImplementation(async ({ map }: { map: Record<string, string> }) => map);
    const previous = {
      'still-listed': '0.9',
      'absent-from-new-catalog': '2.0',
      'absent-unknown-version': '',
      'missing-from-disk': '1.0',
      'unknown-listed': '3.0',
    };
    const result = await saveInstalledSnapshot(
      {
        'still-listed': { kind: 'detected', version: '1.0' },
        'missing-from-disk': { kind: 'missing' },
        'unknown-listed': { kind: 'unknown' },
      },
      previous,
      { expectedProfileId: 'profile-a' },
    );

    expect(result).toEqual({
      'absent-from-new-catalog': '2.0',
      'absent-unknown-version': '',
      'still-listed': '1.0',
      'unknown-listed': '3.0',
    });
    expect(mocks.save).toHaveBeenCalledWith({ map: result, expectedProfileId: 'profile-a' });
  });
});
