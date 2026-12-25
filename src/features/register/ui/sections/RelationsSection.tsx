import { useTranslation } from 'react-i18next';
import type { RegisterRelationsSectionProps } from '../types';
import { layout, surface, text } from '@/components/ui/_styles';

export default function RegisterRelationsSection({ packageForm, onUpdatePackageField }: RegisterRelationsSectionProps) {
  const { t } = useTranslation('register');

  return (
    <section className={surface.cardSection}>
      <div className={layout.rowBetweenWrapGap2}>
        <div className="space-y-1">
          <h2 className={text.titleLg}>{t('relations.title')}</h2>
          <p className={text.bodySmMuted}>{t('relations.description')}</p>
        </div>
      </div>
      <div className="space-y-2">
        <label className={text.labelSm} htmlFor="package-relation-requires">
          {t('relations.requires')}
        </label>
        <input
          id="package-relation-requires"
          name="relation-requires"
          value={packageForm.relationRequiresText}
          onChange={(event) => onUpdatePackageField('relationRequiresText', event.target.value)}
          placeholder={t('relations.placeholder')}
        />
      </div>
    </section>
  );
}
