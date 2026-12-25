import type { InstallerInstallAction, InstallerSource, InstallerUninstallAction } from '@/utils/installer/types';
import { formatCommandLineArgs, splitCommandLineArgs } from '@/utils/customShortcuts';
import { hasUnsafePathSegments } from '@/utils/installer/fs-ops';
import { i18n } from '@/i18n';
import { basename, isHttpsUrl, isValidBoothUrl } from './helpers';
import type { AnalyzedZipPackage } from './zipPackageImport';
import type { RegisterInstallStep, RegisterInstallerState, RegisterUninstallStep, RegisterVersion } from './types';

type InstallActionRule = {
  special?: boolean;
  requiresPath?: boolean;
  requiresFromTo?: boolean;
  supportsElevate?: boolean;
};

type UninstallActionRule = {
  requiresPath?: boolean;
  supportsElevate?: boolean;
};

export const installActionRules: Record<string, InstallActionRule> = {
  download: {},
  extract: {},
  extractSfx: { special: true },
  copy: { requiresFromTo: true },
  delete: { requiresPath: true },
  run: { requiresPath: true, supportsElevate: true },
  runAuoSetup: { special: true, requiresPath: true },
};

export const uninstallActionRules: Record<string, UninstallActionRule> = {
  delete: { requiresPath: true },
  run: { requiresPath: true, supportsElevate: true },
};

export type InstallerSourceIssue =
  | 'missing'
  | 'directUrl'
  | 'booth'
  | 'githubRelease'
  | 'githubPatternInvalid'
  | 'googleDrive'
  | null;

export type InstallerStepIssue =
  | 'unsupported'
  | 'path'
  | 'from_to'
  | 'copy_wildcard'
  | 'elevate'
  | 'unsafe_path'
  | 'invalid_args'
  | null;

const GITHUB_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const GOOGLE_DRIVE_ID_RE = /^[A-Za-z0-9_-]+$/;

export function hasUnbalancedQuotes(argsText: string): boolean {
  const input = String(argsText || '');
  let inQuotes = false;
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      let slashCount = 0;
      while (i < input.length && input[i] === '\\') {
        slashCount += 1;
        i += 1;
      }
      if (i < input.length && input[i] === '"') {
        if (slashCount % 2 === 1) {
          i += 1;
        }
        continue;
      }
      continue;
    }
    if (ch === '"') {
      if (inQuotes && i + 1 < input.length && input[i + 1] === '"') {
        i += 2;
        continue;
      }
      inQuotes = !inQuotes;
    }
    i += 1;
  }
  return inQuotes;
}

// コマンドライン引数はカンマ分割せず Windows CommandLineToArgvW 互換で安全に往復変換する
export function parseArgsText(argsText: string): string[] {
  return splitCommandLineArgs(argsText);
}

export function formatArgsText(args: readonly string[] | undefined): string {
  if (!Array.isArray(args) || args.length === 0) return '';
  return formatCommandLineArgs(args);
}

export function normalizeInstallStepState(step: RegisterInstallStep): RegisterInstallStep {
  const action = step.action.trim();
  if (action === 'download') {
    return { ...step, action, path: '', argsText: '', from: '', to: '', elevate: false };
  }
  if (action === 'extract' || action === 'extractSfx') {
    return { ...step, action, path: '', argsText: '', elevate: false };
  }
  if (action === 'copy') {
    return { ...step, action, path: '', argsText: '', elevate: false };
  }
  if (action === 'delete') {
    return { ...step, action, argsText: '', from: '', to: '', elevate: false };
  }
  if (action === 'run') {
    return { ...step, action, from: '', to: '', elevate: step.elevate === true };
  }
  if (action === 'runAuoSetup') {
    return { ...step, action, argsText: '', from: '', to: '', elevate: false };
  }
  return { ...step, action, elevate: step.elevate === true };
}

export function resetInstallStepForAction(step: RegisterInstallStep, action: string): RegisterInstallStep {
  return normalizeInstallStepState({
    ...step,
    action,
    path: '',
    argsText: '',
    from: '',
    to: '',
    elevate: false,
  });
}

export function normalizeUninstallStepState(step: RegisterUninstallStep): RegisterUninstallStep {
  const action = step.action.trim();
  if (action === 'run') {
    return { ...step, action, elevate: step.elevate === true };
  }
  return { ...step, action, argsText: '', elevate: false };
}

export function resetUninstallStepForAction(step: RegisterUninstallStep, action: string): RegisterUninstallStep {
  return normalizeUninstallStepState({
    ...step,
    action,
    path: '',
    argsText: '',
    elevate: false,
  });
}

export function getInstallerSourceIssue(installer: RegisterInstallerState): InstallerSourceIssue {
  if (installer.sourceType === 'directUrl') {
    return isHttpsUrl(installer.directUrl) ? null : 'directUrl';
  }
  if (installer.sourceType === 'booth') {
    return isValidBoothUrl(installer.boothUrl) ? null : 'booth';
  }
  if (installer.sourceType === 'githubRelease') {
    const owner = installer.githubOwner.trim();
    const repo = installer.githubRepo.trim();
    const pattern = installer.githubPattern.trim();
    if (!owner || !repo || !pattern || !GITHUB_SEGMENT_RE.test(owner) || !GITHUB_SEGMENT_RE.test(repo)) {
      return 'githubRelease';
    }
    try {
      const compiled = new RegExp(pattern);
      if (!compiled) return 'githubPatternInvalid';
    } catch {
      return 'githubPatternInvalid';
    }
    return null;
  }
  if (installer.sourceType === 'googleDrive') {
    const id = installer.googleDriveId.trim();
    return id && GOOGLE_DRIVE_ID_RE.test(id) ? null : 'googleDrive';
  }
  return 'missing';
}

export function buildInstallerSource(installer: RegisterInstallerState): InstallerSource {
  const issue = getInstallerSourceIssue(installer);
  if (issue === 'directUrl') throw new Error(i18n.t('register:errors.installerSourceDirectRequired'));
  if (issue === 'booth') throw new Error(i18n.t('register:errors.installerSourceBoothRequired'));
  if (issue === 'githubRelease' || issue === 'githubPatternInvalid')
    throw new Error(i18n.t('register:errors.installerSourceGithubRequired'));
  if (issue === 'googleDrive') throw new Error(i18n.t('register:errors.installerSourceGoogleDriveRequired'));
  if (issue === 'missing') throw new Error(i18n.t('register:errors.installerSourceRequired'));

  if (installer.sourceType === 'directUrl') {
    return { type: 'directUrl', url: installer.directUrl.trim() };
  }
  if (installer.sourceType === 'booth') {
    return { type: 'booth', url: installer.boothUrl.trim() };
  }
  if (installer.sourceType === 'githubRelease') {
    return {
      type: 'githubRelease',
      owner: installer.githubOwner.trim(),
      repo: installer.githubRepo.trim(),
      pattern: installer.githubPattern.trim(),
    };
  }
  return { type: 'googleDrive', id: installer.googleDriveId.trim() };
}

export function isKnownInstallAction(action: string): boolean {
  return Object.prototype.hasOwnProperty.call(installActionRules, action);
}

export function isKnownUninstallAction(action: string): boolean {
  return Object.prototype.hasOwnProperty.call(uninstallActionRules, action);
}

function getInstallStepIssueFromNormalized(step: RegisterInstallStep): InstallerStepIssue {
  const action = step.action.trim();
  const rule = installActionRules[action];
  if (!rule || !isKnownInstallAction(action)) return 'unsupported';
  if (rule.requiresPath && !step.path.trim()) return 'path';
  if (rule.requiresFromTo && (!step.from.trim() || !step.to.trim())) return 'from_to';
  if (action === 'copy' && (/[*?]/.test(step.from) || /[*?]/.test(step.to))) return 'copy_wildcard';
  if (!rule.supportsElevate && step.elevate) return 'elevate';
  if (
    (step.path.trim() && hasUnsafePathSegments(step.path)) ||
    (step.from.trim() && hasUnsafePathSegments(step.from)) ||
    (step.to.trim() && hasUnsafePathSegments(step.to))
  ) {
    return 'unsafe_path';
  }
  if (action === 'run' && hasUnbalancedQuotes(step.argsText)) {
    return 'invalid_args';
  }
  return null;
}

export function getInstallStepIssue(step: RegisterInstallStep): InstallerStepIssue {
  const normalized = normalizeInstallStepState(step);
  return getInstallStepIssueFromNormalized(normalized);
}

function getUninstallStepIssueFromNormalized(step: RegisterUninstallStep): InstallerStepIssue {
  const action = step.action.trim();
  const rule = uninstallActionRules[action];
  if (!rule || !isKnownUninstallAction(action)) return 'unsupported';
  if (rule.requiresPath && !step.path.trim()) return 'path';
  if (!rule.supportsElevate && step.elevate) return 'elevate';
  if (step.path.trim() && hasUnsafePathSegments(step.path)) {
    return 'unsafe_path';
  }
  if (action === 'run' && hasUnbalancedQuotes(step.argsText)) {
    return 'invalid_args';
  }
  return null;
}

export function getUninstallStepIssue(step: RegisterUninstallStep): InstallerStepIssue {
  const normalized = normalizeUninstallStepState(step);
  return getUninstallStepIssueFromNormalized(normalized);
}

export function serializeInstallStep(step: RegisterInstallStep): InstallerInstallAction {
  const normalized = normalizeInstallStepState(step);
  const action = normalized.action.trim();
  const actionLabel = action || i18n.t('register:errors.emptyAction');
  const issue = getInstallStepIssueFromNormalized(normalized);
  if (issue === 'unsupported') {
    throw new Error(i18n.t('register:errors.installActionUnsupported', { action: actionLabel }));
  }
  if (issue === 'path') {
    throw new Error(i18n.t('register:errors.actionRequiresPath', { action: action || 'install' }));
  }
  if (issue === 'from_to') throw new Error(i18n.t('register:errors.copyActionRequiresFromTo'));
  if (issue === 'copy_wildcard') throw new Error(i18n.t('register:validation.copyWildcardUnsupported'));
  if (issue === 'elevate') throw new Error(i18n.t('register:errors.elevateRunOnly'));
  if (issue === 'unsafe_path') throw new Error(i18n.t('register:validation.unsafePath'));
  if (issue === 'invalid_args') throw new Error(i18n.t('register:validation.invalidRunArgs'));

  const path = normalized.path.trim();
  const from = normalized.from.trim();
  const to = normalized.to.trim();
  if (action === 'download') return { action: 'download' };
  if (action === 'extract') {
    return { action: 'extract', ...(from ? { from } : {}), ...(to ? { to } : {}) };
  }
  if (action === 'extractSfx') {
    return { action: 'extractSfx', ...(from ? { from } : {}), ...(to ? { to } : {}) };
  }
  if (action === 'copy') {
    return { action: 'copy', from, to };
  }
  if (action === 'delete') {
    return { action: 'delete', path };
  }
  if (action === 'run') {
    const args = parseArgsText(normalized.argsText);
    return {
      action: 'run',
      path,
      ...(args.length ? { args } : {}),
      ...(normalized.elevate ? { elevate: true } : {}),
    };
  }
  return { action: 'runAuoSetup', path };
}

export function serializeUninstallStep(step: RegisterUninstallStep): InstallerUninstallAction {
  const normalized = normalizeUninstallStepState(step);
  const action = normalized.action.trim();
  const actionLabel = action || i18n.t('register:errors.emptyAction');
  const issue = getUninstallStepIssueFromNormalized(normalized);
  if (issue === 'unsupported') {
    throw new Error(i18n.t('register:errors.uninstallActionUnsupported', { action: actionLabel }));
  }
  if (issue === 'path') {
    throw new Error(i18n.t('register:errors.actionRequiresPath', { action: action || 'uninstall' }));
  }
  if (issue === 'elevate') throw new Error(i18n.t('register:errors.elevateRunOnly'));
  if (issue === 'unsafe_path') throw new Error(i18n.t('register:validation.unsafePath'));
  if (issue === 'invalid_args') throw new Error(i18n.t('register:validation.invalidRunArgs'));

  const path = normalized.path.trim();
  if (action === 'delete') {
    return { action: 'delete', path };
  }
  const args = parseArgsText(normalized.argsText);
  return {
    action: 'run',
    path,
    ...(args.length ? { args } : {}),
    ...(normalized.elevate ? { elevate: true } : {}),
  };
}

export interface DerivedUninstallStepsResult {
  steps: Array<Omit<RegisterUninstallStep, 'key'>>;
  warnings: string[];
}

function looksLikeFileLeaf(leaf: string): boolean {
  if (!leaf || leaf.startsWith('{') || leaf === '.' || leaf === '..') return false;
  return /\.[^./\\]+$/.test(leaf);
}

/** copy ステップから delete 手順を生成する。ディレクトリコピーは Rust の copy_item と同じくフォルダ自体ではなく中身ファイルへ展開する */
export function deriveUninstallStepsFromInstallSteps(args: {
  installSteps: readonly RegisterInstallStep[];
  analyzedZip?: AnalyzedZipPackage | null;
  versions?: readonly RegisterVersion[];
}): DerivedUninstallStepsResult {
  const copySteps = args.installSteps.filter((step) => step.action === 'copy' && step.from.trim() && step.to.trim());
  const seen = new Set<string>();
  const steps: Array<Omit<RegisterUninstallStep, 'key'>> = [];
  const warnings: string[] = [];

  const pushDeletePath = (targetPath: string) => {
    const cleaned = targetPath.trim();
    if (!cleaned) return;
    const key = cleaned.replace(/\\/g, '/').toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    steps.push({
      action: 'delete',
      path: cleaned,
      argsText: '',
      elevate: false,
    });
  };

  const latestVersionFiles = (args.versions?.at(-1)?.files ?? [])
    .map((file) => file.path.trim().replace(/\\/g, '/'))
    .filter(Boolean);

  for (const step of copySteps) {
    const fromTrimmed = step.from.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    const toTrimmed = step.to.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    const tmpPrefixMatch = fromTrimmed.match(/^\{tmp\}(?:\/(.*))?$/i);
    const archiveRel = tmpPrefixMatch ? (tmpPrefixMatch[1] || '').replace(/^\/+|\/+$/g, '') : null;

    if (args.analyzedZip && archiveRel !== null) {
      const normalizedRelLower = archiveRel.toLowerCase();
      if (!normalizedRelLower) {
        for (const item of args.analyzedZip.items) {
          pushDeletePath(`${toTrimmed}/${item.archivePath}`);
        }
        continue;
      }
      const exactFile = args.analyzedZip.items.find((item) => item.archivePath.toLowerCase() === normalizedRelLower);
      if (exactFile) {
        const leaf = basename(exactFile.archivePath);
        const alreadyEndsWithLeaf = Boolean(leaf) && toTrimmed.toLowerCase().endsWith(`/${leaf.toLowerCase()}`);
        pushDeletePath(alreadyEndsWithLeaf ? toTrimmed : `${toTrimmed}/${leaf}`);
        continue;
      }
      const dirPrefix = `${normalizedRelLower}/`;
      const nestedItems = args.analyzedZip.items.filter((item) => item.archivePath.toLowerCase().startsWith(dirPrefix));
      if (nestedItems.length > 0) {
        for (const item of nestedItems) {
          const relUnderDir = item.archivePath.slice(archiveRel.length + 1);
          if (relUnderDir) {
            pushDeletePath(`${toTrimmed}/${relUnderDir}`);
          }
        }
        continue;
      }
    }

    const leaf = basename(fromTrimmed);
    const alreadyEndsWithLeaf = Boolean(leaf) && toTrimmed.toLowerCase().endsWith(`/${leaf.toLowerCase()}`);
    if (alreadyEndsWithLeaf) {
      pushDeletePath(toTrimmed);
      continue;
    }

    if (looksLikeFileLeaf(leaf)) {
      pushDeletePath(`${toTrimmed}/${leaf}`);
      continue;
    }

    // ディレクトリコピー (例: {tmp}/Plugin -> {pluginsDir}) は {pluginsDir}/Plugin ではなく中身が直下へコピーされる
    // そのため {to}/{dirName} を生成せず最新バージョンのファイル一覧から配下パスを補完するか警告する
    const toLowerPrefix = `${toTrimmed.toLowerCase()}/`;
    const matchedVersionPaths = latestVersionFiles.filter((filePath) =>
      filePath.toLowerCase().startsWith(toLowerPrefix),
    );
    if (matchedVersionPaths.length > 0) {
      for (const filePath of matchedVersionPaths) {
        pushDeletePath(filePath);
      }
      warnings.push(
        i18n.t('register:errors.deriveUninstallDirCopyFromVersions', {
          from: step.from,
          to: step.to,
        }),
      );
    } else {
      warnings.push(
        i18n.t('register:errors.deriveUninstallDirCopyManual', {
          from: step.from,
          to: step.to,
        }),
      );
    }
  }

  return { steps, warnings };
}
