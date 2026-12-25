/**
 * インストーラーのコンテナセクション。
 */
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { PackageInstallerSectionProps } from '../types';
import InstallStepsSection from './InstallStepsSection';
import InstallerSourceSection from './InstallerSourceSection';
import UninstallStepsSection from './UninstallStepsSection';
import { layout, surface, text } from '@/components/ui/_styles';

const PackageInstallerSection = memo(function PackageInstallerSection(props: PackageInstallerSectionProps) {
  const { t } = useTranslation('register');
  const {
    installer,
    installListRef,
    uninstallListRef,
    addInstallStep,
    addUninstallStep,
    removeInstallStep,
    removeUninstallStep,
    startHandleDrag,
    updateInstallStep,
    updateInstallerField,
    updateUninstallStep,
    onSyncUninstallFromInstall,
    hasExistingVersions,
    packageFileName,
    analyzedZip,
    packageFileError,
    packageFileImporting,
    appliedSummaryText,
    applyInstallStepsFlag,
    onApplyInstallStepsFlagChange,
    applyUninstallStepsFlag,
    onApplyUninstallStepsFlagChange,
    applyVersionFlag,
    onApplyVersionFlagChange,
    groupByFolder,
    onGroupByFolderChange,
    versionApplyMode,
    onVersionApplyModeChange,
    zipVersionName,
    onZipVersionNameChange,
    onSelectPackageFile,
    onAnalyzeDirectUrl,
    onToggleZipItemSelected,
    onToggleZipItemIncludeInVersion,
    onUpdateZipItemTargetBase,
    onUpdateZipItemRelativePath,
    onApplyAnalyzedZip,
    githubQuickUrlInput,
    githubQuickUrlStatus,
    githubPackagePageRepoLabel,
    githubReleasesLoading,
    githubReleasesError,
    githubFetchedResult,
    githubSelectedAssetName,
    githubPatternEvaluation,
    githubMatchedAssetDownload,
    onGithubQuickUrlInputChange,
    onGithubApplyQuickUrl,
    onGithubApplyFromPackagePageUrl,
    onGithubFieldChange,
    onGithubFetchReleases,
    onGithubSelectReleaseAsset,
    onGithubAnalyzeMatchedAsset,
  } = props;

  return (
    <section className={surface.cardSection}>
      <div className={layout.rowBetweenWrapGap2}>
        <h2 className={text.titleLg}>{t('installer.title')}</h2>
      </div>

      <InstallerSourceSection
        installer={installer}
        updateInstallerField={updateInstallerField}
        hasExistingVersions={hasExistingVersions}
        packageFileName={packageFileName}
        analyzedZip={analyzedZip}
        packageFileError={packageFileError}
        packageFileImporting={packageFileImporting}
        appliedSummaryText={appliedSummaryText}
        applyInstallStepsFlag={applyInstallStepsFlag}
        onApplyInstallStepsFlagChange={onApplyInstallStepsFlagChange}
        applyUninstallStepsFlag={applyUninstallStepsFlag}
        onApplyUninstallStepsFlagChange={onApplyUninstallStepsFlagChange}
        applyVersionFlag={applyVersionFlag}
        onApplyVersionFlagChange={onApplyVersionFlagChange}
        groupByFolder={groupByFolder}
        onGroupByFolderChange={onGroupByFolderChange}
        versionApplyMode={versionApplyMode}
        onVersionApplyModeChange={onVersionApplyModeChange}
        zipVersionName={zipVersionName}
        onZipVersionNameChange={onZipVersionNameChange}
        onSelectPackageFile={onSelectPackageFile}
        onAnalyzeDirectUrl={onAnalyzeDirectUrl}
        onToggleZipItemSelected={onToggleZipItemSelected}
        onToggleZipItemIncludeInVersion={onToggleZipItemIncludeInVersion}
        onUpdateZipItemTargetBase={onUpdateZipItemTargetBase}
        onUpdateZipItemRelativePath={onUpdateZipItemRelativePath}
        onApplyAnalyzedZip={onApplyAnalyzedZip}
        githubQuickUrlInput={githubQuickUrlInput}
        githubQuickUrlStatus={githubQuickUrlStatus}
        githubPackagePageRepoLabel={githubPackagePageRepoLabel}
        githubReleasesLoading={githubReleasesLoading}
        githubReleasesError={githubReleasesError}
        githubFetchedResult={githubFetchedResult}
        githubSelectedAssetName={githubSelectedAssetName}
        githubPatternEvaluation={githubPatternEvaluation}
        githubMatchedAssetDownload={githubMatchedAssetDownload}
        onGithubQuickUrlInputChange={onGithubQuickUrlInputChange}
        onGithubApplyQuickUrl={onGithubApplyQuickUrl}
        onGithubApplyFromPackagePageUrl={onGithubApplyFromPackagePageUrl}
        onGithubFieldChange={onGithubFieldChange}
        onGithubFetchReleases={onGithubFetchReleases}
        onGithubSelectReleaseAsset={onGithubSelectReleaseAsset}
        onGithubAnalyzeMatchedAsset={onGithubAnalyzeMatchedAsset}
      />

      <InstallStepsSection
        installer={installer}
        installListRef={installListRef}
        addInstallStep={addInstallStep}
        removeInstallStep={removeInstallStep}
        startHandleDrag={startHandleDrag}
        updateInstallStep={updateInstallStep}
      />

      <UninstallStepsSection
        installer={installer}
        uninstallListRef={uninstallListRef}
        addUninstallStep={addUninstallStep}
        removeUninstallStep={removeUninstallStep}
        startHandleDrag={startHandleDrag}
        updateUninstallStep={updateUninstallStep}
        onSyncUninstallFromInstall={onSyncUninstallFromInstall}
      />
    </section>
  );
});

export default PackageInstallerSection;
