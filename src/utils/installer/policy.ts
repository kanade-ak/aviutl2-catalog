import { i18n } from '@/i18n';
import {
  ensureExtensionSettingsLoadedStrict,
  getAllowAviutlRoomDownloadsSync,
  getAllowBoothDownloadsSync,
  getAllowDirectUrlDownloadsSync,
  getAllowGoogleDriveDownloadsSync,
} from '../extensionSettings';
import type { InstallerSource } from './types';

export type DownloadSourceCategory = 'github' | 'aviutlRoom' | 'directUrl' | 'googleDrive' | 'booth';

function isGitHubHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'github.com' ||
    host.endsWith('.github.com') ||
    host === 'githubusercontent.com' ||
    host.endsWith('.githubusercontent.com')
  );
}

function isAviutlRoomHost(hostname: string): boolean {
  return hostname.toLowerCase() === 'spring-fragrance.mints.ne.jp';
}

function isGoogleDriveHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'drive.google.com' ||
    host === 'docs.google.com' ||
    host === 'drive.usercontent.google.com' ||
    host.endsWith('.googleusercontent.com')
  );
}

function isBoothHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'booth.pm' || host.endsWith('.booth.pm') || host === 'booth.pximg.net';
}

export function getDownloadSourceCategory(source: InstallerSource | null | undefined): DownloadSourceCategory | null {
  if (!source) return null;
  if (source.type === 'githubRelease') return 'github';
  if (source.type === 'googleDrive') return 'googleDrive';
  if (source.type === 'booth') return 'booth';
  if (source.type === 'directUrl') {
    try {
      const url = new URL(source.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'directUrl';
      if (isGitHubHost(url.hostname)) return 'github';
      if (isAviutlRoomHost(url.hostname)) return 'aviutlRoom';
      if (isGoogleDriveHost(url.hostname)) return 'googleDrive';
      if (isBoothHost(url.hostname)) return 'booth';
      return 'directUrl';
    } catch {
      return 'directUrl';
    }
  }
  return null;
}

export function isGitHubDownloadSource(source: InstallerSource | null | undefined): boolean {
  return getDownloadSourceCategory(source) === 'github';
}

export interface DownloadPolicySettings {
  allowAviutlRoomDownloads: boolean;
  allowDirectUrlDownloads: boolean;
  allowGoogleDriveDownloads: boolean;
  allowBoothDownloads: boolean;
}

export function isDownloadSourceAllowed(
  source: InstallerSource | null | undefined,
  settings: DownloadPolicySettings,
): boolean {
  const category = getDownloadSourceCategory(source);
  if (!category) return false;
  if (category === 'github') return true;
  if (category === 'aviutlRoom') return settings.allowAviutlRoomDownloads;
  if (category === 'googleDrive') return settings.allowGoogleDriveDownloads;
  if (category === 'booth') return settings.allowBoothDownloads;
  return settings.allowDirectUrlDownloads;
}

export function isItemHiddenByDownloadPolicy(
  item: { installationSource?: InstallerSource | null },
  settings: DownloadPolicySettings & { hideDownloadRestrictedPackages: boolean },
): boolean {
  if (!settings.hideDownloadRestrictedPackages) return false;
  if (!item.installationSource) return false;
  return !isDownloadSourceAllowed(item.installationSource, settings);
}

export async function assertDownloadSourceAllowed(source: InstallerSource | null | undefined): Promise<void> {
  await ensureExtensionSettingsLoadedStrict();
  if (
    isDownloadSourceAllowed(source, {
      allowAviutlRoomDownloads: getAllowAviutlRoomDownloadsSync(),
      allowDirectUrlDownloads: getAllowDirectUrlDownloadsSync(),
      allowGoogleDriveDownloads: getAllowGoogleDriveDownloadsSync(),
      allowBoothDownloads: getAllowBoothDownloadsSync(),
    })
  ) {
    return;
  }
  throw new Error(i18n.t('common:errors.downloadSourceDisabled'));
}
