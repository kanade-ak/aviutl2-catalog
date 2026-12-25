import { acquireProfileOperationSession, type ProfileOperationSession } from './aviutl2Profiles';
import { buildCatalogBootstrapPackages } from './catalogBootstrapModel';
import { prepareCatalog, type CatalogBootstrapLoadResult } from './catalogClient';
import { getConfiguredCatalogSource } from './catalogSource';
import type { CatalogDispatch } from './catalogStore';
import { detectInstalledVersionsMap, loadInstalledMap, saveInstalledSnapshot } from './installed-map';

export async function refreshCatalogInStore(dispatch: CatalogDispatch): Promise<CatalogBootstrapLoadResult> {
  let session: ProfileOperationSession | null = null;
  dispatch({ type: 'SET_LOADING', payload: true });
  try {
    session = await acquireProfileOperationSession();
    const source = await getConfiguredCatalogSource();
    const { result, publish } = await prepareCatalog(source, 'refresh');
    const items = buildCatalogBootstrapPackages(result);
    const detected = await detectInstalledVersionsMap(items, { expectedProfileId: session.profileId });
    const existing = await loadInstalledMap({ expectedProfileId: session.profileId });
    const installedMap = await saveInstalledSnapshot(detected, existing, {
      expectedProfileId: session.profileId,
    });
    const persisted = publish();
    dispatch({ type: 'SET_ITEMS', payload: items });
    dispatch({ type: 'SET_DETECTED_MAP', payload: detected });
    dispatch({ type: 'SET_INSTALLED_MAP', payload: installedMap });
    dispatch({
      type: 'SET_CATALOG_INFO',
      payload: { source: result.source, cacheSource: result.cacheSource, fetchedAt: result.fetchedAt },
    });
    dispatch({ type: 'SET_ERROR', payload: null });
    await persisted;
    return result;
  } finally {
    try {
      if (session) await session.release();
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }
}
