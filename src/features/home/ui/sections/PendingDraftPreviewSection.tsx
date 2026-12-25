import { useMemo } from 'react';
import { Eye, PlusCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import PackageCard from '@/components/package-card/PackageCard';
import type { PackageCardPreviewOptions } from '@/components/package-card/types';
import Badge from '@/components/ui/Badge';
import { buttonVariants } from '@/components/ui/Button';
import { layout, text } from '@/components/ui/_styles';
import { buildPackageDraftPreviewHref, buildRegisterDraftHref } from '@/features/package/model/helpers';
import type { DraftPackagePreviewModel } from '@/features/register/model/draftPreview';
import { cn } from '@/lib/cn';
import { APP_ROUTE_PATHS } from '@/routePaths';

interface PendingDraftPreviewSectionProps {
  previews: DraftPackagePreviewModel[];
  listSearch: string;
  onBeforeOpenDetail: () => void;
}

interface PendingDraftPreviewCardProps {
  preview: DraftPackagePreviewModel;
  listSearch: string;
  onBeforeOpenDetail: () => void;
}

function PendingDraftPreviewCard({ preview, listSearch, onBeforeOpenDetail }: PendingDraftPreviewCardProps) {
  const { t } = useTranslation('package');
  const navigate = useNavigate();

  const cardPreview = useMemo<PackageCardPreviewOptions>(
    () => ({
      badgeLabel: preview.isExistingPackage ? t('preview.badgeUpdate') : t('preview.badgeCreate'),
      subBadgeLabel: preview.hasPackageId ? undefined : t('preview.badgeMissingId'),
      subBadgeTone: 'warning',
      editHref: buildRegisterDraftHref(preview.draftId),
      editLabel: t('preview.editShort'),
      editTitle: t('preview.editInRegister'),
      onOpenPreview: () => {
        navigate(buildPackageDraftPreviewHref(preview.draftId, { listSearch, source: 'home' }));
      },
    }),
    [listSearch, navigate, preview.draftId, preview.hasPackageId, preview.isExistingPackage, t],
  );

  return <PackageCard item={preview.item} onBeforeOpenDetail={onBeforeOpenDetail} preview={cardPreview} />;
}

export default function PendingDraftPreviewSection({
  previews,
  listSearch,
  onBeforeOpenDetail,
}: PendingDraftPreviewSectionProps) {
  const { t } = useTranslation('home');

  if (previews.length === 0) return null;

  return (
    <section
      aria-label={t('pendingPreview.title')}
      className="mb-8 rounded-2xl border border-blue-200/80 bg-blue-50/40 p-5 dark:border-blue-900/60 dark:bg-blue-950/20"
    >
      <div className={cn(layout.rowBetweenWrapGap3, 'mb-4')}>
        <div className="space-y-1">
          <div className={layout.inlineGap2}>
            <Eye size={18} className="text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">{t('pendingPreview.title')}</h2>
            <Badge variant="primary" shape="pill" size="sm" className="font-semibold">
              {t('pendingPreview.count', { count: previews.length })}
            </Badge>
          </div>
          <p className={text.mutedXs}>{t('pendingPreview.description')}</p>
        </div>

        <Link
          to={APP_ROUTE_PATHS.register}
          className={cn(buttonVariants({ variant: 'secondary', size: 'compact', radius: 'default' }), 'shrink-0')}
        >
          <PlusCircle size={14} />
          <span>{t('pendingPreview.openRegister')}</span>
        </Link>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(500px,1fr))] gap-6">
        {previews.map((preview) => (
          <PendingDraftPreviewCard
            key={preview.draftId}
            preview={preview}
            listSearch={listSearch}
            onBeforeOpenDetail={onBeforeOpenDetail}
          />
        ))}
      </div>
    </section>
  );
}
