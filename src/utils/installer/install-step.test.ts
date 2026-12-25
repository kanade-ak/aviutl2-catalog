import { beforeEach, describe, expect, it, vi } from 'vitest';
import { executeInstallStep } from './install-step';

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  sha256: vi.fn(),
}));

vi.mock('./download', () => ({
  downloadFileFromUrl: mocks.download,
  downloadFileFromBoothUrl: vi.fn(),
  downloadFileFromGoogleDrive: vi.fn(),
}));
vi.mock('./runtime', () => ({
  copyPattern: vi.fn(),
  ensureAbsolutePath: vi.fn(),
  expandMacros: vi.fn(),
  extractSevenZipSfx: vi.fn(),
  extractZip: vi.fn(),
  fetchGitHubURL: vi.fn(),
  runAuoSetup: vi.fn(),
}));
vi.mock('../invokeIpc', () => ({ ipc: { calcSha256Hex: mocks.sha256 } }));
vi.mock('./policy', () => ({ assertDownloadSourceAllowed: vi.fn() }));
vi.mock('../logging', () => ({ logInfo: vi.fn() }));

const stepOperation = {
  kind: 'download' as const,
  summary: 'download',
  fromPath: '',
  toPath: '',
  targetPath: '',
};

beforeEach(() => {
  mocks.download.mockReset();
  mocks.download.mockResolvedValue('C:\\tmp\\package.zip');
  mocks.sha256.mockReset();
});

describe('download SHA-256 verification', () => {
  it('accepts the expected artifact hash', async () => {
    mocks.sha256.mockResolvedValue('a'.repeat(64));
    const ctx = { tmpDir: 'C:\\tmp', downloadPath: '' };
    await executeInstallStep({
      itemId: 'author.package',
      installerSource: { type: 'directUrl', url: 'https://example.com/package.zip' },
      step: { action: 'download' },
      tmpDir: 'C:\\tmp',
      ctx,
      stepOperation,
      reportDownloadProgress: vi.fn(),
      skipDownloadPolicy: true,
      expectedSha256: 'A'.repeat(64),
    });
    expect(mocks.sha256).toHaveBeenCalledWith({ path: 'C:\\tmp\\package.zip' });
  });

  it('rejects a mismatched artifact hash', async () => {
    mocks.sha256.mockResolvedValue('b'.repeat(64));
    await expect(
      executeInstallStep({
        itemId: 'author.package',
        installerSource: { type: 'directUrl', url: 'https://example.com/package.zip' },
        step: { action: 'download' },
        tmpDir: 'C:\\tmp',
        ctx: { tmpDir: 'C:\\tmp', downloadPath: '' },
        stepOperation,
        reportDownloadProgress: vi.fn(),
        skipDownloadPolicy: true,
        expectedSha256: 'a'.repeat(64),
      }),
    ).rejects.toThrow('Download SHA-256 mismatch');
  });
});
