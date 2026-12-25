import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getInstalledProvenanceSync,
  loadInstalledProvenance,
  type InstalledProvenanceMap,
} from './installed-provenance';

const mocks = vi.hoisted(() => ({
  getInstalledProvenanceCmd: vi.fn(),
}));

vi.mock('./invokeIpc', () => ({
  ipc: {
    getInstalledProvenanceCmd: mocks.getInstalledProvenanceCmd,
  },
}));

beforeEach(() => {
  mocks.getInstalledProvenanceCmd.mockReset();
});

describe('installed-provenance generation guard (C08)', () => {
  it('does not let a stale failed fetch clear a newer successful provenance load', async () => {
    const first = Promise.withResolvers<InstalledProvenanceMap>();
    const second = Promise.withResolvers<InstalledProvenanceMap>();
    mocks.getInstalledProvenanceCmd.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const p1 = loadInstalledProvenance('profile-a');
    const p2 = loadInstalledProvenance('profile-b');

    second.resolve({ 'pkg.b': { sourceId: 'official', installedAtMs: 2 } });
    await p2;
    expect(getInstalledProvenanceSync('pkg.b')).toEqual({ sourceId: 'official', installedAtMs: 2 });

    first.reject(new Error('stale failure'));
    await expect(p1).rejects.toThrow('stale failure');
    expect(getInstalledProvenanceSync('pkg.b')).toEqual({ sourceId: 'official', installedAtMs: 2 });
  });

  it('clears the cached map when the latest fetch fails', async () => {
    mocks.getInstalledProvenanceCmd.mockResolvedValueOnce({ 'pkg.a': { sourceId: 'official', installedAtMs: 1 } });
    await loadInstalledProvenance('profile-a');
    expect(getInstalledProvenanceSync('pkg.a')).not.toBeNull();

    mocks.getInstalledProvenanceCmd.mockRejectedValueOnce(new Error('io error'));
    await expect(loadInstalledProvenance('profile-a')).rejects.toThrow('io error');
    expect(getInstalledProvenanceSync('pkg.a')).toBeNull();
  });
});
