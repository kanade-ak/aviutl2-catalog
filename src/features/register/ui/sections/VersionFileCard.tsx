/**
 * バージョン配下のファイルカードコンポーネント
 * ハッシュ計算やパス入力を行う
 */
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { FileSearch } from 'lucide-react';
import type { VersionFileCardProps } from '../types';
import DeleteButton from '../components/DeleteButton';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

const hashMetaLabelClass = 'font-semibold text-slate-500 dark:text-slate-400';

const VersionFileCard = memo(
  function VersionFileCard({
    versionKey,
    file,
    index,
    removeVersionFile,
    updateVersionFile,
    chooseFileForHash,
  }: VersionFileCardProps) {
    const { t } = useTranslation('register');
    const order = index + 1;
    return (
      <div
        className={cn(
          surface.panelLgSubtle,
          'group relative space-y-3 p-4 transition hover:bg-slate-100/50 dark:bg-slate-900/50 dark:hover:bg-slate-900',
        )}
      >
        <div className={layout.rowBetweenGap2}>
          <Badge
            variant="outlineNeutral"
            shape="rounded"
            size="sm"
            className="bg-white px-2 py-1 font-bold text-slate-600 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            {t('versions.fileLabel', { count: order })}
          </Badge>
          <DeleteButton
            onClick={() => removeVersionFile(versionKey, file.key)}
            ariaLabel={t('versions.deleteFile', { count: order })}
          />
        </div>
        <div className="space-y-1">
          <label className={text.labelXs} htmlFor={`version-${versionKey}-file-${file.key}-path`}>
            {t('versions.pathLabel')}
          </label>
          <input
            id={`version-${versionKey}-file-${file.key}-path`}
            value={file.path}
            onChange={(e) => updateVersionFile(versionKey, file.key, 'path', e.target.value)}
            placeholder="{pluginsDir}/plugin.auf2"
            className="!bg-white dark:!bg-slate-800"
          />
        </div>
        <div className={cn(surface.panelLg, 'space-y-2 p-3 dark:border-slate-800 dark:bg-slate-800/50')}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[240px] flex-1 space-y-1">
              <label
                className={cn('text-xs', hashMetaLabelClass)}
                htmlFor={`version-${versionKey}-file-${file.key}-hash`}
              >
                {t('versions.hashLabel')}
              </label>
              <input
                id={`version-${versionKey}-file-${file.key}-hash`}
                value={file.xxh128}
                onChange={(e) => updateVersionFile(versionKey, file.key, 'xxh128', e.target.value)}
                placeholder={t('versions.hashMissing')}
                className="!bg-white font-mono text-xs dark:!bg-slate-900"
              />
            </div>
            <Button
              variant="muted"
              size="compact"
              type="button"
              onClick={() => chooseFileForHash(versionKey, file.key)}
            >
              <FileSearch size={14} />
              <span>{t('versions.chooseAndHash')}</span>
            </Button>
          </div>
          {file.fileName && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              <span className={hashMetaLabelClass}>{t('versions.sourceFile')}: </span>
              <span>{file.fileName}</span>
            </div>
          )}
        </div>
      </div>
    );
  },
  (prev: Readonly<VersionFileCardProps>, next: Readonly<VersionFileCardProps>) =>
    prev.file === next.file &&
    prev.index === next.index &&
    prev.versionKey === next.versionKey &&
    prev.removeVersionFile === next.removeVersionFile &&
    prev.updateVersionFile === next.updateVersionFile &&
    prev.chooseFileForHash === next.chooseFileForHash,
);

export default VersionFileCard;
