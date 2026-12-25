export interface ZoneNormRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Zone {
  id: string;
  name: string;
  monitor: string;
  monitorIndex: number;
  rect: ZoneNormRect;
}

export interface ZoneMonitorInfo {
  index: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  primary: boolean;
}

export type ZoneBrowserKind = 'default' | 'edge' | 'chrome' | 'firefox';

export type ZoneLaunchTarget =
  | {
      type: 'app';
      path: string;
      args: string[];
      workingDir: string;
      displayName?: string;
      processName?: string;
      skipWindowPlacement?: boolean;
    }
  | {
      type: 'url';
      url: string;
      browser: ZoneBrowserKind;
      appWindow: boolean;
      displayName?: string;
    };

export interface ZoneLaunchItem {
  id: string;
  target: ZoneLaunchTarget;
  zoneId: string;
}

export interface ZoneWorkspace {
  id: string;
  name: string;
  hotkey: string | null;
  items: ZoneLaunchItem[];
}

export interface ZoneHotkeyStatus {
  workspaceId: string;
  hotkey: string;
  ok: boolean;
  error: string | null;
}

export interface ZoneStateView {
  zones: Zone[];
  workspaces: ZoneWorkspace[];
  monitors: ZoneMonitorInfo[];
  hotkeyStatuses: ZoneHotkeyStatus[];
}

export interface ZoneLaunchResult {
  ok: boolean;
  partial?: boolean;
  warnings?: string[];
  message: string;
  workspaceName: string;
}

export interface ZoneRunningWindowInfo {
  hwnd: number;
  pid: number;
  title: string;
  exeName: string;
  exePath: string | null;
  monitor: string;
  monitorIndex: number;
  rect: ZoneNormRect;
  widthPx: number;
  heightPx: number;
  isUwpHost: boolean;
  isPackagedApp: boolean;
}

export interface ZoneInstalledAppInfo {
  id: string;
  name: string;
  launchPath: string;
  args: string[];
  processName: string;
  isPackagedApp: boolean;
}
