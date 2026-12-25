import type { PackageSidebarSectionProps } from '../types';
import { PackageSidebarActionsCard, PackageSidebarBackLink, PackageSidebarInfoCard } from './sidebar';

export default function PackageSidebarSection({
  item,
  listLink,
  listLabel,
  listLinkState,
  updated,
  latest,
  originalAuthor,
  packagePageUrl,
  canInstall,
  busyAction,
  isBusy,
  progress,
  hasNotice,
  noticeLoading,
  renderableLicenses,
  licenseTypesLabel,
  rollbackTarget,
  blockedByPolicy,
  policyBlockedMessage,
  isPackageBlocked,
  isAuthorBlocked,
  onOpenNotice,
  onOpenLicense,
  onDownload,
  onUpdate,
  onRemove,
  onRollback,
  onHidePackage,
  onHideAuthor,
  onUnblockPackage,
  onUnblockAuthor,
  previewActions,
}: PackageSidebarSectionProps) {
  return (
    <aside className="flex flex-col gap-4 lg:gap-0 h-full">
      <div className="contents lg:block lg:sticky lg:top-6 lg:z-10 lg:space-y-4">
        <PackageSidebarInfoCard
          item={item}
          updated={updated}
          latest={latest}
          originalAuthor={originalAuthor}
          packagePageUrl={packagePageUrl}
          hasNotice={hasNotice}
          noticeLoading={noticeLoading}
          renderableLicenses={renderableLicenses}
          licenseTypesLabel={licenseTypesLabel}
          onOpenNotice={onOpenNotice}
          onOpenLicense={onOpenLicense}
        />
        <PackageSidebarActionsCard
          item={item}
          canInstall={canInstall}
          busyAction={busyAction}
          isBusy={isBusy}
          progress={progress}
          rollbackTarget={rollbackTarget}
          blockedByPolicy={blockedByPolicy}
          policyBlockedMessage={policyBlockedMessage}
          isPackageBlocked={isPackageBlocked}
          isAuthorBlocked={isAuthorBlocked}
          onDownload={onDownload}
          onUpdate={onUpdate}
          onRemove={onRemove}
          onRollback={onRollback}
          onHidePackage={onHidePackage}
          onHideAuthor={onHideAuthor}
          onUnblockPackage={onUnblockPackage}
          onUnblockAuthor={onUnblockAuthor}
          previewActions={previewActions}
        />
      </div>
      <PackageSidebarBackLink listLink={listLink} listLabel={listLabel} listLinkState={listLinkState} />
    </aside>
  );
}
