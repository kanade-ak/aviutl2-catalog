/** GitHub Release 設定補助 UI (URL 解析/リリースアセット選択/正規表現検証) */
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import Badge from '@/components/ui/Badge';
import Button, { buttonVariants } from '@/components/ui/Button';
import { grid, layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import type { GitHubReleaseFetchResult, PatternEvaluationResult } from '../../model/githubReleaseHelper';
import type { RegisterInstallerState } from '../../model/types';
import type { GitHubMatchedAssetDownload, GitHubQuickUrlStatus } from '../hooks/useRegisterGitHubReleaseHelper';

const autoUpdateStatusUrl =
  'https://github.com/Neosku/aviutl2-catalog-data/blob/main/%E3%83%91%E3%83%83%E3%82%B1%E3%83%BC%E3%82%B8.md';

function formatAssetSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatPublishedDate(raw: string, locale: string): string {
  if (!raw) return '';
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return '';
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(ts));
  } catch {
    return '';
  }
}

export interface GitHubReleaseAssistantProps {
  installer: RegisterInstallerState;
  quickUrlInput: string;
  quickUrlStatus: GitHubQuickUrlStatus | null;
  packagePageGitHubRepoLabel: string;
  releasesLoading: boolean;
  releasesError: string;
  fetchedResult: GitHubReleaseFetchResult | null;
  selectedAssetName: string;
  patternEvaluation: PatternEvaluationResult | null;
  matchedAssetDownload: GitHubMatchedAssetDownload | null;
  packageFileImporting: boolean;
  onQuickUrlInputChange: (value: string) => void;
  onApplyQuickUrl: () => void;
  onApplyFromPackagePageUrl: () => void;
  onGitHubFieldChange: (field: 'githubOwner' | 'githubRepo', value: string) => void;
  onPatternChange: (value: string) => void;
  onFetchReleases: () => void;
  onSelectReleaseAsset: (assetName: string) => void;
  onAnalyzeMatchedAsset: () => void;
}

export default function GitHubReleaseAssistant({
  installer,
  quickUrlInput,
  quickUrlStatus,
  packagePageGitHubRepoLabel,
  releasesLoading,
  releasesError,
  fetchedResult,
  selectedAssetName,
  patternEvaluation,
  matchedAssetDownload,
  packageFileImporting,
  onQuickUrlInputChange,
  onApplyQuickUrl,
  onApplyFromPackagePageUrl,
  onGitHubFieldChange,
  onPatternChange,
  onFetchReleases,
  onSelectReleaseAsset,
  onAnalyzeMatchedAsset,
}: GitHubReleaseAssistantProps) {
  const { t, i18n } = useTranslation('register');
  const canFetchReleases = Boolean(installer.githubOwner.trim() && installer.githubRepo.trim()) && !releasesLoading;
  const targetRelease = fetchedResult?.targetRelease ?? null;
  const targetMatch = patternEvaluation?.valid ? patternEvaluation.targetMatch : null;
  const targetMatchedSet = new Set(targetMatch?.matchedAssets ?? []);
  const firstMatchedAsset = targetMatch?.matchedAssets[0] ?? '';

  const pastChecks = (patternEvaluation?.valid ? patternEvaluation.releaseChecks : []).slice(0, 6);
  const pastMatchedCount = pastChecks.filter((check) => check.status === 'match').length;

  const handleQuickUrlKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    onApplyQuickUrl();
  };

  return (
    <div className="space-y-4">
      <div className={cn(surface.panelRoundedSubtle, 'space-y-2.5 p-3')}>
        <div className={layout.rowBetweenWrapGap2}>
          <label className={cn(layout.inlineGap1_5, text.labelXsSemibold)} htmlFor="installer-github-quick-url">
            <Link2 size={14} className="text-blue-500" />
            <span>{t('installer.githubHelper.quickUrlTitle')}</span>
          </label>
          {packagePageGitHubRepoLabel && (
            <Button variant="secondary" size="xs" type="button" onClick={onApplyFromPackagePageUrl}>
              <Sparkles size={13} />
              <span>{t('installer.githubHelper.usePackagePageUrl', { repo: packagePageGitHubRepoLabel })}</span>
            </Button>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="installer-github-quick-url"
            value={quickUrlInput}
            onChange={(e) => onQuickUrlInputChange(e.target.value)}
            onKeyDown={handleQuickUrlKeyDown}
            placeholder={t('installer.githubHelper.quickUrlPlaceholder')}
            className="flex-1 !bg-white dark:!bg-slate-900"
          />
          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={onApplyQuickUrl}
            disabled={!quickUrlInput.trim()}
            className="shrink-0"
          >
            <span>{t('installer.githubHelper.applyUrl')}</span>
          </Button>
        </div>
        <p className={text.mutedXs}>{t('installer.githubHelper.quickUrlHint')}</p>
        {quickUrlStatus && (
          <div
            className={cn(
              layout.inlineGap1_5,
              'text-xs font-medium',
              quickUrlStatus.tone === 'success'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400',
            )}
          >
            {quickUrlStatus.tone === 'success' ? (
              <CheckCircle2 size={14} className="shrink-0" />
            ) : (
              <AlertCircle size={14} className="shrink-0" />
            )}
            <span>{quickUrlStatus.text}</span>
          </div>
        )}
      </div>

      <div className={grid.twoCol}>
        <div className="space-y-2">
          <label className={text.labelSm} htmlFor="installer-github-owner">
            {t('installer.githubOwner')}
          </label>
          <input
            id="installer-github-owner"
            value={installer.githubOwner}
            onChange={(e) => onGitHubFieldChange('githubOwner', e.target.value)}
            placeholder={t('installer.githubOwnerPlaceholder')}
          />
        </div>
        <div className="space-y-2">
          <label className={text.labelSm} htmlFor="installer-github-repo">
            {t('installer.githubRepo')}
          </label>
          <input
            id="installer-github-repo"
            value={installer.githubRepo}
            onChange={(e) => onGitHubFieldChange('githubRepo', e.target.value)}
            placeholder={t('installer.githubRepoPlaceholder')}
          />
        </div>
      </div>

      <div className={cn(surface.panelRoundedSubtle, 'space-y-3 p-3')}>
        <div className={layout.rowBetweenWrapGap2}>
          <div className="space-y-0.5">
            <div className={text.labelXsSemibold}>{t('installer.githubHelper.assetPickerTitle')}</div>
            <p className={text.mutedXs}>{t('installer.githubHelper.assetPickerHint')}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={onFetchReleases}
            disabled={!canFetchReleases}
            className="shrink-0"
          >
            {releasesLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            <span>
              {releasesLoading ? t('installer.githubHelper.fetching') : t('installer.githubHelper.fetchReleases')}
            </span>
          </Button>
        </div>

        {releasesError && <Alert variant="danger">{releasesError}</Alert>}

        {targetRelease && (
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
            <div className={layout.rowBetweenWrapGap2}>
              <div className={cn(layout.wrapItemsGap2, 'text-xs')}>
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  {t('installer.githubHelper.targetReleaseLabel', {
                    tag: targetRelease.tagName || targetRelease.name,
                  })}
                </span>
                {targetRelease.prerelease && (
                  <Badge
                    shape="rounded"
                    size="xxs"
                    className="border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200"
                  >
                    prerelease
                  </Badge>
                )}
                {targetRelease.publishedAt && (
                  <span className="text-slate-400 dark:text-slate-500">
                    {formatPublishedDate(targetRelease.publishedAt, i18n.language)}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('installer.githubHelper.assetCount', { count: targetRelease.assets.length })}
              </span>
            </div>

            {targetRelease.assets.length > 0 ? (
              <div className="space-y-1.5">
                {targetRelease.assets.map((asset) => {
                  const isMatched = targetMatchedSet.has(asset.name);
                  const isMultiMatch = isMatched && targetMatch?.status === 'multiple';
                  const isFirstWinner = isMultiMatch && asset.name === firstMatchedAsset;
                  const isPicked = selectedAssetName === asset.name;
                  const sizeText = formatAssetSize(asset.size);
                  return (
                    <button
                      key={asset.name}
                      type="button"
                      onClick={() => onSelectReleaseAsset(asset.name)}
                      className={cn(
                        'group flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors',
                        isMatched && !isMultiMatch
                          ? 'border-emerald-300 bg-emerald-50/70 dark:border-emerald-800/80 dark:bg-emerald-950/30'
                          : isMultiMatch
                            ? 'border-amber-300 bg-amber-50/70 dark:border-amber-800/80 dark:bg-amber-950/30'
                            : isPicked
                              ? 'border-blue-400 bg-blue-50/60 dark:border-blue-600/60 dark:bg-blue-950/30'
                              : 'border-slate-200 bg-slate-50/60 hover:border-blue-400 hover:bg-blue-50/40 dark:border-slate-800 dark:bg-slate-800/40 dark:hover:border-blue-500 dark:hover:bg-blue-950/20',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {asset.name}
                        </div>
                        {sizeText && <div className="text-[11px] text-slate-500 dark:text-slate-400">{sizeText}</div>}
                      </div>
                      <div className={cn(layout.inlineGap1_5, 'shrink-0')}>
                        {isMatched && !isMultiMatch ? (
                          <Badge
                            shape="rounded"
                            size="xxs"
                            className="border border-emerald-300 bg-emerald-100 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                          >
                            {t('installer.githubHelper.badgeMatched')}
                          </Badge>
                        ) : isMultiMatch ? (
                          <Badge
                            shape="rounded"
                            size="xxs"
                            className="border border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800 dark:bg-amber-900/50 dark:text-amber-200"
                          >
                            {isFirstWinner
                              ? t('installer.githubHelper.badgeFirstMatch')
                              : t('installer.githubHelper.badgeMultiMatch')}
                          </Badge>
                        ) : (
                          <span className="text-[11px] font-medium text-blue-600 opacity-80 group-hover:opacity-100 dark:text-blue-400">
                            {t('installer.githubHelper.clickToGenerate')}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
                {t('installer.githubHelper.noAssetsInRelease')}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <label className={text.labelSm} htmlFor="installer-github-pattern">
          {t('installer.githubPattern')}
        </label>
        <input
          id="installer-github-pattern"
          value={installer.githubPattern}
          onChange={(e) => onPatternChange(e.target.value)}
          placeholder="^aviutl_plugin_.*\.zip$"
          className="font-mono"
        />
        <p className={text.mutedXs}>{t('installer.githubPatternHint')}</p>

        {patternEvaluation && !patternEvaluation.valid && patternEvaluation.error && (
          <div className={cn(layout.inlineGap1_5, 'text-xs font-medium text-red-600 dark:text-red-400')}>
            <AlertCircle size={14} className="shrink-0" />
            <span>{t('installer.githubHelper.regexInvalid', { detail: patternEvaluation.error })}</span>
          </div>
        )}

        {patternEvaluation?.valid && targetMatch && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
            {targetMatch.status === 'match' && (
              <div className={cn(layout.inlineGap1_5, 'text-xs font-semibold text-emerald-700 dark:text-emerald-300')}>
                <CheckCircle2 size={14} className="shrink-0" />
                <span>
                  {t('installer.githubHelper.verifyMatchOne', {
                    tag: targetMatch.tagName || targetMatch.name,
                    asset: targetMatch.matchedAssets[0],
                  })}
                </span>
              </div>
            )}
            {targetMatch.status === 'multiple' && (
              <div className={cn(layout.inlineGap1_5, 'text-xs font-semibold text-amber-700 dark:text-amber-300')}>
                <TriangleAlert size={14} className="shrink-0" />
                <span>
                  {t('installer.githubHelper.verifyMatchMultiple', {
                    tag: targetMatch.tagName || targetMatch.name,
                    count: targetMatch.matchedAssets.length,
                    first: targetMatch.matchedAssets[0],
                  })}
                </span>
              </div>
            )}
            {targetMatch.status === 'none' && (
              <div className={cn(layout.inlineGap1_5, 'text-xs font-semibold text-red-600 dark:text-red-400')}>
                <AlertCircle size={14} className="shrink-0" />
                <span>
                  {t('installer.githubHelper.verifyMatchNone', {
                    tag: targetMatch.tagName || targetMatch.name,
                  })}
                </span>
              </div>
            )}

            {pastChecks.length > 1 && (
              <div className="space-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {t('installer.githubHelper.recentReleasesCheck', {
                    matched: pastMatchedCount,
                    total: pastChecks.length,
                  })}
                </div>
                <div className="space-y-1">
                  {pastChecks.map((check) => (
                    <div key={check.id} className="flex items-center gap-2 text-[11px]">
                      <span
                        className={cn(
                          'inline-block w-3 shrink-0 text-center font-bold',
                          check.status === 'match'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : check.status === 'multiple'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-400 dark:text-slate-500',
                        )}
                      >
                        {check.status === 'match' ? '✓' : check.status === 'multiple' ? '!' : '×'}
                      </span>
                      <span className="w-24 shrink-0 truncate font-mono text-slate-600 dark:text-slate-300">
                        {check.tagName || check.name}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-slate-500 dark:text-slate-400">
                        {check.matchedAssets.length > 0
                          ? check.matchedAssets.join(', ')
                          : t('installer.githubHelper.noMatchShort')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {matchedAssetDownload && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-blue-50/60 px-3 py-2.5 dark:border-blue-900/60 dark:bg-blue-950/25">
            <div className="min-w-0 flex-1 text-xs text-slate-700 dark:text-slate-200">
              <span className="font-mono font-semibold">{matchedAssetDownload.assetName}</span>
              {matchedAssetDownload.tagName && (
                <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  ({matchedAssetDownload.tagName})
                </span>
              )}
            </div>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={onAnalyzeMatchedAsset}
              disabled={packageFileImporting}
              className="shrink-0"
            >
              {packageFileImporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span>
                {packageFileImporting
                  ? t('installer.packageFileAnalyzing')
                  : t('installer.githubHelper.analyzeAsset', { asset: matchedAssetDownload.assetName })}
              </span>
            </Button>
          </div>
        )}
      </div>

      <div className={cn(surface.panelRoundedSubtle, 'space-y-3 p-3')}>
        <p className={text.bodySmMuted}>{t('installer.githubAutoUpdateHint')}</p>
        <a
          className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'w-fit')}
          href={autoUpdateStatusUrl}
          target="_blank"
          rel="noreferrer noopener"
        >
          <ExternalLink size={14} />
          {t('installer.githubAutoUpdateLink')}
        </a>
      </div>
    </div>
  );
}
