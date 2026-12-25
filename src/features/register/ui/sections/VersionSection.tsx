/**
 * バージョン情報コンポーネント
 */
import { memo, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import { ChevronUp, History, Plus } from 'lucide-react';
import { normalizePathForCompare } from '@/utils/installer/path-helpers';
import type { PackageVersionSectionProps } from '../types';
import VersionItem from './VersionItem';
import { cn } from '@/lib/cn';
import { layout, surface, text } from '@/components/ui/_styles';
const PackageVersionSection = memo(
  function PackageVersionSection({
    packageId,
    versions,
    expandedVersionKeys,
    toggleVersionOpen,
    removeVersion,
    updateVersionField,
    addVersion,
    addVersionFile,
    removeVersionFile,
    updateVersionFile,
    chooseFileForHash,
    recalculateVersionHashes,
    openDatePicker,
    versionDateRefs,
  }: PackageVersionSectionProps) {
    const { t } = useTranslation('register');
    const [showAll, setShowAll] = useState(false);

    useEffect(() => {
      setShowAll(false);
    }, [packageId]);
    const hiddenCount = versions.length - 3;
    const visibleVersions = showAll ? versions : versions.slice(Math.max(0, versions.length - 3));

    // 既存データに同名バージョン重複や同一版内パス重複がある場合は一覧上部へ即時警告を表示する
    const duplicateSummary = useMemo(() => {
      const seenVersions = new Set<string>();
      const duplicateVersions = new Set<string>();
      const duplicatePaths: string[] = [];
      for (const ver of versions) {
        const versionName = ver.version.trim();
        if (versionName) {
          if (seenVersions.has(versionName)) {
            duplicateVersions.add(versionName);
          } else {
            seenVersions.add(versionName);
          }
        }
        const seenPaths = new Set<string>();
        for (const file of ver.files) {
          const trimmedPath = file.path.trim();
          if (!trimmedPath) continue;
          const normalized = normalizePathForCompare(trimmedPath);
          if (seenPaths.has(normalized)) {
            duplicatePaths.push(`${versionName || '(unset)'}: ${trimmedPath}`);
          } else {
            seenPaths.add(normalized);
          }
        }
      }
      return {
        duplicateVersions: Array.from(duplicateVersions),
        duplicatePaths,
      };
    }, [versions]);

    return (
      <section className={surface.cardSection}>
        <div className={layout.rowBetweenWrapGap2}>
          <h2 className={text.titleLg}>{t('versions.title')}</h2>
          <Button variant="primary" size="xs" type="button" className="shadow-sm" onClick={addVersion}>
            <Plus size={16} />
            <span>{t('versions.addVersion')}</span>
          </Button>
        </div>
        <div className="space-y-4">
          <p className={text.bodySmMuted}>{t('versions.githubReleaseHint')}</p>
          {duplicateSummary.duplicateVersions.length > 0 && (
            <Alert variant="warning" className="rounded-xl px-4 py-3 text-xs">
              {t('versions.duplicateVersionWarning', {
                versions: duplicateSummary.duplicateVersions.join(', '),
              })}
            </Alert>
          )}
          {duplicateSummary.duplicatePaths.length > 0 && (
            <Alert variant="warning" className="rounded-xl px-4 py-3 text-xs">
              {t('versions.duplicatePathWarning', {
                paths: duplicateSummary.duplicatePaths.join(', '),
              })}
            </Alert>
          )}
          {!showAll && hiddenCount > 0 && (
            <Button
              variant="plain"
              size="none"
              type="button"
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 py-3 text-xs font-semibold text-slate-500 transition hover:border-blue-400 hover:bg-blue-50 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400 dark:hover:bg-blue-900/20 dark:hover:text-blue-400"
              onClick={() => setShowAll(true)}
            >
              <ChevronUp size={14} />
              <span>{t('versions.showOlder', { count: hiddenCount })}</span>
            </Button>
          )}
          {visibleVersions.map((ver) => (
            <VersionItem
              key={ver.key}
              version={ver}
              isOpen={expandedVersionKeys.has(ver.key)}
              toggleVersionOpen={toggleVersionOpen}
              removeVersion={removeVersion}
              updateVersionField={updateVersionField}
              addVersionFile={addVersionFile}
              removeVersionFile={removeVersionFile}
              updateVersionFile={updateVersionFile}
              chooseFileForHash={chooseFileForHash}
              recalculateVersionHashes={recalculateVersionHashes}
              openDatePicker={openDatePicker}
              versionDateRefs={versionDateRefs}
            />
          ))}
          {!versions.length && (
            <div className={cn(surface.dashedPlaceholder, 'h-32 text-slate-500 dark:text-slate-400')}>
              <History size={32} className="mb-2 opacity-50" />
              <p className="text-sm font-medium">{t('versions.emptyTitle')}</p>
              <p className="text-xs opacity-70">{t('versions.emptyDescription')}</p>
            </div>
          )}
        </div>
      </section>
    );
  },
  (prev: Readonly<PackageVersionSectionProps>, next: Readonly<PackageVersionSectionProps>) =>
    prev.packageId === next.packageId &&
    prev.versions === next.versions &&
    prev.expandedVersionKeys === next.expandedVersionKeys &&
    prev.toggleVersionOpen === next.toggleVersionOpen &&
    prev.removeVersion === next.removeVersion &&
    prev.updateVersionField === next.updateVersionField &&
    prev.addVersion === next.addVersion &&
    prev.addVersionFile === next.addVersionFile &&
    prev.removeVersionFile === next.removeVersionFile &&
    prev.updateVersionFile === next.updateVersionFile &&
    prev.chooseFileForHash === next.chooseFileForHash &&
    prev.recalculateVersionHashes === next.recalculateVersionHashes &&
    prev.openDatePicker === next.openDatePicker &&
    prev.versionDateRefs === next.versionDateRefs,
);

export default PackageVersionSection;
