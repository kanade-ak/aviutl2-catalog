/**
 * 送信前・実行前バリデーションモジュール
 */
import { isHttpOrHttpsUrl, isHttpsUrl } from './helpers';
import { getInstallStepIssue, getInstallerSourceIssue, getUninstallStepIssue } from './installerRules';
import { LEGACY_ID_PATTERN } from './legacyCatalog';
import { getFileExtension } from './parse';
import { INSTALL_ACTIONS, SPECIAL_INSTALL_ACTIONS, UNINSTALL_ACTIONS } from './constants';
import { commaListToArray } from './helpers';
import { isValidIsoDate } from '@/utils/catalog-schema/shared/commonSchema';
import { hasUnsafePathSegments } from '@/utils/installer/fs-ops';
import { normalizePathForCompare } from '@/utils/installer/path-helpers';
import {
  isOtherRegisterLicenseType,
  isUnknownRegisterLicenseType,
  requiresTemplateCopyrightFields,
} from '@/utils/licenseTemplates';
import { i18n } from '@/i18n';
import type { RegisterLicense, RegisterPackageForm } from './types';

function isValidPackageId(id: string): boolean {
  const trimmed = id.trim();
  return Boolean(
    trimmed &&
    trimmed.includes('.') &&
    LEGACY_ID_PATTERN.test(trimmed) &&
    !trimmed.startsWith('.') &&
    !trimmed.endsWith('.'),
  );
}

function getInstallerSourceMessage(form: RegisterPackageForm, mode: 'test' | 'submit'): string {
  const issue = getInstallerSourceIssue(form.installer);
  if (issue === 'directUrl') {
    return mode === 'test'
      ? i18n.t('register:validation.installerSourceDirectTest')
      : i18n.t('register:validation.installerSourceDirectSubmit');
  }
  if (issue === 'booth') {
    return mode === 'test'
      ? i18n.t('register:validation.installerSourceBoothTest')
      : i18n.t('register:validation.installerSourceBoothSubmit');
  }
  if (issue === 'githubRelease') {
    return mode === 'test'
      ? i18n.t('register:validation.installerSourceGithubTest')
      : i18n.t('register:validation.installerSourceGithubSubmit');
  }
  if (issue === 'githubPatternInvalid') {
    return i18n.t('register:validation.installerSourceGithubPatternInvalid');
  }
  if (issue === 'googleDrive') {
    return mode === 'test'
      ? i18n.t('register:validation.installerSourceGDriveTest')
      : i18n.t('register:validation.installerSourceGDriveSubmit');
  }
  if (issue === 'missing') {
    return i18n.t('register:validation.installerSourceMissing');
  }
  return '';
}

function getInstallStepMessage(form: RegisterPackageForm, mode: 'test' | 'submit'): string {
  for (const step of form.installer.installSteps) {
    const issue = getInstallStepIssue(step);
    if (!issue) continue;
    if (issue === 'unsupported') {
      if (mode === 'test') return i18n.t('register:validation.installUnsupportedTest');
      const allowed = [...INSTALL_ACTIONS, ...SPECIAL_INSTALL_ACTIONS].join(', ');
      return i18n.t('register:validation.installUnsupportedSubmit', { allowed });
    }
    if (issue === 'path') {
      if (step.action === 'run')
        return mode === 'test'
          ? i18n.t('register:validation.installRunPathTest')
          : i18n.t('register:validation.installRunPathSubmit');
      if (step.action === 'runAuoSetup') return i18n.t('register:validation.installRunAuoSetupPath');
      if (step.action === 'delete')
        return mode === 'test'
          ? i18n.t('register:validation.installDeletePathTest')
          : i18n.t('register:validation.installDeletePathSubmit');
      return i18n.t('register:validation.installTargetPath');
    }
    if (issue === 'from_to') {
      return mode === 'test'
        ? i18n.t('register:validation.installCopyPathsTest')
        : i18n.t('register:validation.installCopyPathsSubmit');
    }
    if (issue === 'copy_wildcard') {
      return i18n.t('register:validation.copyWildcardUnsupported');
    }
    if (issue === 'unsafe_path') {
      return i18n.t('register:validation.unsafePath');
    }
    if (issue === 'invalid_args') {
      return i18n.t('register:validation.invalidRunArgs');
    }
    return i18n.t('register:validation.installElevate');
  }
  return '';
}

function getUninstallStepMessage(form: RegisterPackageForm, mode: 'test' | 'submit'): string {
  for (const step of form.installer.uninstallSteps) {
    const issue = getUninstallStepIssue(step);
    if (!issue) continue;
    if (issue === 'unsupported') {
      return mode === 'test'
        ? i18n.t('register:validation.uninstallUnsupportedTest')
        : i18n.t('register:validation.uninstallUnsupportedSubmit', { allowed: UNINSTALL_ACTIONS.join(', ') });
    }
    if (issue === 'path') {
      if (step.action === 'run')
        return mode === 'test'
          ? i18n.t('register:validation.installRunPathTest')
          : i18n.t('register:validation.uninstallRunPathSubmit');
      return mode === 'test'
        ? i18n.t('register:validation.installDeletePathTest')
        : i18n.t('register:validation.installDeletePathSubmit');
    }
    if (issue === 'unsafe_path') {
      return i18n.t('register:validation.unsafePath');
    }
    if (issue === 'invalid_args') {
      return i18n.t('register:validation.invalidRunArgs');
    }
    return mode === 'test'
      ? i18n.t('register:validation.uninstallElevateTest')
      : i18n.t('register:validation.uninstallElevateSubmit');
  }
  return '';
}

export function validateInstallerForTest(form: RegisterPackageForm): string {
  if (!form.installer.installSteps.length) return i18n.t('register:validation.installerStepsRequired');
  return getInstallerSourceMessage(form, 'test') || getInstallStepMessage(form, 'test');
}

function validateVersionDuplicates(versions: RegisterPackageForm['versions']): string {
  const seenVersionNames = new Set<string>();
  for (const ver of versions) {
    const versionName = ver.version.trim();
    if (!versionName) continue;
    if (seenVersionNames.has(versionName)) {
      return (
        i18n.t('register:validation.versionNameDuplicate', { version: versionName }) ||
        `Duplicate version name: ${versionName}`
      );
    }
    seenVersionNames.add(versionName);

    const seenFilePaths = new Set<string>();
    for (const file of ver.files) {
      const trimmedPath = file.path.trim();
      if (!trimmedPath) continue;
      const normalizedPath = normalizePathForCompare(trimmedPath);
      if (seenFilePaths.has(normalizedPath)) {
        return (
          i18n.t('register:validation.versionFilePathDuplicate', {
            version: versionName,
            path: trimmedPath,
          }) || `Duplicate file path "${trimmedPath}" in version "${versionName}"`
        );
      }
      seenFilePaths.add(normalizedPath);
    }
  }
  return '';
}

export function getInstallerVersionTestWarning(form: RegisterPackageForm): string {
  if (!form.versions.length) {
    return i18n.t('register:validation.versionsRequired');
  }
  const duplicateError = validateVersionDuplicates(form.versions);
  if (duplicateError) return duplicateError;
  const latest = form.versions[form.versions.length - 1];
  if (!latest?.version.trim()) return i18n.t('register:validation.versionNameRequired');
  if (!latest.files.length) return i18n.t('register:validation.versionFilesRequired');
  for (const file of latest.files) {
    if (!file.path.trim()) return i18n.t('register:validation.versionFilePathRequired');
    if (hasUnsafePathSegments(file.path)) return i18n.t('register:validation.unsafePath');
    if (!file.xxh128.trim()) return i18n.t('register:validation.versionFileHashRequired');
    if (!/^[0-9a-fA-F]{32}$/.test(file.xxh128.trim())) return i18n.t('register:validation.versionFileHashLength');
  }
  return '';
}

export function validateUninstallerForTest(form: RegisterPackageForm): string {
  if (!form.installer.uninstallSteps.length) return i18n.t('register:validation.uninstallerStepsRequired');
  return getUninstallStepMessage(form, 'test');
}

function validateLicenseList(licenses: RegisterLicense[]): string {
  if (!licenses.length) return i18n.t('register:validation.licenseRequired');
  // ライセンスは UI 表示都合ではなく、最終 payload の成立条件で検証する。
  for (const license of licenses) {
    const type = String(license.type || '').trim();
    if (!type) return i18n.t('register:validation.licenseTypeRequired');
    if (isOtherRegisterLicenseType(type) && !String(license.licenseName || '').trim())
      return i18n.t('register:validation.licenseNameRequired');
    const needsCustomBody =
      isOtherRegisterLicenseType(type) ||
      (!isUnknownRegisterLicenseType(type) &&
        (license.isCustom || (license.licenseBody && license.licenseBody.trim().length > 0)));
    if (needsCustomBody && !String(license.licenseBody || '').trim())
      return i18n.t('register:validation.licenseBodyRequired');
    const usesTemplate = !isUnknownRegisterLicenseType(type) && !isOtherRegisterLicenseType(type) && !license.isCustom;
    const requiresCopyright = usesTemplate && requiresTemplateCopyrightFields(type);
    if (requiresCopyright) {
      const hasCopyright = license.copyrights.some((c) => c.years.trim() && c.holder.trim());
      if (!hasCopyright) return i18n.t('register:validation.licenseCopyrightRequired');
    }
  }
  return '';
}

function validatePackageContent(form: RegisterPackageForm): string {
  if (!form.name.trim()) return i18n.t('register:validation.nameRequired');
  if (!form.author.trim()) return i18n.t('register:validation.authorRequired');
  if (!form.type.trim()) return i18n.t('register:validation.typeRequired');
  if (!form.summary.trim()) return i18n.t('register:validation.summaryRequired');
  if (form.summary.trim().length > 35) return i18n.t('register:validation.summaryTooLong');
  if (form.deprecationEnabled && !form.deprecationMessage.trim()) {
    return i18n.t('register:validation.deprecationMessageRequired');
  }
  const descriptionMode = form.descriptionMode === 'external' ? 'external' : 'inline';
  if (descriptionMode === 'external') {
    const externalUrl = String(form.descriptionUrl || '').trim();
    if (!isHttpsUrl(externalUrl)) return i18n.t('register:validation.descriptionUrlInvalid');
  } else if (!form.descriptionText.trim()) {
    return i18n.t('register:validation.descriptionRequired');
  }
  return validateLicenseList(form.licenses);
}

export function validatePackageForm(form: RegisterPackageForm): string {
  const trimmedId = form.id.trim();
  if (!trimmedId) return i18n.t('register:validation.idRequired');
  if (!trimmedId.includes('.')) return i18n.t('register:validation.idFormat');
  if (!isValidPackageId(trimmedId)) return i18n.t('register:validation.idInvalid');
  if (!form.type.trim()) return i18n.t('register:validation.typeRequired');
  if (!form.packagePageUrl.trim()) return i18n.t('register:validation.repoRequired');
  if (!isHttpOrHttpsUrl(form.packagePageUrl)) {
    return i18n.t('register:validation.repoUrlInvalid', {
      defaultValue: 'パッケージのサイト URL は http:// または https:// で始まる形式で入力してください',
    });
  }
  if (form.deprecationEnabled && !form.deprecationMessage.trim()) {
    return i18n.t('register:validation.deprecationMessageRequired');
  }
  for (const relId of commaListToArray(form.relationRequiresText)) {
    if (!isValidPackageId(relId)) {
      return i18n.t('register:validation.relationIdInvalid', {
        id: relId,
        defaultValue: `関連パッケージ ID の形式が不正です: ${relId}`,
      });
    }
  }
  const contentMessage = validatePackageContent(form);
  if (contentMessage) return contentMessage;
  const sourceMessage = getInstallerSourceMessage(form, 'submit');
  if (sourceMessage) return sourceMessage;
  const downloadSha256 = form.installer.downloadSha256.trim();
  if (downloadSha256 && !/^[0-9a-fA-F]{64}$/.test(downloadSha256)) {
    return i18n.t('register:validation.downloadSha256Invalid');
  }
  if (!form.installer.installSteps.length) return i18n.t('register:validation.installerStepsRequired');
  // install/uninstall の action 制約は送信先スキーマに合わせて厳密に制限する。
  const installStepMessage = getInstallStepMessage(form, 'submit');
  if (installStepMessage) return installStepMessage;
  const uninstallStepMessage = getUninstallStepMessage(form, 'submit');
  if (uninstallStepMessage) return uninstallStepMessage;
  for (const step of form.installer.installSteps) {
    if (step.action === 'run' && step.elevate && typeof step.elevate !== 'boolean') {
      return i18n.t('register:validation.installRunElevateBoolean');
    }
  }
  for (const step of form.installer.uninstallSteps) {
    if (step.action === 'run' && step.elevate && typeof step.elevate !== 'boolean') {
      return i18n.t('register:validation.uninstallRunElevateBoolean');
    }
  }
  if (!form.versions.length) return i18n.t('register:validation.versionsRequired');
  const duplicateVersionError = validateVersionDuplicates(form.versions);
  if (duplicateVersionError) return duplicateVersionError;
  // バージョンごとの file は配布実体に直結するため、欠落を許可しない。
  for (const ver of form.versions) {
    if (!ver.version.trim()) return i18n.t('register:validation.versionNameRequired');
    if (!ver.releaseDate.trim()) return i18n.t('register:validation.versionDateRequired');
    if (!isValidIsoDate(ver.releaseDate.trim())) {
      return i18n.t('register:validation.versionDateFormat');
    }
    if (!ver.files.length) return i18n.t('register:validation.versionFilesRequired');
    for (const file of ver.files) {
      if (!file.path.trim()) return i18n.t('register:validation.versionFilePathRequired');
      if (hasUnsafePathSegments(file.path)) return i18n.t('register:validation.unsafePath');
      if (!file.xxh128.trim()) return i18n.t('register:validation.versionFileHashRequired');
      if (!/^[0-9a-fA-F]{32}$/.test(file.xxh128.trim())) return i18n.t('register:validation.versionFileHashLength');
    }
  }
  if (form.images.thumbnail?.file && !getFileExtension(form.images.thumbnail.file.name)) {
    return i18n.t('register:validation.thumbnailExtension');
  }
  for (const infoImg of form.images.info) {
    if (infoImg.file && !getFileExtension(infoImg.file.name)) {
      return i18n.t('register:validation.thumbnailExtension');
    }
  }
  return '';
}
