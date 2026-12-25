import * as tauriDialog from '@tauri-apps/plugin-dialog';
import { i18n } from '@/i18n';
import { ipc } from './invokeIpc';

/** カード表示時ではなく更新開始時に対象プロファイルの導入元を一度だけ確認する。 */
export async function confirmUpdateSources(
  ids: readonly string[],
  profileId: string,
  current?: string,
): Promise<boolean> {
  if (!current) throw new Error(i18n.t('common:errors.unknown'));
  const provenance = await ipc.getInstalledProvenanceCmd(profileId ? { expectedProfileId: profileId } : undefined);
  const mismatches = ids.flatMap((id) => {
    const source = provenance[id]?.sourceId;
    return source && source !== 'unknown' && source !== current ? [`${id}: ${source}`] : [];
  });
  if (!mismatches.length) return true;
  return tauriDialog.confirm(i18n.t('package:sourceMismatch.confirm', { source: mismatches.join('\n'), current }), {
    title: i18n.t('package:sourceMismatch.title'),
    kind: 'warning',
  });
}
