/**
 * register UI 層で共有する型定義
 */
import type { FormEvent, MouseEventHandler, PointerEvent } from 'react';
import type { RegisterDraftTestState } from '../model/registerTestRequirement';
import type { GitHubReleaseFetchResult, PatternEvaluationResult } from '../model/githubReleaseHelper';
import type { SubmitTargetInfo } from '../model/submitTransport';
import type { AnalyzedZipPackage, ZipImportTargetBase } from '../model/zipPackageImport';
import type { GitHubMatchedAssetDownload, GitHubQuickUrlStatus } from './hooks/useRegisterGitHubReleaseHelper';
import type {
  RegisterCatalogItem,
  RegisterImageState,
  RegisterInstallerOption,
  RegisterInstallerState,
  RegisterInstallerTestItem,
  RegisterLicense,
  RegisterPackageForm,
  RegisterVersion,
  RegisterVersionFile,
} from '../model/types';
import type { ZipVersionApplyMode } from './hooks/useRegisterPackageFileImport';

export type RegisterStepType = 'install' | 'uninstall';
export type RegisterMarkdownTab = 'edit' | 'preview';
export interface RefCell<T> {
  current: T;
}

export interface InstallerTestProgress {
  ratio: number;
  percent: number;
  label: string;
  phase: string;
}

export type RegisterTestOperationKind = 'download' | 'extract' | 'extractSfx' | 'copy' | 'delete' | 'run' | 'error';
export type RegisterTestOperationStatus = 'done' | 'skip' | 'error';

export interface RegisterTestOperation {
  key: string;
  kind: RegisterTestOperationKind;
  status: RegisterTestOperationStatus;
  summary: string;
  detail: string;
  fromPath?: string;
  toPath?: string;
  targetPath?: string;
}

export interface SubmitPackagePayload {
  action: string;
  title: string;
  packageId: string;
  packageName: string;
  packageAuthor: string;
  labels: string[];
  sender?: string;
}

export type InstallerTestItem = RegisterInstallerTestItem;

export interface ActionDropdownProps {
  value: string;
  onChange?: (value: string) => void;
  options: RegisterInstallerOption[];
  ariaLabel?: string;
  buttonId?: string;
  ariaLabelledby?: string;
}

export interface DeleteButtonProps {
  onClick?: MouseEventHandler<HTMLButtonElement>;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
}

export interface TagEditorProps {
  initialTags: string[];
  suggestions?: string[];
  onChange?: (next: string[]) => void;
}

export interface PackageLicenseSectionProps {
  licenses: RegisterLicense[];
  onUpdateLicenseField: (key: string, field: string, value: string | boolean) => void;
  onToggleTemplate: (key: string, useTemplate: boolean) => void;
  onAddLicense: () => void;
  onRemoveLicense: (key: string) => void;
  onUpdateCopyright: (licenseKey: string, copyrightKey: string, field: string, value: string) => void;
  onAddCopyright: (licenseKey: string) => void;
  onRemoveCopyright: (licenseKey: string, copyrightKey: string) => void;
}

export interface PackageImagesSectionProps {
  images: RegisterImageState;
  packageId: string;
  onThumbnailChange: (file: RegisterSelectedImageInput) => void;
  onRemoveThumbnail: () => void;
  onAddInfoImages: (files: RegisterSelectedImageInput[]) => void;
  onRemoveInfoImage: (key: string) => void;
}

export interface RegisterSelectedImageInput {
  file: File;
  sourcePath?: string;
}

export interface PackageInstallerSectionProps {
  installer: RegisterInstallerState;
  installListRef: RefCell<HTMLDivElement | null>;
  uninstallListRef: RefCell<HTMLDivElement | null>;
  addInstallStep: () => void;
  addUninstallStep: () => void;
  removeInstallStep: (key: string) => void;
  removeUninstallStep: (key: string) => void;
  startHandleDrag: (type: RegisterStepType, index: number, event: PointerEvent<HTMLButtonElement>) => void;
  updateInstallStep: (key: string, field: string, value: string | boolean) => void;
  updateInstallerField: (field: string, value: string) => void;
  updateUninstallStep: (key: string, field: string, value: string | boolean) => void;
  onSyncUninstallFromInstall: () => void;
  hasExistingVersions: boolean;
  packageFileName: string;
  analyzedZip: AnalyzedZipPackage | null;
  packageFileError: string;
  packageFileImporting: boolean;
  appliedSummaryText: string;
  applyInstallStepsFlag: boolean;
  onApplyInstallStepsFlagChange: (checked: boolean) => void;
  applyUninstallStepsFlag: boolean;
  onApplyUninstallStepsFlagChange: (checked: boolean) => void;
  applyVersionFlag: boolean;
  onApplyVersionFlagChange: (checked: boolean) => void;
  groupByFolder: boolean;
  onGroupByFolderChange: (checked: boolean) => void;
  versionApplyMode: ZipVersionApplyMode;
  onVersionApplyModeChange: (mode: ZipVersionApplyMode) => void;
  zipVersionName: string;
  onZipVersionNameChange: (value: string) => void;
  onSelectPackageFile: () => void;
  onAnalyzeDirectUrl: () => void;
  onToggleZipItemSelected: (key: string, selected: boolean) => void;
  onToggleZipItemIncludeInVersion: (key: string, includeInVersion: boolean) => void;
  onUpdateZipItemTargetBase: (key: string, targetBase: ZipImportTargetBase) => void;
  onUpdateZipItemRelativePath: (key: string, relativePath: string) => void;
  onApplyAnalyzedZip: () => void;
  githubQuickUrlInput: string;
  githubQuickUrlStatus: GitHubQuickUrlStatus | null;
  githubPackagePageRepoLabel: string;
  githubReleasesLoading: boolean;
  githubReleasesError: string;
  githubFetchedResult: GitHubReleaseFetchResult | null;
  githubSelectedAssetName: string;
  githubPatternEvaluation: PatternEvaluationResult | null;
  githubMatchedAssetDownload: GitHubMatchedAssetDownload | null;
  onGithubQuickUrlInputChange: (value: string) => void;
  onGithubApplyQuickUrl: () => void;
  onGithubApplyFromPackagePageUrl: () => void;
  onGithubFieldChange: (field: 'githubOwner' | 'githubRepo', value: string) => void;
  onGithubFetchReleases: () => void;
  onGithubSelectReleaseAsset: (assetName: string) => void;
  onGithubAnalyzeMatchedAsset: () => void;
}

export interface VersionFileCardProps {
  versionKey: string;
  file: RegisterVersionFile;
  index: number;
  removeVersionFile: (versionKey: string, fileKey: string) => void;
  updateVersionFile: (versionKey: string, fileKey: string, field: string, value: string) => void;
  chooseFileForHash: (versionKey: string, fileKey: string) => void;
}

export interface VersionItemProps {
  version: RegisterVersion;
  isOpen: boolean;
  toggleVersionOpen: (key: string, open: boolean) => void;
  removeVersion: (key: string) => void;
  updateVersionField: (key: string, field: string, value: string) => void;
  addVersionFile: (versionKey: string) => void;
  removeVersionFile: (versionKey: string, fileKey: string) => void;
  updateVersionFile: (versionKey: string, fileKey: string, field: string, value: string) => void;
  chooseFileForHash: (versionKey: string, fileKey: string) => void;
  recalculateVersionHashes: (versionKey: string) => void;
  openDatePicker: (key: string) => void;
  versionDateRefs: RefCell<Map<string, HTMLInputElement>>;
}

export interface PackageVersionSectionProps {
  packageId: string;
  versions: RegisterVersion[];
  expandedVersionKeys: Set<string>;
  toggleVersionOpen: (key: string, open: boolean) => void;
  removeVersion: (key: string) => void;
  updateVersionField: (key: string, field: string, value: string) => void;
  addVersion: () => void;
  addVersionFile: (versionKey: string) => void;
  removeVersionFile: (versionKey: string, fileKey: string) => void;
  updateVersionFile: (versionKey: string, fileKey: string, field: string, value: string) => void;
  chooseFileForHash: (versionKey: string, fileKey: string) => void;
  recalculateVersionHashes: (versionKey: string) => void;
  openDatePicker: (key: string) => void;
  versionDateRefs: RefCell<Map<string, HTMLInputElement>>;
}

export interface DragHandleState {
  active: boolean;
  type: RegisterStepType | '';
  index: number;
  origin?: HTMLElement;
  floating?: HTMLElement;
  placeholder?: HTMLElement;
  container?: HTMLDivElement;
  offsetX?: number;
  offsetY?: number;
  handle?: HTMLElement | null;
  pointerId?: number;
}

export interface RegisterSuccessDialogState {
  open: boolean;
  message: string;
  url: string;
  packageName: string;
  packageAction: string;
}

export interface RegisterSuccessDialogProps {
  dialog: RegisterSuccessDialogState;
  primaryText: string;
  supportText: string;
  onClose: () => void;
}

export interface RegisterSidebarProps {
  packageSearch: string;
  catalogLoadState: 'idle' | 'loading' | 'loaded' | 'error';
  filteredPackages: RegisterCatalogItem[];
  targetAuthors?: string[];
  showOtherPackages?: boolean;
  targetPackages?: RegisterCatalogItem[];
  otherPackages?: RegisterCatalogItem[];
  draftPackages: RegisterDraftListItemView[];
  selectedPackageId: string;
  activeDraftId: string;
  submitting?: boolean;
  onPackageSearchChange: (value: string) => void;
  onSelectPackage: (item: RegisterCatalogItem | null) => void;
  onStartNewPackage: () => void;
  onOpenDraftPackage: (draftId: string) => void;
  onDeleteDraftPackage: (draftId: string) => void;
}

export interface RegisterDraftListItemView {
  draftId: string;
  packageId: string;
  packageName: string;
  savedAt: number;
  pending: boolean;
  readyForSubmit: boolean;
  testStatus: RegisterDraftTestState;
  lastSubmitError: string;
}

export interface RegisterMetaSectionProps {
  packageForm: RegisterPackageForm;
  initialTags: string[];
  tagCandidates: string[];
  onUpdatePackageField: <K extends keyof RegisterPackageForm>(field: K, value: RegisterPackageForm[K]) => void;
  onTagsChange: (list: string[]) => void;
}

export interface RegisterDescriptionSectionProps {
  packageForm: RegisterPackageForm;
  descriptionTab: RegisterMarkdownTab;
  descriptionLoading: boolean;
  descriptionPreviewHtml: string;
  isExternalDescription: boolean;
  hasExternalDescriptionUrl: boolean;
  isExternalDescriptionLoaded: boolean;
  externalDescriptionStatus: string;
  onUpdatePackageField: <K extends keyof RegisterPackageForm>(field: K, value: RegisterPackageForm[K]) => void;
  onSetDescriptionTab: (tab: RegisterMarkdownTab) => void;
}

export interface RegisterRelationsSectionProps {
  packageForm: RegisterPackageForm;
  onUpdatePackageField: <K extends keyof RegisterPackageForm>(field: K, value: RegisterPackageForm[K]) => void;
}

export interface RegisterPreviewSectionProps {
  packageForm: RegisterPackageForm;
  currentTags: string[];
  previewDarkMode: boolean;
  canOpenFullPreview: boolean;
  onTogglePreviewDarkMode: () => void;
  onOpenFullPreview: () => void;
}

export interface RegisterTestSectionProps {
  activeProfileLabel: string;
  testsRequired: boolean;
  installerTestRunning: boolean;
  installerTestValidation: string;
  installerTestRatio: number;
  installerTestPhase: string;
  installerTestTone: string;
  installerTestLabel: string;
  installerTestPercent: number;
  installerTestDetectedVersion: string;
  installerTestError: string;
  uninstallerTestRunning: boolean;
  uninstallerTestValidation: string;
  uninstallerTestRatio: number;
  uninstallerTestPhase: string;
  uninstallerTestTone: string;
  uninstallerTestLabel: string;
  uninstallerTestPercent: number;
  uninstallerTestError: string;
  installerTestOperations: RegisterTestOperation[];
  uninstallerTestOperations: RegisterTestOperation[];
  onInstallerTest: () => void;
  onUninstallerTest: () => void;
}

export interface RegisterSubmitBarProps {
  catalogSourceLabel: string;
  submitTarget: SubmitTargetInfo | null;
  packageGuideUrl: string;
  packageSender: string;
  submitting: boolean;
  pendingSubmitCount: number;
  blockedSubmitCount: number;
  canSubmitCurrent: boolean;
  jsonExportCopied: boolean;
  submittingLabel?: string;
  onPackageSenderChange: (value: string) => void;
  onOpenJsonImport: () => void;
  onExportJson: () => void;
  onSubmitCurrent: () => void;
}

export interface RegisterFormLayoutProps {
  error: string;
  submitting?: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  sidebar: RegisterSidebarProps;
  meta: RegisterMetaSectionProps;
  relations: RegisterRelationsSectionProps;
  description: RegisterDescriptionSectionProps;
  license: PackageLicenseSectionProps;
  images: PackageImagesSectionProps;
  installer: PackageInstallerSectionProps;
  versions: PackageVersionSectionProps;
  preview: RegisterPreviewSectionProps;
  tests: RegisterTestSectionProps;
  submitBar: RegisterSubmitBarProps;
}
