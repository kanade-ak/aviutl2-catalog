import { Database, FileJson, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import Input, { inputVariants } from '@/components/ui/Input';
import { text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import type { CatalogSourceSettingsController } from '../hooks/useCatalogSourceSettings';

export default function CatalogSourceSection({ controller }: { controller: CatalogSourceSettingsController }) {
  const { t } = useTranslation(['settings', 'common']);
  const {
    currentSource,
    draft,
    catalogInfo,
    staged,
    busy,
    disabled,
    error,
    status,
    updateDraft,
    onTest,
    onApply,
    onUseOfficial,
    onPickLocalIndex,
  } = controller;
  const cacheMessage =
    catalogInfo?.cacheSource === 'cache'
      ? t('catalogSource.cache', {
          date: catalogInfo.fetchedAt
            ? new Date(catalogInfo.fetchedAt).toLocaleString()
            : t('catalogSource.unknownDate'),
        })
      : '';

  return (
    <CollapsibleSection
      storageKey="extensions:section:catalogSource"
      icon={Database}
      title={t('sections.catalogSource')}
    >
      <div className="space-y-5 p-6">
        <div className="space-y-1">
          <div className="text-sm font-medium">{t('catalogSource.current')}</div>
          <div className="select-text break-all font-mono text-xs text-slate-600 dark:text-slate-300">
            {currentSource?.sourceId || '-'}
          </div>
          {currentSource?.commitSha ? <p className={text.mutedXs}>commit: {currentSource.commitSha}</p> : null}
          {cacheMessage ? <p className={text.mutedXs}>{cacheMessage}</p> : null}
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="settings-catalog-source-kind">
            {t('catalogSource.kind.label')}
          </label>
          <select
            id="settings-catalog-source-kind"
            className={cn(inputVariants(), 'cursor-pointer')}
            value={draft.kind}
            disabled={disabled}
            onChange={(event) => updateDraft({ kind: event.target.value as typeof draft.kind })}
          >
            <option value="official">{t('catalogSource.kind.official')}</option>
            <option value="github">{t('catalogSource.kind.github')}</option>
            <option value="local">{t('catalogSource.kind.local')}</option>
          </select>
        </div>

        {draft.kind === 'github' ? (
          <>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="settings-catalog-repository">
                {t('catalogSource.repository.label')}
              </label>
              <Input
                id="settings-catalog-repository"
                value={draft.repository}
                disabled={disabled}
                onChange={(event) => updateDraft({ repository: event.target.value })}
                placeholder="owner/repository"
                className="cursor-text select-text"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="settings-catalog-ref">
                {t('catalogSource.ref.label')}
              </label>
              <Input
                id="settings-catalog-ref"
                value={draft.ref}
                disabled={disabled}
                onChange={(event) => updateDraft({ ref: event.target.value })}
                placeholder="main"
                className="cursor-text select-text"
              />
            </div>
            <p className={text.mutedXsRelaxed}>{t('catalogSource.trust.description')}</p>
          </>
        ) : null}

        {draft.kind === 'local' ? (
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="settings-catalog-local-index">
              {t('catalogSource.local.label')}
            </label>
            <p className={text.mutedXs}>{t('catalogSource.local.description')}</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="settings-catalog-local-index"
                value={draft.localIndexPath}
                disabled={disabled}
                onChange={(event) => updateDraft({ localIndexPath: event.target.value })}
                placeholder="C:\\path\\to\\index.json"
                className="flex-1 cursor-text select-text"
              />
              <Button variant="secondary" disabled={disabled} onClick={() => void onPickLocalIndex()}>
                <FileJson size={16} />
                {t('common:actions.browse')}
              </Button>
            </div>
          </div>
        ) : null}

        {draft.kind === 'official' ? <p className={text.mutedXs}>{t('catalogSource.official.description')}</p> : null}
        {disabled && !busy ? <p className={text.mutedXs}>{t('catalogSource.busy')}</p> : null}
        {error ? <Alert variant="danger">{error}</Alert> : null}
        {status ? <Alert variant="success">{status}</Alert> : null}

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={disabled} onClick={() => void onTest()}>
            {busy ? t('catalogSource.actions.working') : t('catalogSource.actions.test')}
          </Button>
          <Button variant="primary" disabled={disabled} onClick={() => void onApply()}>
            {staged ? t('catalogSource.actions.applyValidated') : t('catalogSource.actions.apply')}
          </Button>
          {currentSource?.kind !== 'official' || draft.kind !== 'official' ? (
            <Button variant="ghost" disabled={disabled} onClick={() => void onUseOfficial()}>
              <RotateCcw size={14} />
              {t('catalogSource.actions.useOfficial')}
            </Button>
          ) : null}
        </div>
      </div>
    </CollapsibleSection>
  );
}
