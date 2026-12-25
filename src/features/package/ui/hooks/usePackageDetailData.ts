import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { loadDetailCatalog, loadInstallCatalog } from '@/utils/catalogClient';
import type { CatalogDetailPackage } from '@/utils/catalog-schema/distribution/detailSchema';
import type { CatalogInstallPackage } from '@/utils/catalog-schema/distribution/installSchema';
import type { InstallerSource } from '@/utils/installer/types';

interface UsePackageDetailDataParams {
  packageId?: string;
  requestedLocale?: string | null;
}

interface PackageDetailDataState {
  detailPackage: CatalogDetailPackage | null;
  relations: CatalogInstallPackage['relations'] | null;
  installationSource: InstallerSource | null;
  detailBaseUrl: string;
  detailGithubRef: string;
  loading: boolean;
  error: string;
  relationsError: string;
}

const INITIAL_STATE: PackageDetailDataState = {
  detailPackage: null,
  relations: null,
  installationSource: null,
  detailBaseUrl: '',
  detailGithubRef: '',
  loading: false,
  error: '',
  relationsError: '',
};

export default function usePackageDetailData({ packageId, requestedLocale }: UsePackageDetailDataParams) {
  const { t } = useTranslation('package');
  const [state, setState] = useState<PackageDetailDataState>(INITIAL_STATE);

  useEffect(() => {
    let cancelled = false;
    const id = typeof packageId === 'string' ? packageId.trim() : '';

    if (!id) {
      setState(INITIAL_STATE);
      return;
    }

    // 別パッケージへ遷移中に前の詳細が残らないよう読み込み開始時にクリアする
    setState({
      detailPackage: null,
      relations: null,
      installationSource: null,
      detailBaseUrl: '',
      detailGithubRef: '',
      loading: true,
      error: '',
      relationsError: '',
    });

    void (async () => {
      try {
        const detailResult = await loadDetailCatalog({ requestedLocale });
        const detailPackage = detailResult.detail.packages[id] || null;
        let installPackage: CatalogInstallPackage | null = null;
        let relationsError = '';

        try {
          const installResult = await loadInstallCatalog();
          installPackage = installResult.install.packages[id] || null;
        } catch {
          relationsError = t('errors.relationsLoadFailed');
        }

        if (!detailPackage) {
          throw new Error('package detail is unavailable');
        }

        if (!cancelled) {
          const detailGithubRef =
            detailResult.source.kind === 'local' ? '' : detailResult.source.commitSha || detailResult.source.ref;
          setState({
            detailPackage,
            relations: installPackage?.relations || null,
            installationSource: installPackage?.installation.source || null,
            detailBaseUrl: detailResult.baseUrls.detail,
            detailGithubRef,
            loading: false,
            error: '',
            relationsError,
          });
        }
      } catch {
        if (!cancelled) {
          setState({
            detailPackage: null,
            relations: null,
            installationSource: null,
            detailBaseUrl: '',
            detailGithubRef: '',
            loading: false,
            error: t('errors.detailLoadFailed'),
            relationsError: '',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [packageId, requestedLocale, t]);

  return state;
}
