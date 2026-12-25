/** ライセンス情報入力コンポーネント (複数ライセンス/複数著作権者対応) */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import { Check, ChevronDown, Copy, Plus } from 'lucide-react';
import {
  LICENSE_TYPE_OPTIONS,
  buildLicenseBody,
  isOtherRegisterLicenseType,
  isUnknownRegisterLicenseType,
  requiresTemplateCopyrightFields,
} from '@/utils/licenseTemplates';
import { createEmptyLicense } from '../../model/form';
import type { RegisterLicense } from '../../model/types';
import type { PackageLicenseSectionProps } from '../types';
import ActionDropdown from '../components/ActionDropdown';
import DeleteButton from '../components/DeleteButton';
import { cn } from '@/lib/cn';
import { action, grid, layout, surface, text } from '@/components/ui/_styles';

interface SingleLicenseCardProps {
  activeLicense: RegisterLicense;
  index: number;
  canRemove: boolean;
  licenseTypeSelectOptions: Array<{ value: string; label: string }>;
  onUpdateLicenseField: PackageLicenseSectionProps['onUpdateLicenseField'];
  onToggleTemplate: PackageLicenseSectionProps['onToggleTemplate'];
  onRemoveLicense: PackageLicenseSectionProps['onRemoveLicense'];
  onUpdateCopyright: PackageLicenseSectionProps['onUpdateCopyright'];
  onAddCopyright: PackageLicenseSectionProps['onAddCopyright'];
  onRemoveCopyright: PackageLicenseSectionProps['onRemoveCopyright'];
}

const SingleLicenseCard = memo(function SingleLicenseCard({
  activeLicense,
  index,
  canRemove,
  licenseTypeSelectOptions,
  onUpdateLicenseField,
  onToggleTemplate,
  onRemoveLicense,
  onUpdateCopyright,
  onAddCopyright,
  onRemoveCopyright,
}: SingleLicenseCardProps) {
  const { t } = useTranslation(['register', 'common']);
  const type = activeLicense.type;
  const isOtherType = isOtherRegisterLicenseType(type);
  const isUnknown = isUnknownRegisterLicenseType(type);
  const forceBodyInput = isOtherType;
  const useTemplate = !forceBodyInput && !isUnknown && !activeLicense.isCustom;
  const needsCopyrightInput = useTemplate && requiresTemplateCopyrightFields(type);
  const showBodyInput = forceBodyInput || (!isUnknown && !useTemplate);
  const templatePreview = useTemplate ? buildLicenseBody(activeLicense) : '';

  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCopied(false);
    setCopyError('');
  }, [templatePreview, activeLicense.key]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  async function handleCopyPreview(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (!templatePreview) return;
    try {
      await navigator.clipboard.writeText(templatePreview);
      setCopyError('');
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError(t('license.copyError'));
    }
  }

  return (
    <div className={cn(surface.panel, 'space-y-5 p-5 shadow-sm')}>
      {canRemove && (
        <div className={layout.rowBetweenGap2}>
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">ライセンス #{index + 1}</span>
          <DeleteButton
            onClick={() => onRemoveLicense(activeLicense.key)}
            ariaLabel={`ライセンス ${index + 1} を削除`}
          />
        </div>
      )}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-2">
          <label className={text.labelSm} htmlFor={`license-type-${activeLicense.key}`}>
            {t('common:labels.type')}
            <span className="text-red-500">*</span>
          </label>
          <ActionDropdown
            value={activeLicense.type}
            onChange={(val) => onUpdateLicenseField(activeLicense.key, 'type', val)}
            options={licenseTypeSelectOptions}
            ariaLabel={t('license.typeAria')}
            buttonId={`license-type-${activeLicense.key}`}
          />
        </div>
        {isOtherType && (
          <div className="space-y-2">
            <label className={text.labelSm} htmlFor={`license-name-${activeLicense.key}`}>
              {t('license.name')}
              <span className="text-red-500">*</span>
            </label>
            <input
              id={`license-name-${activeLicense.key}`}
              value={activeLicense.licenseName}
              onChange={(e) => onUpdateLicenseField(activeLicense.key, 'licenseName', e.target.value)}
              placeholder={t('license.namePlaceholder')}
              required
            />
            <p className={text.mutedXs}>{t('license.nameHint')}</p>
          </div>
        )}
        {!isUnknown && !isOtherType && (
          <div className="relative flex items-end pb-1">
            <label className={cn(layout.clickableInline, text.labelSm, 'gap-3')}>
              <input
                type="checkbox"
                className="peer sr-only"
                checked={useTemplate}
                onChange={(e) => onToggleTemplate(activeLicense.key, e.target.checked)}
                disabled={forceBodyInput}
              />
              <div className="relative inline-flex h-6 w-11 flex-none items-center rounded-full bg-slate-200 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-checked:bg-blue-600 dark:bg-slate-700">
                <span
                  className={cn(
                    'absolute left-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform',
                    useTemplate && 'translate-x-5',
                  )}
                />
              </div>
              <span>{t('license.useTemplate')}</span>
            </label>
          </div>
        )}
      </div>
      {showBodyInput ? (
        <div className="space-y-2">
          <label className={text.labelSm} htmlFor={`license-body-${activeLicense.key}`}>
            {t('license.body')}
            <span className="text-red-500">*</span>
          </label>
          <textarea
            id={`license-body-${activeLicense.key}`}
            className="min-h-[160px] font-mono text-xs leading-relaxed"
            value={activeLicense.licenseBody}
            onChange={(e) => onUpdateLicenseField(activeLicense.key, 'licenseBody', e.target.value)}
            placeholder={t('license.bodyPlaceholder')}
            required
          />
        </div>
      ) : isUnknown ? null : needsCopyrightInput ? (
        <div className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-700 dark:bg-blue-900/20 dark:text-blue-200">
          {t('license.templateHint')}
        </div>
      ) : null}
      {useTemplate && (
        <div className="space-y-4">
          {needsCopyrightInput && (
            <div className="space-y-3">
              {activeLicense.copyrights.map((copyright, copyrightIdx) => (
                <div key={copyright.key} className="flex items-end gap-2">
                  <div className={cn(grid.twoCol, 'flex-1')}>
                    <div className="space-y-2">
                      <label
                        className={text.labelSm}
                        htmlFor={`license-${activeLicense.key}-copyright-years-${copyright.key}`}
                      >
                        {t('license.copyrightYears')}
                        <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`license-${activeLicense.key}-copyright-years-${copyright.key}`}
                        value={copyright.years}
                        onChange={(e) => onUpdateCopyright(activeLicense.key, copyright.key, 'years', e.target.value)}
                        placeholder={t('license.copyrightYearsPlaceholder')}
                        required={copyrightIdx === 0}
                      />
                    </div>
                    <div className="space-y-2">
                      <label
                        className={text.labelSm}
                        htmlFor={`license-${activeLicense.key}-copyright-holder-${copyright.key}`}
                      >
                        {t('license.copyrightHolder')}
                        <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`license-${activeLicense.key}-copyright-holder-${copyright.key}`}
                        value={copyright.holder}
                        onChange={(e) => onUpdateCopyright(activeLicense.key, copyright.key, 'holder', e.target.value)}
                        placeholder={t('license.copyrightHolderPlaceholder')}
                        required={copyrightIdx === 0}
                      />
                    </div>
                  </div>
                  {activeLicense.copyrights.length > 1 && (
                    <div className="pb-1">
                      <DeleteButton
                        onClick={() => onRemoveCopyright(activeLicense.key, copyright.key)}
                        ariaLabel="著作権者を削除"
                      />
                    </div>
                  )}
                </div>
              ))}
              <div>
                <Button
                  variant="plain"
                  size="none"
                  type="button"
                  className={action.stepAddButton}
                  onClick={() => onAddCopyright(activeLicense.key)}
                >
                  <Plus size={14} />
                  <span>著作権者を追加</span>
                </Button>
              </div>
            </div>
          )}
          <div className={cn(surface.panelSubtle, 'overflow-hidden')}>
            <details className="group">
              <summary
                className={cn(
                  layout.sectionPadSm,
                  layout.clickableInline,
                  'justify-between bg-white font-semibold text-slate-700 transition hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800',
                )}
              >
                <span>{t('common:actions.preview')}</span>
                <div className={layout.inlineGap2}>
                  {copied && (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 animate-in fade-in slide-in-from-right-1">
                      {t('license.copySuccess')}
                    </span>
                  )}
                  {copyError && (
                    <span className="text-xs font-medium text-red-600 dark:text-red-400 animate-in fade-in slide-in-from-right-1">
                      {copyError}
                    </span>
                  )}
                  <Button
                    variant="iconSubtle"
                    size="icon"
                    type="button"
                    className="disabled:opacity-50"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void handleCopyPreview(e);
                    }}
                    disabled={!templatePreview}
                    aria-label={t('license.copy')}
                    title={t('license.copyTitle')}
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                  </Button>
                  <span className={text.disclosureChevron}>
                    <ChevronDown size={16} />
                  </span>
                </div>
              </summary>
              <div className="border-t border-slate-200 px-4 py-3 dark:border-slate-800">
                {templatePreview ? (
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {templatePreview}
                  </pre>
                ) : (
                  <p className={text.mutedXs}>{t('license.previewHint')}</p>
                )}
              </div>
            </details>
          </div>
        </div>
      )}
    </div>
  );
});

const PackageLicenseSection = memo(function PackageLicenseSection({
  licenses,
  onUpdateLicenseField,
  onToggleTemplate,
  onAddLicense,
  onRemoveLicense,
  onUpdateCopyright,
  onAddCopyright,
  onRemoveCopyright,
}: PackageLicenseSectionProps) {
  const { t } = useTranslation(['register', 'common']);
  const fallbackLicenseRef = useRef<RegisterLicense | null>(null);
  if (!fallbackLicenseRef.current) {
    fallbackLicenseRef.current = createEmptyLicense();
  }
  const activeLicenses = licenses.length > 0 ? licenses : [fallbackLicenseRef.current];
  const licenseTypeSelectOptions = useMemo(
    () => [
      { value: '', label: t('license.selectPlaceholder') },
      ...LICENSE_TYPE_OPTIONS.map((option) => ({
        value: option.value,
        label:
          option.value === 'other'
            ? t('license.typeOptions.other')
            : option.value === 'unknown'
              ? t('license.typeOptions.unknown')
              : option.label,
      })),
    ],
    [t],
  );

  return (
    <section className={surface.cardSection}>
      <div className={layout.rowBetweenWrapGap2}>
        <h2 className={text.titleLg}>{t('license.title')}</h2>
        <Button variant="plain" size="none" type="button" className={action.stepAddButton} onClick={onAddLicense}>
          <Plus size={14} />
          <span>ライセンスを追加</span>
        </Button>
      </div>
      <div className="space-y-4">
        {activeLicenses.map((entry, idx) => (
          <SingleLicenseCard
            key={entry.key}
            activeLicense={entry}
            index={idx}
            canRemove={activeLicenses.length > 1}
            licenseTypeSelectOptions={licenseTypeSelectOptions}
            onUpdateLicenseField={onUpdateLicenseField}
            onToggleTemplate={onToggleTemplate}
            onRemoveLicense={onRemoveLicense}
            onUpdateCopyright={onUpdateCopyright}
            onAddCopyright={onAddCopyright}
            onRemoveCopyright={onRemoveCopyright}
          />
        ))}
      </div>
    </section>
  );
});

export default PackageLicenseSection;
