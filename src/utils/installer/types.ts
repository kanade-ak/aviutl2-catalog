import type { Installation } from '../catalog-schema/shared/installationSchema';
import type { DetectResult } from '../detectResult';

export type Installer = Installation;
export type InstallerSource = Installation['source'];
export type InstallerInstallAction = Installation['installSteps'][number];
export type InstallerUninstallAction = Installation['uninstallSteps'][number];
export type InstallerAction = InstallerInstallAction | InstallerUninstallAction;

export type InstallerMacroDirOverrides = {
  appDir: string;
  pluginsDir: string;
  scriptsDir: string;
  dataDir: string;
};

export type InstallerMacroContext = {
  tmpDir: string;
  downloadPath?: string;
  dirOverrides?: InstallerMacroDirOverrides;
};

export type DownloadProgress = {
  read: number;
  total: number | null;
};

export type DownloadOptions = {
  onProgress?: (progress: DownloadProgress) => void;
  taskId?: string;
  skipPolicy?: boolean;
};

export type DownloadEventPayload = {
  taskId?: string;
  fileId?: string;
  read?: number;
  total?: number;
};

export type InstallerConfigLike = {
  source?: InstallerSource;
  downloadSha256?: string;
  installSteps: InstallerInstallAction[];
  uninstallSteps: InstallerUninstallAction[];
};

export type InstallerRunnableItem = {
  id: string;
  name?: string;
  installer?: Installer;
  latestVersion?: string;
  installedVersion?: string;
  versions?: Array<{ version: string; files: Array<{ path: string; xxh128?: string }> }>;
  relations?: {
    requires?: string[];
  };
};

export type SetDetectedOneAction = {
  type: 'SET_DETECTED_ONE';
  payload: { id: string; result: DetectResult; forceLatest?: boolean };
};

export type SetInstalledMapAction = {
  type: 'SET_INSTALLED_MAP';
  payload: Record<string, string>;
};

export type CatalogDispatchFn = ((action: SetDetectedOneAction | SetInstalledMapAction) => void) | null | undefined;

export type InstallProgressPhase = 'init' | 'running' | 'step-complete' | 'error' | 'done';

export type InstallProgressPayload = {
  ratio: number;
  percent: number;
  step: string | null;
  stepIndex: number | null;
  totalSteps: number;
  label: string;
  phase: InstallProgressPhase;
};

export type TestOperationKind = 'download' | 'extract' | 'extractSfx' | 'copy' | 'delete' | 'run' | 'error';

export type StepOperationTarget = {
  kind: TestOperationKind;
  summary: string;
  targetPath?: string;
};
