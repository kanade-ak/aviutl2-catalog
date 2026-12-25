import { useTranslation } from 'react-i18next';
import type { RegisterMetaSectionProps } from '../types';
import PackageTypeEditor from './PackageTypeEditor';
import TagEditor from './TagEditor';
import { grid, layout, surface, text } from '@/components/ui/_styles';

export default function RegisterMetaSection({
  packageForm,
  initialTags,
  tagCandidates,
  onUpdatePackageField,
  onTagsChange,
}: RegisterMetaSectionProps) {
  const { t } = useTranslation(['register', 'common']);

  return (
    <section className={surface.cardSection}>
      <div className={layout.rowBetweenWrapGap2}>
        <h2 className={text.titleLg}>{t('meta.title')}</h2>
        <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
          カタログ形式: v1 (main/index.json)
        </span>
      </div>
      <div className="grid gap-6">
        <div className={grid.twoColWideGap}>
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="package-id">
              {t('common:labels.id')} <span className="text-red-500">*</span>
            </label>
            <input
              id="package-id"
              name="id"
              value={packageForm.id}
              onChange={(event) => onUpdatePackageField('id', event.target.value)}
              required
              placeholder={t('meta.idPlaceholder')}
            />
            <p className={text.mutedXs}>{t('meta.idHint')}</p>
          </div>
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="package-name">
              {t('meta.name')} <span className="text-red-500">*</span>
            </label>
            <input
              id="package-name"
              name="name"
              value={packageForm.name}
              onChange={(event) => onUpdatePackageField('name', event.target.value)}
              required
              placeholder={t('meta.namePlaceholder')}
            />
          </div>
        </div>

        <div className={grid.twoColWideGap}>
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="package-author">
              {t('meta.author')} <span className="text-red-500">*</span>
            </label>
            <input
              id="package-author"
              name="author"
              value={packageForm.author}
              onChange={(event) => onUpdatePackageField('author', event.target.value)}
              required
              placeholder={t('meta.authorPlaceholder')}
            />
          </div>
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="package-original-author">
              {t('meta.originalAuthor')}
            </label>
            <input
              id="package-original-author"
              name="originalAuthor"
              value={packageForm.originalAuthor}
              onChange={(event) => onUpdatePackageField('originalAuthor', event.target.value)}
              placeholder={t('meta.originalAuthorPlaceholder')}
            />
          </div>
          <div className="md:col-span-2">
            <PackageTypeEditor value={packageForm.type} onChange={(value) => onUpdatePackageField('type', value)} />
          </div>
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="package-repo-url">
              {t('meta.repoUrl')} <span className="text-red-500">*</span>
            </label>
            <input
              id="package-repo-url"
              name="packagePageUrl"
              value={packageForm.packagePageUrl}
              onChange={(event) => onUpdatePackageField('packagePageUrl', event.target.value)}
              placeholder={t('meta.repoUrlPlaceholder')}
              type="url"
              required
            />
          </div>
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="package-niconi-commons-id">
              {t('meta.niconiCommonsId')}
            </label>
            <input
              id="package-niconi-commons-id"
              name="niconiCommonsId"
              value={packageForm.niconiCommonsId}
              onChange={(event) => onUpdatePackageField('niconiCommonsId', event.target.value)}
            />
          </div>
        </div>

        <TagEditor initialTags={initialTags} suggestions={tagCandidates} onChange={onTagsChange} />

        <div className="space-y-3 border-t border-slate-200 pt-6 dark:border-slate-800">
          <label className="flex items-center gap-3">
            <input
              id="package-deprecation-enabled"
              name="deprecationEnabled"
              type="checkbox"
              checked={packageForm.deprecationEnabled}
              onChange={(event) => onUpdatePackageField('deprecationEnabled', event.target.checked)}
              className="h-4 w-4"
            />
            <span className={text.labelSm}>{t('meta.deprecationEnabled')}</span>
          </label>
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor="package-deprecation-message">
              {t('meta.deprecationMessage')}
            </label>
            <p className={text.mutedXs}>{t('meta.deprecationHint')}</p>
            <input
              id="package-deprecation-message"
              name="deprecationMessage"
              value={packageForm.deprecationMessage}
              onChange={(event) => onUpdatePackageField('deprecationMessage', event.target.value)}
              placeholder={t('meta.deprecationPlaceholder')}
              disabled={!packageForm.deprecationEnabled}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
