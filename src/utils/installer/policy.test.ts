import { describe, expect, it } from 'vitest';
import { getDownloadSourceCategory, isDownloadSourceAllowed, isItemHiddenByDownloadPolicy } from './policy';

describe('download source host classification parity (POLICY-01)', () => {
  it('classifies AviUtl2 room separately from other direct URLs', () => {
    expect(
      getDownloadSourceCategory({
        type: 'directUrl',
        url: 'https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_v2.1.23_setup.exe',
      }),
    ).toBe('aviutlRoom');
    expect(getDownloadSourceCategory({ type: 'directUrl', url: 'https://example.com/archive.zip' })).toBe('directUrl');
  });

  it('classifies Google Drive download hosts consistently with Rust', () => {
    expect(getDownloadSourceCategory({ type: 'directUrl', url: 'https://drive.google.com/uc?id=123' })).toBe(
      'googleDrive',
    );
    expect(
      getDownloadSourceCategory({ type: 'directUrl', url: 'https://drive.usercontent.google.com/download?id=123' }),
    ).toBe('googleDrive');
    expect(
      getDownloadSourceCategory({
        type: 'directUrl',
        url: 'https://doc-04-2k-docs.googleusercontent.com/docs/securesc/abc',
      }),
    ).toBe('googleDrive');
  });

  it('classifies BOOTH CDN hosts consistently with Rust', () => {
    expect(getDownloadSourceCategory({ type: 'directUrl', url: 'https://booth.pm/downloadables/123' })).toBe('booth');
    expect(getDownloadSourceCategory({ type: 'directUrl', url: 'https://creator.booth.pm/items/123' })).toBe('booth');
    expect(getDownloadSourceCategory({ type: 'directUrl', url: 'https://booth.pximg.net/downloadables/abc.zip' })).toBe(
      'booth',
    );
  });

  it('controls AviUtl2 room and other direct URLs independently', () => {
    const aviutlRoomOnlyPolicy = {
      allowAviutlRoomDownloads: true,
      allowDirectUrlDownloads: false,
      allowGoogleDriveDownloads: false,
      allowBoothDownloads: false,
    };
    const otherDirectOnlyPolicy = {
      allowAviutlRoomDownloads: false,
      allowDirectUrlDownloads: true,
      allowGoogleDriveDownloads: false,
      allowBoothDownloads: false,
    };

    expect(
      isDownloadSourceAllowed(
        { type: 'directUrl', url: 'https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_v2.1.23_setup.exe' },
        aviutlRoomOnlyPolicy,
      ),
    ).toBe(true);
    expect(
      isDownloadSourceAllowed({ type: 'directUrl', url: 'https://example.com/archive.zip' }, aviutlRoomOnlyPolicy),
    ).toBe(false);

    expect(
      isDownloadSourceAllowed(
        { type: 'directUrl', url: 'https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_v2.1.23_setup.exe' },
        otherDirectOnlyPolicy,
      ),
    ).toBe(false);
    expect(
      isDownloadSourceAllowed({ type: 'directUrl', url: 'https://example.com/archive.zip' }, otherDirectOnlyPolicy),
    ).toBe(true);
  });

  it('allows Google Drive / BOOTH direct URLs when directUrl is disabled but the specific provider is enabled', () => {
    const driveOnlyPolicy = {
      allowAviutlRoomDownloads: false,
      allowDirectUrlDownloads: false,
      allowGoogleDriveDownloads: true,
      allowBoothDownloads: false,
    };
    const boothOnlyPolicy = {
      allowAviutlRoomDownloads: false,
      allowDirectUrlDownloads: false,
      allowGoogleDriveDownloads: false,
      allowBoothDownloads: true,
    };

    expect(
      isDownloadSourceAllowed(
        { type: 'directUrl', url: 'https://drive.usercontent.google.com/download?id=abc' },
        driveOnlyPolicy,
      ),
    ).toBe(true);
    expect(
      isDownloadSourceAllowed(
        { type: 'directUrl', url: 'https://booth.pximg.net/downloadables/file.zip' },
        boothOnlyPolicy,
      ),
    ).toBe(true);
    expect(
      isDownloadSourceAllowed({ type: 'directUrl', url: 'https://example.com/archive.zip' }, driveOnlyPolicy),
    ).toBe(false);
  });

  it('hides restricted packages only when hideDownloadRestrictedPackages is enabled', () => {
    const basePolicy = {
      allowAviutlRoomDownloads: true,
      allowDirectUrlDownloads: false,
      allowGoogleDriveDownloads: false,
      allowBoothDownloads: false,
    };
    const githubItem = {
      installationSource: { type: 'githubRelease' as const, owner: 'a', repo: 'b', pattern: '.*\\.zip$' },
    };
    const aviutlRoomItem = {
      installationSource: {
        type: 'directUrl' as const,
        url: 'https://spring-fragrance.mints.ne.jp/aviutl/AviUtl2_v2.1.23_setup.exe',
      },
    };
    const otherDirectItem = {
      installationSource: { type: 'directUrl' as const, url: 'https://example.com/plugin.zip' },
    };
    const boothItem = {
      installationSource: { type: 'booth' as const, url: 'https://booth.pm/ja/items/12345' },
    };
    const noInstallerItem = {};

    expect(
      isItemHiddenByDownloadPolicy(otherDirectItem, { ...basePolicy, hideDownloadRestrictedPackages: false }),
    ).toBe(false);
    expect(isItemHiddenByDownloadPolicy(githubItem, { ...basePolicy, hideDownloadRestrictedPackages: true })).toBe(
      false,
    );
    expect(isItemHiddenByDownloadPolicy(aviutlRoomItem, { ...basePolicy, hideDownloadRestrictedPackages: true })).toBe(
      false,
    );
    expect(isItemHiddenByDownloadPolicy(otherDirectItem, { ...basePolicy, hideDownloadRestrictedPackages: true })).toBe(
      true,
    );
    expect(isItemHiddenByDownloadPolicy(boothItem, { ...basePolicy, hideDownloadRestrictedPackages: true })).toBe(true);
    expect(isItemHiddenByDownloadPolicy(noInstallerItem, { ...basePolicy, hideDownloadRestrictedPackages: true })).toBe(
      false,
    );
  });
});
