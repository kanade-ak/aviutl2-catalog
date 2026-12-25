import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openExternalLink } from '@/utils/externalLink';
import { ArrowLeft, ExternalLink, Eye, Pencil, TriangleAlert } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { APP_ROUTE_PATHS } from '@/routePaths';
import ErrorDialog from '@/components/ErrorDialog';
import PackageNoticeModal from '@/components/PackageNoticeModal';
import Badge from '@/components/ui/Badge';
import { buttonVariants } from '@/components/ui/Button';
import { useDraftPackagePreview } from '@/features/register/model/draftPreview';
import { useCatalog, useCatalogDispatch } from '@/utils/catalogStore';
import { resolveDisplayAssetUrl } from '@/utils/displayAssetUrl';
import { useExtensionSettings } from '@/utils/extensionSettings';
import { isDownloadSourceAllowed } from '@/utils/installer/policy';
import { buildLicenseBody, resolveCatalogLicenseTypeLabel } from '@/utils/licenseTemplates';
import { normalize } from '@/utils/text';
import { HOME_LIST_RESTORE_STATE } from '@/layouts/app-shell/types';
import {
  buildPackageDraftPreviewHref,
  buildRegisterDraftHref,
  buildRegisterPackageHref,
  readPackageDetailSource,
  readPackageListSearchFromDetail,
  shouldOpenExternalLink,
} from '../model/helpers';
import type { PackageLicenseEntry, PackageMarkdownState, PackageRelationSection } from '../model/types';
import LicenseModal from './components/LicenseModal';
import usePackageAutoInstall from './hooks/usePackageAutoInstall';
import usePackageDetailData from './hooks/usePackageDetailData';
import usePackageDescription from './hooks/usePackageDescription';
import usePackageInstallActions from './hooks/usePackageInstallActions';
import usePackageMarkdown from './hooks/usePackageMarkdown';
import usePackageRollback from './hooks/usePackageRollback';
import { PackageContentSection, PackageHeaderSection, PackageSidebarSection } from './sections';
import { layout, page, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

function readFromDraftParam(search: string): string {
  const normalizedSearch = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(normalizedSearch);
  return String(params.get('fromDraft') || '').trim();
}

function buildLivePackageFromDraftHref(packageId: string, draftId: string, listSearch: string): string {
  const params = new URLSearchParams();
  if (listSearch) params.set('back', listSearch);
  params.set('source', 'register');
  if (draftId) params.set('fromDraft', draftId);
  return `/package/${encodeURIComponent(packageId)}?${params.toString()}`;
}

function resolvePackageListState(args: {
  search: string;
  isDraftPreview: boolean;
  draftId?: string;
  packageId?: string;
}) {
  const { search, isDraftPreview, draftId, packageId } = args;
  const listSearch = readPackageListSearchFromDetail(search);
  const detailSource = readPackageDetailSource(search);
  const fromDraft = readFromDraftParam(search);

  if (detailSource === 'register') {
    const registerHref = isDraftPreview
      ? buildRegisterDraftHref(draftId || '')
      : fromDraft
        ? buildRegisterDraftHref(fromDraft)
        : buildRegisterPackageHref(packageId || '');
    return { detailSource, listSearch, fromDraft, listLink: registerHref };
  }

  const listLink =
    detailSource === 'updates'
      ? APP_ROUTE_PATHS.updates
      : detailSource === 'niconi-commons'
        ? APP_ROUTE_PATHS.niconiCommons
        : listSearch
          ? { pathname: '/', search: listSearch }
          : APP_ROUTE_PATHS.home;

  return { detailSource, listSearch, fromDraft, listLink };
}

export default function PackagePage() {
  const { t, i18n } = useTranslation(['package', 'common', 'nav']);
  const { id, draftId } = useParams();
  const isDraftPreview = Boolean(draftId);
  const location = useLocation();
  const navigate = useNavigate();
  const { items, loading, error: catalogError, catalogSource } = useCatalog();
  const dispatch = useCatalogDispatch();
  const extension = useExtensionSettings();
  const [openLicense, setOpenLicense] = useState<PackageLicenseEntry | null>(null);
  const [detailNoticeOpen, setDetailNoticeOpen] = useState(false);
  const [blockError, setBlockError] = useState('');
  const packageItems = items;
  const requestedLocale = i18n.resolvedLanguage || i18n.language;

  const { detailSource, listSearch, fromDraft, listLink } = useMemo(
    () => resolvePackageListState({ search: location.search, isDraftPreview, draftId, packageId: id }),
    [draftId, id, isDraftPreview, location.search],
  );
  const listLabel =
    detailSource === 'register'
      ? t('nav:navigation.register')
      : detailSource === 'updates'
        ? t('nav:navigation.updates')
        : detailSource === 'niconi-commons'
          ? t('nav:navigation.niconiCommons')
          : t('nav:navigation.home');
  const listLinkState = detailSource === 'home' ? HOME_LIST_RESTORE_STATE : undefined;

  const draftPreview = useDraftPackagePreview(isDraftPreview ? draftId : undefined, packageItems, requestedLocale);
  const liveItem = useMemo(
    () => (isDraftPreview ? undefined : packageItems.find((entry) => entry.id === id)),
    [id, isDraftPreview, packageItems],
  );
  const item = isDraftPreview ? (draftPreview.model?.item ?? undefined) : liveItem;

  const detailData = usePackageDetailData({
    packageId: isDraftPreview ? undefined : liveItem?.id,
    requestedLocale,
  });
  const detailPackage = isDraftPreview ? (draftPreview.model?.detailPackage ?? null) : detailData.detailPackage;
  const detailBaseUrl = isDraftPreview ? (draftPreview.model?.baseUrl ?? '') : detailData.detailBaseUrl;
  const detailGithubRef = isDraftPreview
    ? catalogSource && catalogSource.kind !== 'local'
      ? catalogSource.commitSha || catalogSource.ref
      : ''
    : detailData.detailGithubRef;

  const descriptionSource = isDraftPreview
    ? (draftPreview.model?.descriptionSource ?? '')
    : detailPackage?.description.markdownSource || '';
  const descriptionForceInline = isDraftPreview ? Boolean(draftPreview.model?.descriptionForceInline) : false;

  const noticeSource = isDraftPreview
    ? (draftPreview.model?.noticeSource ?? '')
    : detailPackage?.notice?.markdownSource || '';
  const noticeForceInline = isDraftPreview ? Boolean(draftPreview.model?.noticeForceInline) : false;
  const hasNoticeSource = Boolean(noticeSource.trim());

  const changelogSource = isDraftPreview
    ? (draftPreview.model?.changelogSource ?? '')
    : item?.changelog?.markdownSource || '';
  const changelogForceInline = isDraftPreview ? Boolean(draftPreview.model?.changelogForceInline) : false;

  const detailImageUrls = useMemo(() => {
    if (isDraftPreview) {
      return draftPreview.model?.detailImageUrls ?? [];
    }
    if (!detailPackage?.images?.detailImages?.length) {
      return [];
    }
    return detailPackage.images.detailImages.map((src) => resolveDisplayAssetUrl(detailData.detailBaseUrl, src));
  }, [
    detailData.detailBaseUrl,
    detailPackage?.images?.detailImages,
    draftPreview.model?.detailImageUrls,
    isDraftPreview,
  ]);
  const heroImage = isDraftPreview
    ? (draftPreview.model?.heroImage ?? '')
    : detailImageUrls[0] || item?.thumbnailUrl || '';
  const carouselImages = useMemo(
    () => detailImageUrls.map((src) => ({ src, alt: item?.name || '' })),
    [detailImageUrls, item?.name],
  );

  const description = usePackageDescription({
    descriptionSource,
    baseUrl: detailBaseUrl,
    githubRef: detailGithubRef,
    forceInline: descriptionForceInline,
  });
  const notice = usePackageMarkdown({
    markdownSource: noticeSource,
    baseUrl: detailBaseUrl,
    githubRef: detailGithubRef,
    loadFailedMessage: t('noticeErrors.loadFailed'),
    forceInline: noticeForceInline,
  });
  const changelog = usePackageMarkdown({
    markdownSource: changelogSource,
    baseUrl: detailBaseUrl,
    githubRef: detailGithubRef,
    loadFailedMessage: t('changelogErrors.loadFailed'),
    forceInline: changelogForceInline,
  });

  const actions = usePackageInstallActions({
    item: isDraftPreview ? undefined : item,
    dispatch,
  });
  const rollback = usePackageRollback(
    isDraftPreview ? undefined : item?.id,
    isDraftPreview ? undefined : item?.installedVersion,
    isDraftPreview ? false : item?.installed,
  );

  const isPackageBlocked = Boolean(!isDraftPreview && item && extension.blockedPackageIdSet.has(item.id));
  const isAuthorBlocked = Boolean(
    !isDraftPreview && item && item.author && extension.blockedAuthorKeySet.has(normalize(item.author)),
  );
  const installationSource = isDraftPreview ? undefined : (detailData.installationSource ?? item?.installationSource);
  const blockedByPolicy = Boolean(
    !isDraftPreview && item && installationSource && !isDownloadSourceAllowed(installationSource, extension),
  );

  const handleHidePackage = useCallback(() => {
    if (isDraftPreview || !item) return;
    setBlockError('');
    void (async () => {
      try {
        await extension.setPackageBlocked(item.id, true);
        navigate(listLink);
      } catch {
        setBlockError(t('common:errors.unknown'));
      }
    })();
  }, [extension, isDraftPreview, item, listLink, navigate, t]);

  const handleHideAuthor = useCallback(() => {
    if (isDraftPreview || !item || !item.author) return;
    setBlockError('');
    void (async () => {
      try {
        await extension.setAuthorBlocked(item.author, true);
        navigate(listLink);
      } catch {
        setBlockError(t('common:errors.unknown'));
      }
    })();
  }, [extension, isDraftPreview, item, listLink, navigate, t]);

  const handleUnblockPackage = useCallback(() => {
    if (isDraftPreview || !item) return;
    setBlockError('');
    void extension.setPackageBlocked(item.id, false).catch(() => setBlockError(t('common:errors.unknown')));
  }, [extension, isDraftPreview, item, t]);

  const handleUnblockAuthor = useCallback(() => {
    if (isDraftPreview || !item || !item.author) return;
    setBlockError('');
    void extension.setAuthorBlocked(item.author, false).catch(() => setBlockError(t('common:errors.unknown')));
  }, [extension, isDraftPreview, item, t]);

  const canInstall = Boolean(!isDraftPreview && item);

  usePackageAutoInstall({
    item: isDraftPreview ? undefined : item,
    locationSearch: location.search,
    canInstall,
    downloading: actions.busyAction === 'download',
    onDownload: actions.onDownload,
  });

  const licenseEntries = useMemo<PackageLicenseEntry[]>(() => {
    if (!detailPackage) return [];
    return detailPackage.licenses.map((license, idx) => {
      const normalizedLicense = {
        type: license.type,
        isCustom: license.type === 'custom',
        copyrights: license.copyrights || [],
        licenseBody: license.licenseBody ?? null,
      };
      const typeLabel = license.name?.trim() || resolveCatalogLicenseTypeLabel(license.type);
      return {
        ...normalizedLicense,
        type: typeLabel,
        key: `${typeLabel || 'license'}-${idx}`,
        body: String(buildLicenseBody(normalizedLicense) || ''),
      };
    });
  }, [detailPackage]);

  const renderableLicenses = useMemo(() => licenseEntries.filter((entry) => entry.body), [licenseEntries]);

  const licenseTypesLabel = useMemo(() => {
    const types =
      detailPackage?.licenses
        .map((license) => license.name?.trim() || resolveCatalogLicenseTypeLabel(license.type))
        .filter(Boolean) ?? [];
    return types.length ? types.join(', ') : '?';
  }, [detailPackage]);

  const activeRelations = isDraftPreview ? (draftPreview.model?.relations ?? null) : detailData.relations;
  const relationSections = useMemo<PackageRelationSection[]>(() => {
    if (!activeRelations) {
      return [];
    }

    const lookup = new Map(packageItems.map((entry) => [entry.id, entry]));
    const sections: Array<{ key: PackageRelationSection['key']; ids: string[] }> = [
      { key: 'requires', ids: activeRelations.requires || [] },
      { key: 'recommends', ids: activeRelations.recommends || [] },
      { key: 'conflicts', ids: activeRelations.conflicts || [] },
      { key: 'similar', ids: activeRelations.similar || [] },
      { key: 'replaces', ids: activeRelations.replaces || [] },
      { key: 'forkOf', ids: activeRelations.forkOf ? [activeRelations.forkOf] : [] },
    ];

    return sections
      .filter((section) => section.ids.length > 0)
      .map((section) => {
        const relatedItems = section.ids.flatMap((packageId) => {
          const found = lookup.get(packageId);
          return found ? [found] : [];
        });
        const missingIds = section.ids.filter((packageId) => !lookup.has(packageId));
        return {
          key: section.key,
          items: relatedItems,
          missingIds,
        };
      });
  }, [activeRelations, packageItems]);
  const relationsError = isDraftPreview ? '' : detailData.relationsError;
  const relationsLoading = isDraftPreview ? false : detailData.loading;
  const contentDescription: PackageMarkdownState = useMemo(
    () => ({
      html: description.descriptionHtml,
      loading: description.descriptionLoading,
      error: description.descriptionError,
    }),
    [description.descriptionError, description.descriptionHtml, description.descriptionLoading],
  );
  const contentNotice: PackageMarkdownState = useMemo(
    () => ({
      html: notice.html,
      loading: notice.loading,
      error: notice.error,
    }),
    [notice.error, notice.html, notice.loading],
  );
  const contentChangelog: PackageMarkdownState = useMemo(
    () => ({
      html: changelog.html,
      loading: changelog.loading,
      error: changelog.error,
    }),
    [changelog.error, changelog.html, changelog.loading],
  );

  const handleOpenDescriptionLink = useCallback(async (href: string) => {
    if (!shouldOpenExternalLink(href)) return;
    try {
      await openExternalLink(href);
    } catch {}
  }, []);

  const draftEditHref = isDraftPreview ? buildRegisterDraftHref(draftId || '') : '';
  const draftEditLabel = detailSource === 'register' ? t('preview.backToRegisterEdit') : t('preview.editInRegister');
  const existingLiveHref =
    isDraftPreview && draftPreview.model?.existingCatalogItem
      ? buildLivePackageFromDraftHref(draftPreview.model.existingCatalogItem.id, draftId || '', listSearch)
      : undefined;
  const sidebarPreviewActions = useMemo(
    () =>
      isDraftPreview
        ? {
            editHref: draftEditHref,
            editLabel: draftEditLabel,
            livePackageHref: existingLiveHref,
            livePackageLabel: t('preview.openLivePackage'),
          }
        : undefined,
    [draftEditHref, draftEditLabel, existingLiveHref, isDraftPreview, t],
  );

  if (isDraftPreview && !draftPreview.found) {
    return (
      <div className={cn(page.container3xl, 'space-y-4')}>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-base font-bold text-slate-900 dark:text-slate-100">{t('preview.draftNotFound')}</div>
          <p className={text.mutedSm}>{t('preview.draftNotFoundDescription')}</p>
          <div className={layout.inlineGap2}>
            <Link
              to={APP_ROUTE_PATHS.register}
              className={buttonVariants({ variant: 'primary', size: 'default', radius: 'xl' })}
            >
              <Pencil size={16} />
              <span>{t('preview.openRegisterPage')}</span>
            </Link>
            <Link
              to={listLink}
              state={listLinkState}
              className={buttonVariants({ variant: 'secondary', size: 'default', radius: 'xl' })}
            >
              <ArrowLeft size={16} />
              <span>{t('list.backToList', { label: listLabel })}</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!item) {
    if (loading) {
      return (
        <div className={page.container3xl}>
          <div className="p-6 text-slate-500 dark:text-slate-400">{t('common:router.loading')}</div>
        </div>
      );
    }
    return (
      <div className={page.container3xl}>
        <div className="error">{catalogError || t('page.notFound')}</div>
      </div>
    );
  }

  const updated = item.updatedAt
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(new Date(item.updatedAt))
    : '?';
  const latest = item.latestVersion || '?';

  const liveReturnRegisterHref =
    !isDraftPreview && detailSource === 'register'
      ? fromDraft
        ? buildRegisterDraftHref(fromDraft)
        : buildRegisterPackageHref(item.id)
      : '';
  const liveReturnDraftPreviewHref =
    !isDraftPreview && detailSource === 'register' && fromDraft
      ? buildPackageDraftPreviewHref(fromDraft, { listSearch, source: 'register' })
      : '';

  return (
    <div className={cn(page.container6xl, 'space-y-6 min-h-[calc(100vh-6rem)] flex flex-col select-none')}>
      {isDraftPreview && draftPreview.model ? (
        <section className="rounded-2xl border border-blue-200 bg-blue-50/80 px-5 py-4 dark:border-blue-800/70 dark:bg-blue-950/40">
          <div className={cn(layout.rowBetweenWrapGap3, 'items-start sm:items-center')}>
            <div className="space-y-1.5">
              <div className={cn(layout.wrapGap2, 'items-center')}>
                <Eye size={16} className="text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="text-sm font-bold text-blue-900 dark:text-blue-100">{t('preview.bannerTitle')}</span>
                <Badge variant="primary" shape="rounded" size="xxs" className="font-semibold">
                  {draftPreview.model.isExistingPackage ? t('preview.badgeUpdate') : t('preview.badgeCreate')}
                </Badge>
                {!draftPreview.model.hasPackageId ? (
                  <Badge
                    shape="rounded"
                    size="xxs"
                    className="border border-amber-200 bg-amber-50 font-semibold text-amber-700 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200"
                  >
                    {t('preview.badgeMissingId')}
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-blue-800/80 dark:text-blue-200/80">{t('preview.bannerDescription')}</p>
              {draftPreview.warnings.length > 0 ? (
                <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <TriangleAlert size={14} className="shrink-0" />
                  <span>{draftPreview.warnings[0]}</span>
                </p>
              ) : null}
            </div>

            <div className={cn(layout.wrapGap2, 'shrink-0')}>
              {existingLiveHref ? (
                <Link
                  to={existingLiveHref}
                  className={buttonVariants({ variant: 'secondary', size: 'compact', radius: 'default' })}
                >
                  <ExternalLink size={14} />
                  <span>{t('preview.openLivePackage')}</span>
                </Link>
              ) : null}
              <Link
                to={draftEditHref}
                className={buttonVariants({ variant: 'primary', size: 'compact', radius: 'default' })}
              >
                <Pencil size={14} />
                <span>{draftEditLabel}</span>
              </Link>
            </div>
          </div>
        </section>
      ) : liveReturnRegisterHref ? (
        <section className="rounded-2xl border border-slate-200 bg-slate-50/90 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/70">
          <div className={cn(layout.rowBetweenWrapGap3, 'items-center')}>
            <div className={cn(layout.inlineGap2, 'text-xs font-medium text-slate-600 dark:text-slate-300')}>
              <Eye size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
              <span>{t('preview.openedFromRegisterBanner')}</span>
            </div>
            <div className={cn(layout.wrapGap2, 'shrink-0')}>
              {liveReturnDraftPreviewHref ? (
                <Link
                  to={liveReturnDraftPreviewHref}
                  className={buttonVariants({ variant: 'secondary', size: 'compact', radius: 'default' })}
                >
                  <Eye size={14} />
                  <span>{t('preview.backToDraftPreview')}</span>
                </Link>
              ) : null}
              <Link
                to={liveReturnRegisterHref}
                className={buttonVariants({ variant: 'primary', size: 'compact', radius: 'default' })}
              >
                <ArrowLeft size={14} />
                <span>{t('preview.backToRegisterPackage')}</span>
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      <PackageHeaderSection
        item={item}
        listLink={listLink}
        listLabel={listLabel}
        listLinkState={listLinkState}
        heroImage={heroImage}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] flex-1">
        <PackageContentSection
          item={item}
          carouselImages={carouselImages}
          detailError={isDraftPreview ? '' : detailData.error}
          description={contentDescription}
          changelog={contentChangelog}
          relationSections={relationSections}
          relationsLoading={relationsLoading}
          relationsError={relationsError}
          onOpenLink={handleOpenDescriptionLink}
        />
        <PackageSidebarSection
          item={item}
          listLink={listLink}
          listLabel={listLabel}
          listLinkState={listLinkState}
          updated={updated}
          latest={latest}
          originalAuthor={detailPackage?.originalAuthor}
          packagePageUrl={detailPackage?.packagePageUrl}
          canInstall={canInstall}
          busyAction={actions.busyAction}
          isBusy={actions.isBusy}
          progress={actions.progressView}
          hasNotice={hasNoticeSource}
          noticeLoading={hasNoticeSource && (notice.loading || !contentNotice.html)}
          renderableLicenses={renderableLicenses}
          licenseTypesLabel={licenseTypesLabel}
          rollbackTarget={rollback.rollbackCandidate?.version ?? null}
          blockedByPolicy={blockedByPolicy}
          policyBlockedMessage={t('errors.downloadPolicyBlocked')}
          isPackageBlocked={isPackageBlocked}
          isAuthorBlocked={isAuthorBlocked}
          onOpenNotice={() => setDetailNoticeOpen(true)}
          onOpenLicense={setOpenLicense}
          onDownload={actions.onDownload}
          onUpdate={actions.onUpdate}
          onRemove={actions.onRemove}
          onRollback={actions.onRollback}
          onHidePackage={handleHidePackage}
          onHideAuthor={handleHideAuthor}
          onUnblockPackage={handleUnblockPackage}
          onUnblockAuthor={handleUnblockAuthor}
          previewActions={sidebarPreviewActions}
        />
      </div>

      {openLicense ? <LicenseModal license={openLicense} onClose={() => setOpenLicense(null)} /> : null}
      <PackageNoticeModal
        open={detailNoticeOpen}
        title={item.name || item.id}
        html={contentNotice.html}
        onClose={() => setDetailNoticeOpen(false)}
        showConfirm={false}
      />
      {!isDraftPreview ? (
        <>
          <PackageNoticeModal
            open={actions.noticeModal.open}
            title={actions.noticeModal.title}
            html={actions.noticeModal.html}
            onConfirm={() => {
              void actions.confirmNoticeModal();
            }}
            onClose={actions.closeNoticeModal}
          />
          <ErrorDialog
            open={Boolean(actions.error || blockError)}
            message={actions.error || blockError}
            onClose={() => {
              actions.setError('');
              setBlockError('');
            }}
          />
        </>
      ) : null}
    </div>
  );
}
