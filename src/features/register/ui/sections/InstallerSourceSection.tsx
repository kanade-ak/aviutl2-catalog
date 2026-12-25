/** インストーラーのソースコンポーネントと ZIP / .au2pkg.zip 一括自動生成 UI */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@/components/ui/Alert';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { CheckCircle2, Download, FileArchive, Loader2, Sparkles } from 'lucide-react';
import { INSTALLER_SOURCES } from '../../model/form';
import {
  getArchiveFileName,
  getRelativeInstallSubdir,
  ZIP_TARGET_BASE_OPTIONS,
  type ZipEntryCategory,
  type ZipImportTargetBase,
} from '../../model/zipPackageImport';
import type { PackageInstallerSectionProps } from '../types';
import SegmentedOptionGroup from '../components/SegmentedOptionGroup';
import GitHubReleaseAssistant from './GitHubReleaseAssistant';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

type InstallerSourceSectionProps = Pick<
  PackageInstallerSectionProps,
  | 'installer'
  | 'updateInstallerField'
  | 'hasExistingVersions'
  | 'packageFileName'
  | 'analyzedZip'
  | 'packageFileError'
  | 'packageFileImporting'
  | 'appliedSummaryText'
  | 'applyInstallStepsFlag'
  | 'onApplyInstallStepsFlagChange'
  | 'applyUninstallStepsFlag'
  | 'onApplyUninstallStepsFlagChange'
  | 'applyVersionFlag'
  | 'onApplyVersionFlagChange'
  | 'groupByFolder'
  | 'onGroupByFolderChange'
  | 'versionApplyMode'
  | 'onVersionApplyModeChange'
  | 'zipVersionName'
  | 'onZipVersionNameChange'
  | 'onSelectPackageFile'
  | 'onAnalyzeDirectUrl'
  | 'onToggleZipItemSelected'
  | 'onToggleZipItemIncludeInVersion'
  | 'onUpdateZipItemTargetBase'
  | 'onUpdateZipItemRelativePath'
  | 'onApplyAnalyzedZip'
  | 'githubQuickUrlInput'
  | 'githubQuickUrlStatus'
  | 'githubPackagePageRepoLabel'
  | 'githubReleasesLoading'
  | 'githubReleasesError'
  | 'githubFetchedResult'
  | 'githubSelectedAssetName'
  | 'githubPatternEvaluation'
  | 'githubMatchedAssetDownload'
  | 'onGithubQuickUrlInputChange'
  | 'onGithubApplyQuickUrl'
  | 'onGithubApplyFromPackagePageUrl'
  | 'onGithubFieldChange'
  | 'onGithubFetchReleases'
  | 'onGithubSelectReleaseAsset'
  | 'onGithubAnalyzeMatchedAsset'
>;

function formatCategoryBadge(category: ZipEntryCategory): { label: string; className: string } {
  switch (category) {
    case 'plugin':
      return {
        label: 'Plugin',
        className:
          'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-200',
      };
    case 'script':
      return {
        label: 'Script',
        className:
          'border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-800 dark:bg-purple-900/30 dark:text-purple-200',
      };
    case 'language':
      return {
        label: 'Lang',
        className:
          'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200',
      };
    case 'data':
      return {
        label: 'Data',
        className:
          'border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-900/30 dark:text-teal-200',
      };
    case 'asset':
      return {
        label: 'Asset',
        className:
          'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
      };
    case 'installer':
      return {
        label: 'EXE',
        className:
          'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-200',
      };
    case 'doc':
      return {
        label: 'Doc',
        className:
          'border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500',
      };
    default:
      return {
        label: 'Other',
        className:
          'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
      };
  }
}

export default function InstallerSourceSection({
  installer,
  updateInstallerField,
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
}: InstallerSourceSectionProps) {
  const { t } = useTranslation('register');
  const installerSourceOptions = useMemo(
    () =>
      INSTALLER_SOURCES.map((option) => ({
        value: option.value,
        label:
          option.value === 'googleDrive'
            ? t('installer.sourceTypes.googleDrive')
            : t(`installer.sourceTypes.${option.value}`),
      })),
    [t],
  );

  const selectedCount = useMemo(
    () => (analyzedZip ? analyzedZip.items.filter((item) => item.selected).length : 0),
    [analyzedZip],
  );
  const versionHashCount = useMemo(
    () => (analyzedZip ? analyzedZip.items.filter((item) => item.selected && item.includeInVersion).length : 0),
    [analyzedZip],
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className={text.labelSm}>{t('installer.downloadSource')}</div>
        <SegmentedOptionGroup
          value={installer.sourceType}
          options={installerSourceOptions}
          onChange={(value) => updateInstallerField('sourceType', value)}
          ariaLabel={t('installer.downloadSource')}
        />
      </div>
      <div className={cn(surface.panel, 'p-4')}>
        {installer.sourceType === 'directUrl' && (
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="installer-direct-url">
              {t('installer.directUrl')}
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="installer-direct-url"
                value={installer.directUrl}
                onChange={(e) => updateInstallerField('directUrl', e.target.value)}
                placeholder="https://example.com/plugin.zip または https://.../Sample.aui2"
                className="flex-1"
              />
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={onAnalyzeDirectUrl}
                disabled={packageFileImporting || !/^https:\/\//i.test(installer.directUrl.trim())}
                className="shrink-0"
              >
                {packageFileImporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                <span>{packageFileImporting ? t('installer.packageFileAnalyzing') : 'URLから取得して解析'}</span>
              </Button>
            </div>
            <p className={text.mutedXs}>
              ZIP / .au2pkg.zip に加え、.aui2 / .auf2 / .dll / .anm2 などの単体ファイル URL
              からも手順・バージョン・xxh128 を自動解析できます。
            </p>
          </div>
        )}
        {installer.sourceType === 'booth' && (
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="installer-booth-url">
              {t('installer.boothUrl')}
            </label>
            <input
              id="installer-booth-url"
              value={installer.boothUrl}
              onChange={(e) => updateInstallerField('boothUrl', e.target.value)}
              placeholder={t('installer.boothPlaceholder')}
            />
          </div>
        )}
        {installer.sourceType === 'githubRelease' && (
          <GitHubReleaseAssistant
            installer={installer}
            quickUrlInput={githubQuickUrlInput}
            quickUrlStatus={githubQuickUrlStatus}
            packagePageGitHubRepoLabel={githubPackagePageRepoLabel}
            releasesLoading={githubReleasesLoading}
            releasesError={githubReleasesError}
            fetchedResult={githubFetchedResult}
            selectedAssetName={githubSelectedAssetName}
            patternEvaluation={githubPatternEvaluation}
            matchedAssetDownload={githubMatchedAssetDownload}
            packageFileImporting={packageFileImporting}
            onQuickUrlInputChange={onGithubQuickUrlInputChange}
            onApplyQuickUrl={onGithubApplyQuickUrl}
            onApplyFromPackagePageUrl={onGithubApplyFromPackagePageUrl}
            onGitHubFieldChange={onGithubFieldChange}
            onPatternChange={(value) => updateInstallerField('githubPattern', value)}
            onFetchReleases={onGithubFetchReleases}
            onSelectReleaseAsset={onGithubSelectReleaseAsset}
            onAnalyzeMatchedAsset={onGithubAnalyzeMatchedAsset}
          />
        )}
        {installer.sourceType === 'googleDrive' && (
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="installer-google-drive-id">
              {t('installer.googleDriveId')}
            </label>
            <input
              id="installer-google-drive-id"
              value={installer.googleDriveId}
              onChange={(e) => updateInstallerField('googleDriveId', e.target.value)}
              placeholder={t('installer.googleDrivePlaceholder')}
            />
          </div>
        )}
        <div className="mt-4 space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700">
          <label className={text.labelSm} htmlFor="installer-download-sha256">
            {t('installer.downloadSha256')}
          </label>
          <input
            id="installer-download-sha256"
            value={installer.downloadSha256}
            onChange={(event) => updateInstallerField('downloadSha256', event.target.value)}
            placeholder="64桁の16進数（任意）"
            spellCheck={false}
            className="font-mono"
          />
          <p className={text.mutedXs}>{t('installer.downloadSha256Hint')}</p>
        </div>
      </div>

      <div className={cn(surface.panelSubtle, 'space-y-4 p-4')}>
        <div className={layout.rowBetweenWrapGap2}>
          <div className="space-y-1">
            <div className={cn(layout.inlineGap2, text.labelSm)}>
              <FileArchive size={16} className="text-blue-500" />
              <span>ZIP / 単体ファイルから手順・バージョン・xxh128 を一括生成</span>
            </div>
            <p className={text.bodySmMuted}>
              配布用 ZIP (.zip / .au2pkg.zip) やプラグイン・スクリプト単体 (.aui2 / .auf2 / .dll / .anm2 等)
              を選択（または上の直接URL / GitHub Release から取得）すると、コピー先・削除手順・バージョン検出用 xxh128
              ハッシュを自動解析します。
            </p>
          </div>
        </div>

        <div className={layout.wrapItemsGap2}>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={onSelectPackageFile}
            disabled={packageFileImporting}
          >
            <FileArchive size={15} />
            <span>
              {packageFileImporting ? t('installer.packageFileAnalyzing') : 'ファイルを選択して解析 (ZIP / 単体)'}
            </span>
          </Button>
          {packageFileName && (
            <span className="rounded-md bg-white px-2.5 py-1 font-mono text-xs text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
              {packageFileName}
            </span>
          )}
        </div>

        {analyzedZip && (
          <div className={cn(surface.panel, 'space-y-4 p-4')}>
            <div className={layout.rowBetweenWrapGap2}>
              <div className={layout.wrapItemsGap2}>
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  解析結果: 全 {analyzedZip.items.length} 件（コピー対象 {selectedCount} 件 / xxh128 登録{' '}
                  {versionHashCount} 件）
                </span>
                {!analyzedZip.isArchive && (
                  <Badge
                    shape="rounded"
                    size="xxs"
                    className="border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200"
                  >
                    単体ファイル（ZIP展開なし）
                  </Badge>
                )}
                {analyzedZip.isAu2pkg && (
                  <Badge
                    shape="rounded"
                    size="xxs"
                    className="border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-200"
                  >
                    .au2pkg.zip
                  </Badge>
                )}
                {analyzedZip.sourceLabel && (
                  <Badge
                    shape="rounded"
                    size="xxs"
                    className="border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {analyzedZip.sourceLabel}
                  </Badge>
                )}
                {analyzedZip.strippedWrapperDir && (
                  <Badge
                    shape="rounded"
                    size="xxs"
                    className="border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    先頭フォルダ検出: {analyzedZip.strippedWrapperDir}/
                  </Badge>
                )}
              </div>
            </div>

            {analyzedZip.detectedSingleExecutable && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
                単体の実行ファイル (.exe) です。インストーラー形式の場合はコピーではなく `EXE実行 (run)` や `7zを展開
                (extractSfx)` を設定してください。
              </div>
            )}

            {analyzedZip.detectedAuoSetupPath && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
                `auo_setup` 実行ファイル ({analyzedZip.detectedAuoSetupPath})
                が含まれています。必要に応じてインストール手順を調整してください。
              </div>
            )}

            <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                  <tr>
                    <th className="w-10 px-2 py-2 text-center">配置</th>
                    <th className="w-14 px-2 py-2 text-center">xxh128</th>
                    <th className="px-2 py-2">{analyzedZip.isArchive ? 'ZIP内パス' : 'ファイル名'}</th>
                    <th className="w-40 px-2 py-2">配置先ベース</th>
                    <th className="w-56 px-2 py-2">{t('installer.zipSubdirColumn')}</th>
                    <th className="w-24 px-2 py-2">ハッシュ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {analyzedZip.items.map((item) => {
                    const badge = formatCategoryBadge(item.category);
                    return (
                      <tr
                        key={item.key}
                        className={cn(
                          'transition-colors',
                          item.selected
                            ? 'bg-white dark:bg-slate-900'
                            : 'bg-slate-50/70 opacity-60 dark:bg-slate-900/40',
                        )}
                      >
                        <td className="px-2 py-1.5 text-center">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={(e) => onToggleZipItemSelected(item.key, e.target.checked)}
                            aria-label={`${item.archivePath} をコピー対象に含める`}
                          />
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          <input
                            type="checkbox"
                            checked={item.includeInVersion}
                            disabled={!item.selected}
                            onChange={(e) => onToggleZipItemIncludeInVersion(item.key, e.target.checked)}
                            aria-label={`${item.archivePath} をバージョン検出ファイルに含める`}
                          />
                        </td>
                        <td className="max-w-[220px] px-2 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <Badge shape="rounded" size="xxs" className={cn('shrink-0', badge.className)}>
                              {badge.label}
                            </Badge>
                            <span className="truncate font-mono text-[11px]" title={item.archivePath}>
                              {item.archivePath}
                            </span>
                          </div>
                        </td>
                        <td className="px-2 py-1.5">
                          <select
                            value={item.targetBase}
                            disabled={!item.selected}
                            onChange={(e) => onUpdateZipItemTargetBase(item.key, e.target.value as ZipImportTargetBase)}
                            className="!py-1 !text-[11px] font-mono"
                          >
                            {ZIP_TARGET_BASE_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1 font-mono text-[11px]">
                            <input
                              value={getRelativeInstallSubdir(item.relativeInstallPath)}
                              disabled={!item.selected}
                              placeholder={t('installer.zipSubdirPlaceholder')}
                              onChange={(e) => onUpdateZipItemRelativePath(item.key, e.target.value)}
                              className="min-w-0 flex-1 !py-1 !text-[11px] font-mono"
                            />
                            <span
                              className="max-w-[110px] shrink-0 truncate text-slate-500 dark:text-slate-400"
                              title={getArchiveFileName(item.archivePath)}
                            >
                              /{getArchiveFileName(item.archivePath)}
                            </span>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          <span title={item.xxh128}>{item.xxh128.slice(0, 10)}…</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid gap-3 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50 md:grid-cols-2">
              <div className="space-y-2">
                <div className={text.labelXsSemibold}>反映する項目</div>
                <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-700 dark:text-slate-200">
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={applyInstallStepsFlag}
                      onChange={(e) => onApplyInstallStepsFlagChange(e.target.checked)}
                    />
                    <span>インストール手順</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={applyUninstallStepsFlag}
                      onChange={(e) => onApplyUninstallStepsFlagChange(e.target.checked)}
                    />
                    <span>アンインストール手順</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={applyVersionFlag}
                      onChange={(e) => onApplyVersionFlagChange(e.target.checked)}
                    />
                    <span>バージョン＋xxh128</span>
                  </label>
                  {analyzedZip.isArchive && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={groupByFolder}
                        disabled={!applyInstallStepsFlag}
                        onChange={(e) => onGroupByFolderChange(e.target.checked)}
                      />
                      <span>同フォルダのコピーをまとめる</span>
                    </label>
                  )}
                </div>
              </div>

              {applyVersionFlag && (
                <div className="space-y-2">
                  <div className={text.labelXsSemibold}>バージョン欄への反映方法</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={zipVersionName}
                      onChange={(e) => onZipVersionNameChange(e.target.value)}
                      placeholder="例: v1.0.0"
                      className="!w-36 !bg-white !py-1 !text-xs dark:!bg-slate-900"
                    />
                    <select
                      value={versionApplyMode}
                      onChange={(e) => onVersionApplyModeChange(e.target.value as 'add' | 'updateLatest')}
                      className="!w-auto !bg-white !py-1 !text-xs dark:!bg-slate-900"
                    >
                      <option value="add">新しいバージョンとして追加</option>
                      {hasExistingVersions && <option value="updateLatest">最新バージョンに上書き</option>}
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div className={layout.rowBetweenWrapGap2}>
              <Button
                variant="primary"
                size="sm"
                type="button"
                onClick={onApplyAnalyzedZip}
                disabled={selectedCount === 0}
              >
                <Sparkles size={15} />
                <span>手順とバージョン (xxh128) に一括反映</span>
              </Button>
              {appliedSummaryText && (
                <div className={cn(layout.inlineGap1, 'text-xs font-medium text-emerald-600 dark:text-emerald-400')}>
                  <CheckCircle2 size={14} />
                  <span>{appliedSummaryText}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {packageFileError && <Alert variant="danger">{packageFileError}</Alert>}
      </div>
    </div>
  );
}
