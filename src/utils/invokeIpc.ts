import * as tauriCore from '@tauri-apps/api/core';
import type { DeviceInfo } from './diagnostics/types';
import type { DetectResultMap } from './detectResult';
import type { JapaneseReadingEntry } from './japaneseReading';
import type { ShortcutKeyBinding } from './shortcutKeys';
import type {
  Zone,
  ZoneHotkeyStatus,
  ZoneInstalledAppInfo,
  ZoneRunningWindowInfo,
  ZoneStateView,
  ZoneWorkspace,
} from '@/features/custom-launch/model/types';

type CommandSpec<Args = void, Result = unknown> = {
  args: Args;
  result: Result;
};

type InvokeIpcMap = {
  logCmd: CommandSpec<{ level: string; msg: string }, void>;
  collectDeviceInfo: CommandSpec<void, DeviceInfo>;
  writeNiconiCommonsIds: CommandSpec<{ payload: unknown; expectedProfileId?: string }, void>;
  resolveJapaneseReadings: CommandSpec<{ texts: string[] }, Record<string, JapaneseReadingEntry>>;
  getInstalledMapCmd: CommandSpec<{ expectedProfileId?: string } | void, unknown>;
  saveInstalledMapCmd: CommandSpec<{ map: Record<string, string>; expectedProfileId?: string }, Record<string, string>>;
  addInstalledIdCmd: CommandSpec<
    { id: string; version: string; sourceId?: string; expectedProfileId?: string },
    Record<string, string>
  >;
  removeInstalledIdCmd: CommandSpec<{ id: string; expectedProfileId?: string }, Record<string, string>>;
  getInstalledProvenanceCmd: CommandSpec<
    { expectedProfileId?: string } | void,
    Record<string, { sourceId: string; installedAtMs: number }>
  >;
  detectVersionsMap: CommandSpec<
    { items: unknown[]; bypassCache?: boolean; expectedProfileId?: string },
    DetectResultMap | null
  >;
  downloadFileToPath: CommandSpec<{ url: string; destPath: string; taskId: string; skipPolicy?: boolean }, string>;
  driveDownloadToFile: CommandSpec<{ fileId: string; destPath: string; skipPolicy?: boolean }, string>;
  ensureBoothAuthWindow: CommandSpec<{ forceReauth?: boolean } | void, void>;
  closeBoothAuthWindow: CommandSpec<void, void>;
  downloadFileToPathBooth: CommandSpec<
    { url: string; destPath: string; taskId: string; sessionWindowLabel: string; skipPolicy?: boolean },
    string
  >;
  runInstallerExecutable: CommandSpec<
    { exePath: string; args: string[]; elevate: boolean; overrideLangDir?: string; skipManifest?: boolean },
    void
  >;
  runAuoSetup: CommandSpec<{ exePath: string; overrideAviutl2Root?: string }, number>;
  extractZip: CommandSpec<{ zipPath: string; destPath: string }, void>;
  listZipEntries: CommandSpec<{ zipPath: string }, string[]>;
  inspectZipPackage: CommandSpec<{ zipPath: string }, ZipPackageEntryInfo[]>;
  inspectPackageFile: CommandSpec<{ filePath: string }, InspectedPackageFile>;
  inspectPackageUrl: CommandSpec<{ url: string }, InspectedPackageFile>;
  extract7zSfx: CommandSpec<{ sfxPath: string; destPath: string }, void>;
  copyItemJs: CommandSpec<{ srcStr: string; dstStr: string }, unknown>;
  getAppDirs: CommandSpec<
    void,
    {
      aviutl2_data?: string;
      aviutl2_root?: string;
      plugin_dir?: string;
      script_dir?: string;
    }
  >;
  getUiLocale: CommandSpec<void, string>;
  openDirectory: CommandSpec<{ path: string }, void>;
  isAviutlRunning: CommandSpec<void, boolean>;
  launchAviutl2: CommandSpec<void, void>;
  defaultAviutl2Root: CommandSpec<void, string | null>;
  resolveAviutl2Root: CommandSpec<{ raw: string }, string | null>;
  hasAviutl2PortableDataDir: CommandSpec<{ root: string }, boolean>;
  updateSettings: CommandSpec<
    {
      aviutl2Root: string;
      isPortableMode: boolean;
      theme: string;
      locale: string;
      packageStateOptOut: boolean;
      localModeEnabled: boolean;
      localManifestPath: string;
      catalogSourceKind: 'official' | 'github' | 'local';
      catalogRepository: string;
      catalogRef: string;
      catalogLocalIndexPath: string;
      catalogIndexUrl: string;
      catalogCommitSha: string;
      operationLockToken?: string;
      initSetupCompleted?: boolean;
    },
    void
  >;
  setPackageUpdatePaused: CommandSpec<{ packageId: string; paused: boolean }, string[]>;
  dismissDeprecatedPackageNotice: CommandSpec<{ packageIds: string[] }, string[]>;
  completeInitialSetup: CommandSpec<void, void>;
  calcXxh3Hex: CommandSpec<{ path: string }, string>;
  calcSha256Hex: CommandSpec<{ path: string }, string>;
  hashMacroPaths: CommandSpec<{ paths: string[] }, Record<string, string | null>>;
  submitCatalogPrViaGh: CommandSpec<
    {
      request: {
        repo: string;
        baseBranch?: string;
        title: string;
        body: string;
        branchPrefix?: string;
        labels: string[];
        files: Array<{ path: string; contentBase64: string }>;
      };
    },
    { pr_url: string; message: string }
  >;
  updateExtensionSettings: CommandSpec<
    {
      allowAviutlRoomDownloads: boolean;
      allowDirectUrlDownloads: boolean;
      allowGoogleDriveDownloads: boolean;
      allowBoothDownloads: boolean;
      hideDownloadRestrictedPackages: boolean;
      maxExtractSizeMb: number;
      maxDownloadSizeMb: number;
      blockedPackageIds: string[];
      blockedAuthors: string[];
      backupMode: boolean;
      backupDir: string;
      registerTagSuggestionsPosition: 'top' | 'bottom';
      registerShowPendingPreviewInHome: boolean;
      registerTargetAuthors: string[];
      registerShowOtherPackages: boolean;
      useClassicPackageCard: boolean;
      showSearchOperatorSuggestions: boolean;
      confirmDeepLinkInstall?: boolean;
    },
    {
      allowAviutlRoomDownloads: boolean;
      allowDirectUrlDownloads: boolean;
      allowGoogleDriveDownloads: boolean;
      allowBoothDownloads: boolean;
      hideDownloadRestrictedPackages: boolean;
      maxExtractSizeMb: number;
      maxDownloadSizeMb: number;
      blockedPackageIds: string[];
      blockedAuthors: string[];
      backupMode: boolean;
      backupDir: string;
      registerTagSuggestionsPosition: string;
      registerShowPendingPreviewInHome: boolean;
      registerTargetAuthors: string[];
      registerShowOtherPackages: boolean;
      useClassicPackageCard: boolean;
      showSearchOperatorSuggestions: boolean;
      confirmDeepLinkInstall: boolean;
    }
  >;
  getAviutl2Profiles: CommandSpec<void, Aviutl2ProfilesPayload>;
  addAviutl2Profile: CommandSpec<
    { name: string; aviutl2Root: string; isPortableMode: boolean },
    Aviutl2ProfilesPayload
  >;
  updateAviutl2Profile: CommandSpec<
    { id: string; name: string; aviutl2Root: string; isPortableMode: boolean },
    Aviutl2ProfilesPayload
  >;
  removeAviutl2Profile: CommandSpec<{ id: string }, Aviutl2ProfilesPayload>;
  setActiveAviutl2Profile: CommandSpec<{ id: string }, Aviutl2ProfilesPayload>;
  beginPackageOperationLock: CommandSpec<void, { token: string; profileId: string }>;
  endPackageOperationLock: CommandSpec<{ token: string }, void>;
  updateSidebarVisibility: CommandSpec<{ hiddenItems: string[] }, string[]>;
  updateCustomShortcuts: CommandSpec<{ shortcuts: CustomShortcutRecord[] }, CustomShortcutRecord[]>;
  importCustomShortcutIcon: CommandSpec<{ sourcePath: string }, string>;
  launchCustomShortcut: CommandSpec<{ target: string; args: string[]; workingDir: string }, void>;
  openIconPickerWindow: CommandSpec<void, void>;
  setWindowBackgroundColor: CommandSpec<{ theme: string }, void>;
  updateSidebarShortcutOverrides: CommandSpec<
    { overrides: Record<string, ShortcutKeyBinding> },
    Record<string, ShortcutKeyBinding>
  >;
  updateSidebarOrder: CommandSpec<{ order: string[] }, string[]>;
  getZoneState: CommandSpec<void, ZoneStateView>;
  listZoneRunningWindows: CommandSpec<void, ZoneRunningWindowInfo[]>;
  listZoneInstalledApps: CommandSpec<void, ZoneInstalledAppInfo[]>;
  getZoneHotkeyStatuses: CommandSpec<void, ZoneHotkeyStatus[]>;
  saveZone: CommandSpec<{ zone: Zone }, void>;
  deleteZone: CommandSpec<{ id: string }, void>;
  saveZoneWorkspace: CommandSpec<{ workspace: ZoneWorkspace }, ZoneHotkeyStatus[]>;
  deleteZoneWorkspace: CommandSpec<{ id: string }, ZoneHotkeyStatus[]>;
  refreshZoneHotkeys: CommandSpec<void, ZoneHotkeyStatus[]>;
  openZoneOverlay: CommandSpec<void, void>;
  closeZoneOverlay: CommandSpec<void, void>;
  launchZoneWorkspace: CommandSpec<{ workspaceId: string }, void>;
  launchZoneItem: CommandSpec<{ workspaceId: string; itemId: string }, void>;
};

export interface ZipPackageEntryInfo {
  path: string;
  size: number;
  xxh128: string;
}

export interface InspectedPackageFile {
  fileName: string;
  isArchive: boolean;
  entries: ZipPackageEntryInfo[];
}

export type CustomShortcutIconNode = Array<[string, Record<string, string>]>;

export interface CustomShortcutRecord {
  id: string;
  name: string;
  actionType: 'url' | 'launch' | 'openPath' | 'customLaunch';
  actionValue: string;
  actionArgs: string;
  workingDir: string;
  iconType: 'lucide' | 'png';
  iconValue: string;
  iconNode: CustomShortcutIconNode;
  keyCode: string;
  keyCtrl: boolean;
  keyAlt: boolean;
  keyShift: boolean;
}

export interface Aviutl2Profile {
  id: string;
  name: string;
  aviutl2Root: string;
  isPortableMode: boolean;
}

export interface Aviutl2ProfilesPayload {
  profiles: Aviutl2Profile[];
  activeProfileId: string;
}

type InvokeIpc = {
  [K in keyof InvokeIpcMap]: InvokeIpcMap[K]['args'] extends void
    ? () => Promise<InvokeIpcMap[K]['result']>
    : void extends InvokeIpcMap[K]['args']
      ? (args?: Exclude<InvokeIpcMap[K]['args'], void>) => Promise<InvokeIpcMap[K]['result']>
      : (args: InvokeIpcMap[K]['args']) => Promise<InvokeIpcMap[K]['result']>;
};

const COMMAND_NAME_OVERRIDES: Partial<Record<keyof InvokeIpcMap, string>> = {
  extract7zSfx: 'extract_7z_sfx',
};

function camelToSnakeCase(str: string): string {
  return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

export const ipc: InvokeIpc = new Proxy({} as InvokeIpc, {
  get(_target, prop) {
    return async (args?: unknown): Promise<unknown> => {
      try {
        const commandKey = String(prop) as keyof InvokeIpcMap;
        const command = COMMAND_NAME_OVERRIDES[commandKey] ?? camelToSnakeCase(String(prop));
        if (typeof args === 'undefined' || args === null) {
          return await tauriCore.invoke(command);
        }
        return await tauriCore.invoke(command, args as Record<string, unknown>);
      } catch (e: unknown) {
        throw new Error(`invokeIpc.${String(prop)} failed: ${formatUnknownError(e)}`, { cause: e });
      }
    };
  },
});

function formatUnknownError(e: unknown): string {
  if (e instanceof Error) {
    return `${e.name}: ${e.message}`;
  }
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}
