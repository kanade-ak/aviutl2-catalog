import { useState } from 'react';
import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { PackageX, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import { surface, text } from '@/components/ui/_styles';
import { useAviutl2ProfilesStore } from '@/utils/aviutl2Profiles';
import { useInstalledProvenance } from '@/utils/installed-provenance';
import { removeInstalledId } from '@/utils/installed-map';
import { useCatalog, useCatalogDispatch } from '@/utils/catalogStore';

export default function CatalogOrphansSection() {
  const { t } = useTranslation('settings');
  const { items, installedMap } = useCatalog();
  const dispatch = useCatalogDispatch();
  const { activeProfileId } = useAviutl2ProfilesStore();
  const provenance = useInstalledProvenance(activeProfileId || 'default');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const knownIds = new Set(items.map((item) => item.id));
  const orphans = Object.entries(installedMap).filter(([id]) => !knownIds.has(id));
  if (orphans.length === 0) return null;

  const removeRecord = async (id: string) => {
    const confirmed = await tauriDialog.confirm(t('orphans.confirm', { id }), {
      title: t('orphans.removeRecord'),
      kind: 'warning',
    });
    if (!confirmed) return;
    setBusyId(id);
    setError('');
    try {
      const next = await removeInstalledId(id, activeProfileId || 'default');
      dispatch({ type: 'SET_INSTALLED_MAP', payload: next });
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : String(removeError));
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className={surface.panelOverflow}>
      <div className={surface.sectionHeader}>
        <PackageX size={18} className="text-slate-500 dark:text-slate-400" />
        <h3 className={text.headingSmBold}>{t('orphans.title')}</h3>
      </div>
      <div className="space-y-3 p-5">
        <p className={text.mutedXsRelaxed}>{t('orphans.description')}</p>
        {orphans.map(([id, version]) => (
          <div
            key={id}
            className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700"
          >
            <div className="min-w-0 flex-1">
              <div className="break-all font-mono text-sm font-medium">{id}</div>
              <div className={text.mutedXs}>
                {t('orphans.version')}: {version || t('orphans.unknownVersion')} / {t('orphans.source')}:{' '}
                {provenance[id]?.sourceId || 'unknown'}
              </div>
            </div>
            <Button variant="danger" size="sm" disabled={Boolean(busyId)} onClick={() => void removeRecord(id)}>
              <Trash2 size={14} />
              {t('orphans.removeRecord')}
            </Button>
          </div>
        ))}
        {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      </div>
    </section>
  );
}
