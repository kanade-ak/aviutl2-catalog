/** GitHub Release 設定補助 (URL 解析/リリース取得/正規表現生成/一致検証) を管理する hook */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  evaluateGitHubAssetPattern,
  fetchGitHubReleasesForRegister,
  generateGitHubAssetPattern,
  parseGitHubUrl,
  type GitHubReleaseFetchResult,
  type PatternEvaluationResult,
} from '../../model/githubReleaseHelper';
import { getErrorMessage } from '../../model/helpers';
import type { RegisterInstallerState } from '../../model/types';

export interface GitHubQuickUrlStatus {
  tone: 'success' | 'error';
  text: string;
}

export interface GitHubMatchedAssetDownload {
  assetName: string;
  downloadUrl: string;
  tagName: string;
  publishedAt: string;
}

interface PastedAssetDownload {
  owner: string;
  repo: string;
  assetName: string;
  downloadUrl: string;
  tagName: string;
}

interface UseRegisterGitHubReleaseHelperArgs {
  githubOwner: string;
  githubRepo: string;
  githubPattern: string;
  packagePageUrl: string;
  updateInstallerFields: (
    patch: Partial<Pick<RegisterInstallerState, 'githubOwner' | 'githubRepo' | 'githubPattern'>>,
  ) => void;
}

export default function useRegisterGitHubReleaseHelper({
  githubOwner,
  githubRepo,
  githubPattern,
  packagePageUrl,
  updateInstallerFields,
}: UseRegisterGitHubReleaseHelperArgs) {
  const { t } = useTranslation('register');
  const [quickUrlInput, setQuickUrlInput] = useState('');
  const [quickUrlStatus, setQuickUrlStatus] = useState<GitHubQuickUrlStatus | null>(null);
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [releasesError, setReleasesError] = useState('');
  const [fetchedResult, setFetchedResult] = useState<GitHubReleaseFetchResult | null>(null);
  const [selectedAssetName, setSelectedAssetName] = useState('');
  const [pastedAssetDownload, setPastedAssetDownload] = useState<PastedAssetDownload | null>(null);
  const fetchSeqRef = useRef(0);

  const packagePageGitHubInfo = useMemo(() => parseGitHubUrl(packagePageUrl), [packagePageUrl]);

  const isFetchedForCurrentRepo = useMemo(() => {
    if (!fetchedResult) return false;
    return (
      fetchedResult.owner.toLowerCase() === githubOwner.trim().toLowerCase() &&
      fetchedResult.repo.toLowerCase() === githubRepo.trim().toLowerCase()
    );
  }, [fetchedResult, githubOwner, githubRepo]);

  const activeFetchedResult = isFetchedForCurrentRepo ? fetchedResult : null;

  const patternEvaluation = useMemo<PatternEvaluationResult | null>(() => {
    const trimmed = githubPattern.trim();
    if (!trimmed) return null;
    return evaluateGitHubAssetPattern(trimmed, activeFetchedResult?.releases ?? []);
  }, [activeFetchedResult, githubPattern]);

  const matchedAssetDownload = useMemo<GitHubMatchedAssetDownload | null>(() => {
    const targetRelease = activeFetchedResult?.targetRelease;
    const firstMatchedName = patternEvaluation?.valid ? patternEvaluation.targetMatch?.matchedAssets[0] : '';
    if (targetRelease && firstMatchedName) {
      const matched = targetRelease.assets.find((asset) => asset.name === firstMatchedName);
      if (matched?.downloadUrl) {
        return {
          assetName: matched.name,
          downloadUrl: matched.downloadUrl,
          tagName: targetRelease.tagName || targetRelease.name,
          publishedAt: targetRelease.publishedAt,
        };
      }
    }
    if (
      pastedAssetDownload &&
      pastedAssetDownload.owner.toLowerCase() === githubOwner.trim().toLowerCase() &&
      pastedAssetDownload.repo.toLowerCase() === githubRepo.trim().toLowerCase() &&
      pastedAssetDownload.downloadUrl
    ) {
      const trimmedPattern = githubPattern.trim();
      if (!trimmedPattern) {
        return {
          assetName: pastedAssetDownload.assetName,
          downloadUrl: pastedAssetDownload.downloadUrl,
          tagName: pastedAssetDownload.tagName,
          publishedAt: '',
        };
      }
      try {
        if (new RegExp(trimmedPattern).test(pastedAssetDownload.assetName)) {
          return {
            assetName: pastedAssetDownload.assetName,
            downloadUrl: pastedAssetDownload.downloadUrl,
            tagName: pastedAssetDownload.tagName,
            publishedAt: '',
          };
        }
      } catch {}
    }
    return null;
  }, [activeFetchedResult, githubOwner, githubPattern, githubRepo, pastedAssetDownload, patternEvaluation]);

  const resetGitHubHelper = useCallback(() => {
    fetchSeqRef.current += 1;
    setQuickUrlInput('');
    setQuickUrlStatus(null);
    setReleasesLoading(false);
    setReleasesError('');
    setFetchedResult(null);
    setSelectedAssetName('');
    setPastedAssetDownload(null);
  }, []);

  const fetchReleases = useCallback(
    async (overrideOwner?: string, overrideRepo?: string) => {
      const owner = String(overrideOwner ?? githubOwner).trim();
      const repo = String(overrideRepo ?? githubRepo).trim();
      if (!owner || !repo) {
        setReleasesError(t('installer.githubHelper.ownerRepoRequired'));
        return;
      }
      const seq = fetchSeqRef.current + 1;
      fetchSeqRef.current = seq;
      setReleasesLoading(true);
      setReleasesError('');
      try {
        const result = await fetchGitHubReleasesForRegister(owner, repo);
        if (fetchSeqRef.current !== seq) return;
        setFetchedResult(result);
        setSelectedAssetName('');
      } catch (err: unknown) {
        if (fetchSeqRef.current !== seq) return;
        setReleasesError(getErrorMessage(err));
      } finally {
        if (fetchSeqRef.current === seq) {
          setReleasesLoading(false);
        }
      }
    },
    [githubOwner, githubRepo, t],
  );

  const applyParsedGitHubUrl = useCallback(
    (rawUrl: string, options: { autoFetch?: boolean } = {}) => {
      const parsed = parseGitHubUrl(rawUrl);
      if (!parsed) {
        setQuickUrlStatus({
          tone: 'error',
          text: t('installer.githubHelper.invalidUrl'),
        });
        return false;
      }

      if (parsed.assetName) {
        const generatedPattern = generateGitHubAssetPattern(parsed.assetName);
        updateInstallerFields({
          githubOwner: parsed.owner,
          githubRepo: parsed.repo,
          githubPattern: generatedPattern,
        });
        setSelectedAssetName(parsed.assetName);
        const trimmedRaw = rawUrl.trim();
        const normalizedDownloadUrl = /^https?:\/\//i.test(trimmedRaw) ? trimmedRaw : `https://${trimmedRaw}`;
        setPastedAssetDownload(
          /^https:\/\//i.test(normalizedDownloadUrl)
            ? {
                owner: parsed.owner,
                repo: parsed.repo,
                assetName: parsed.assetName,
                downloadUrl: normalizedDownloadUrl,
                tagName: parsed.tag || '',
              }
            : null,
        );
        setQuickUrlStatus({
          tone: 'success',
          text: t('installer.githubHelper.appliedWithAsset', {
            repo: `${parsed.owner}/${parsed.repo}`,
            asset: parsed.assetName,
          }),
        });
        setReleasesError('');
        if (options.autoFetch) {
          void fetchReleases(parsed.owner, parsed.repo);
        }
        return true;
      }

      setPastedAssetDownload(null);
      updateInstallerFields({
        githubOwner: parsed.owner,
        githubRepo: parsed.repo,
      });
      setQuickUrlStatus({
        tone: 'success',
        text: t('installer.githubHelper.appliedRepo', {
          repo: `${parsed.owner}/${parsed.repo}`,
        }),
      });
      setReleasesError('');
      if (options.autoFetch) {
        void fetchReleases(parsed.owner, parsed.repo);
      }
      return true;
    },
    [fetchReleases, t, updateInstallerFields],
  );

  const handleApplyQuickUrl = useCallback(() => {
    const trimmed = quickUrlInput.trim();
    if (!trimmed) {
      setQuickUrlStatus({
        tone: 'error',
        text: t('installer.githubHelper.invalidUrl'),
      });
      return;
    }
    const ok = applyParsedGitHubUrl(trimmed, { autoFetch: true });
    if (ok) {
      setQuickUrlInput('');
    }
  }, [applyParsedGitHubUrl, quickUrlInput, t]);

  const handleApplyFromPackagePageUrl = useCallback(() => {
    if (!packagePageGitHubInfo) return;
    applyParsedGitHubUrl(packagePageUrl, { autoFetch: true });
  }, [applyParsedGitHubUrl, packagePageGitHubInfo, packagePageUrl]);

  // Owner / Repo 欄に GitHub URL を貼り付けた場合も自動分解する
  const handleGitHubFieldChange = useCallback(
    (field: 'githubOwner' | 'githubRepo', value: string) => {
      if (value.includes('/') || value.toLowerCase().includes('github.com')) {
        const parsed = parseGitHubUrl(value);
        if (parsed) {
          applyParsedGitHubUrl(value, { autoFetch: false });
          return;
        }
      }
      updateInstallerFields({ [field]: value });
    },
    [applyParsedGitHubUrl, updateInstallerFields],
  );

  const handleSelectReleaseAsset = useCallback(
    (assetName: string) => {
      const targetAssets = activeFetchedResult?.targetRelease.assets.map((asset) => asset.name) ?? [];
      const pastReleasesAssets = (activeFetchedResult?.releases ?? [])
        .filter((release) => !release.isTargetRelease && release.assets.length > 0)
        .map((release) => release.assets.map((asset) => asset.name));
      const nextPattern = generateGitHubAssetPattern(assetName, {
        siblingAssetNames: targetAssets,
        pastReleasesAssets,
      });
      setSelectedAssetName(assetName);
      updateInstallerFields({ githubPattern: nextPattern });
    },
    [activeFetchedResult, updateInstallerFields],
  );

  const handleFetchReleases = useCallback(() => {
    void fetchReleases();
  }, [fetchReleases]);

  return {
    quickUrlInput,
    setQuickUrlInput,
    quickUrlStatus,
    packagePageGitHubRepoLabel: packagePageGitHubInfo
      ? `${packagePageGitHubInfo.owner}/${packagePageGitHubInfo.repo}`
      : '',
    releasesLoading,
    releasesError,
    fetchedResult: activeFetchedResult,
    selectedAssetName,
    patternEvaluation,
    matchedAssetDownload,
    handleApplyQuickUrl,
    handleApplyFromPackagePageUrl,
    handleGitHubFieldChange,
    handleFetchReleases,
    handleSelectReleaseAsset,
    resetGitHubHelper,
  };
}
