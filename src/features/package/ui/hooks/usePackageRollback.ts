import { useCallback, useEffect, useState } from 'react';
import { useAviutl2ProfilesStore } from '@/utils/aviutl2Profiles';
import { listVersionBackups, type VersionBackupManifest } from '@/utils/installer/backup';

export default function usePackageRollback(
  packageId: string | undefined,
  installedVersion: string | undefined,
  installed: boolean | undefined,
) {
  const { activeProfileId } = useAviutl2ProfilesStore();
  const profileId = activeProfileId || 'default';
  const [backups, setBackups] = useState<VersionBackupManifest[]>([]);

  const refresh = useCallback(async () => {
    const id = String(packageId || '').trim();
    if (!id) {
      setBackups([]);
      return;
    }
    try {
      const list = await listVersionBackups(id, profileId);
      setBackups(list);
    } catch {
      setBackups([]);
    }
  }, [packageId, profileId]);

  useEffect(() => {
    let cancelled = false;
    const id = String(packageId || '').trim();
    if (!id) {
      setBackups([]);
      return;
    }
    void listVersionBackups(id, profileId)
      .then((list) => {
        if (!cancelled) setBackups(list);
        return null;
      })
      .catch(() => {
        if (!cancelled) setBackups([]);
      });
    return () => {
      cancelled = true;
    };
  }, [packageId, profileId, installed, installedVersion]);

  const currentVersion = String(installedVersion || '').trim();
  const rollbackCandidate =
    installed === false
      ? null
      : (backups.find((backup) => backup.version && backup.version !== currentVersion) ?? null);

  return {
    backups,
    rollbackCandidate,
    refreshBackups: refresh,
  };
}
