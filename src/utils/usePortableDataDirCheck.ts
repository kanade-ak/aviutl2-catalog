import { useEffect, useState } from 'react';
import { ipc } from './invokeIpc';

/** AviUtl2 本体は `<root>\data` が存在すると自動でポータブルモード動作になる。 */
export function usePortableDataDirCheck(rootPath: string): boolean {
  const [hasPortableDataDir, setHasPortableDataDir] = useState(false);

  useEffect(() => {
    const trimmed = String(rootPath || '').trim();
    if (!trimmed) {
      setHasPortableDataDir(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const exists = await ipc.hasAviutl2PortableDataDir({ root: trimmed });
        if (!cancelled) setHasPortableDataDir(Boolean(exists));
      } catch {
        if (!cancelled) setHasPortableDataDir(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rootPath]);

  return hasPortableDataDir;
}
