// プラグイン一覧をアプリ全体で共有するためのストア
// React Context + useReducer で軽量に状態を管理します。
// - items: 画面に表示するパッケージ配列（正規化済みの派生フィールドを含む）
// - loading/error: ローディング・エラー状態
// - allTags/allTypes: UI のフィルター候補（全件から抽出）
// - installedMap/detectedMap: インストール情報（検出結果）
import { createContext, useReducer, useContext, useMemo, useEffect, useRef } from 'react';
import type { CatalogBootstrapPackage } from './catalogBootstrapModel';
import type { ResolvedCatalogSource } from './catalogSource';
import {
  buildReadingSearchData,
  collectKanjiTextsForReadingBatches,
  getCachedJapaneseReadings,
  resolveJapaneseReadingsViaIpc,
  type JapaneseReadingMap,
  type JapaneseReadingSearchData,
} from './japaneseReading';
import {
  getDetectedVersion,
  isInstalledDetectResult,
  isUnknownDetectResult,
  MISSING_DETECT_RESULT,
  type DetectResult,
  type DetectResultMap,
} from './detectResult';
import {
  buildDownloadSourceSearchKeys,
  buildPackageFileSearchKeys,
  buildPackageTypeSearchKeys,
  buildPackageUrlSearchKeys,
} from './query';
import { normalize, normalizeCompact } from './text';

type CatalogState = {
  items: CatalogStorePackage[];
  itemsRevision: number;
  loading: boolean;
  error: string | null;
  allTags: string[];
  allTypes: string[];
  installedMap: Record<string, string>; // id -> version
  detectedMap: DetectResultMap; // id -> detection result
  catalogSource: ResolvedCatalogSource | null;
  catalogCacheSource: 'remote' | 'cache' | 'local' | null;
  catalogFetchedAt: string;
};

export type CatalogStorePackage = CatalogBootstrapPackage & {
  updatedAt: number | null;
  nameKey: string;
  nameCompactKey?: string;
  nameReadingKey?: string;
  nameReadingCompactKey?: string;
  nameReadingData?: JapaneseReadingSearchData;
  authorKey: string;
  authorCompactKey?: string;
  authorReadingKey?: string;
  authorReadingCompactKey?: string;
  authorReadingData?: JapaneseReadingSearchData;
  originalAuthorKey?: string;
  originalAuthorCompactKey?: string;
  originalAuthorReadingKey?: string;
  originalAuthorReadingCompactKey?: string;
  originalAuthorReadingData?: JapaneseReadingSearchData;
  summaryKey: string;
  summaryCompactKey?: string;
  summaryReadingKey?: string;
  summaryReadingCompactKey?: string;
  summaryReadingData?: JapaneseReadingSearchData;
  idKey: string;
  idCompactKey?: string;
  tagKeys: string[];
  tagCompactKeys?: string[];
  tagReadingKeys?: string[];
  tagReadingCompactKeys?: string[];
  tagReadingDataList?: Array<JapaneseReadingSearchData | null>;
  typeKeys?: string[];
  typeCompactKeys?: string[];
  licenseKeys?: string[];
  licenseCompactKeys?: string[];
  niconiCommonsKey?: string;
  urlKeys?: string[];
  githubRepoKeys?: string[];
  sourceKeys?: string[];
  fileKeys?: string[];
  fileCompactKeys?: string[];
  addedAtTimestamp: number | null;
  installed: boolean;
  installedVersion?: string;
  isLatest?: boolean;
  detectedResult: DetectResult;
  catalogIndex: number;
};

function applyDetectedResult(
  item: CatalogStorePackage,
  result: DetectResult,
  _storedVersion = '',
  forceLatest = false,
): CatalogStorePackage {
  const detectedVersion = getDetectedVersion(result);
  const latest = item.latestVersion;
  const unknown = isUnknownDetectResult(result);
  // ハッシュ不一致の不明版 (unknown) を記録済み版や最新版へ丸めない。
  // 不明版は installedVersion=undefined / isLatest=false として表示/更新案内する。
  const effectiveVersion = unknown ? '' : detectedVersion || (forceLatest ? latest : '');
  const installed = isInstalledDetectResult(result);
  const isLatest = !unknown && (forceLatest || (!!effectiveVersion && !!latest && effectiveVersion === latest));
  return {
    ...item,
    installed,
    installedVersion: effectiveVersion || undefined,
    isLatest,
    detectedResult: result,
  };
}

// 読み取り用/更新用の Context を分離して、再レンダリングを最小化
const CatalogStateContext = createContext<CatalogState | null>(null);
const CatalogDispatchContext = createContext<React.Dispatch<CatalogAction> | null>(null);

// 更新日のタイムスタンプを算出
// 正規化済み versions の末尾 releaseDate を updatedAt として使用
function toUpdatedAt(pkg: CatalogBootstrapPackage) {
  if (!pkg.versions.length) return null;
  const lastVersion = pkg.versions[pkg.versions.length - 1];
  const ts = new Date(lastVersion.releaseDate).getTime();
  return Number.isFinite(ts) ? ts : null;
}

function toAddedAtTimestamp(pkg: CatalogBootstrapPackage): number | null {
  if (!pkg.addedAt) return null;
  const ts = new Date(pkg.addedAt).getTime();
  return Number.isFinite(ts) ? ts : null;
}

// 検索・ソート用の派生フィールドを付与
// - updatedAt: 日付の数値化
// - nameKey/authorKey/summaryKey: 正規化キー（部分一致検索に利用）
function enrich(item: CatalogBootstrapPackage) {
  const { urlKeys, githubRepoKeys } = buildPackageUrlSearchKeys(item.packagePageUrl, item.installationSource);
  const typeKeys = buildPackageTypeSearchKeys(item.packageType, item.typeLabel);
  const licenseKeys = (item.licenses || []).map((license) => normalize(license)).filter(Boolean);
  const fileKeys = buildPackageFileSearchKeys(item.versions);
  const toUniqueCompact = (values: readonly string[]) =>
    Array.from(new Set(values.map((value) => normalizeCompact(value)).filter(Boolean)));
  return {
    ...item,
    updatedAt: toUpdatedAt(item),
    nameKey: normalize(item.name || ''),
    nameCompactKey: normalizeCompact(item.name || ''),
    authorKey: normalize(item.author || ''),
    authorCompactKey: normalizeCompact(item.author || ''),
    originalAuthorKey: normalize(item.originalAuthor || ''),
    originalAuthorCompactKey: normalizeCompact(item.originalAuthor || ''),
    summaryKey: normalize(item.summary || ''),
    summaryCompactKey: normalizeCompact(item.summary || ''),
    idKey: normalize(item.id || ''),
    idCompactKey: normalizeCompact(item.id || ''),
    tagKeys: (item.tags || []).map((tag) => normalize(tag)),
    tagCompactKeys: toUniqueCompact(item.tags || []),
    typeKeys,
    typeCompactKeys: toUniqueCompact(typeKeys),
    licenseKeys,
    licenseCompactKeys: toUniqueCompact(licenseKeys),
    niconiCommonsKey: normalize(item.niconiCommonsId || ''),
    urlKeys,
    githubRepoKeys,
    sourceKeys: buildDownloadSourceSearchKeys(item.installationSource),
    fileKeys,
    fileCompactKeys: toUniqueCompact(fileKeys),
    addedAtTimestamp: toAddedAtTimestamp(item),
  };
}

function applyReadingsToPackage(item: CatalogStorePackage, readings: JapaneseReadingMap): CatalogStorePackage {
  let changed = false;

  const nextNameData =
    !item.nameReadingData && item.name && readings[item.name]
      ? buildReadingSearchData(item.name, readings[item.name])
      : null;
  const nextAuthorData =
    !item.authorReadingData && item.author && readings[item.author]
      ? buildReadingSearchData(item.author, readings[item.author])
      : null;
  const nextOriginalAuthorData =
    !item.originalAuthorReadingData && item.originalAuthor && readings[item.originalAuthor]
      ? buildReadingSearchData(item.originalAuthor, readings[item.originalAuthor])
      : null;
  const nextSummaryData =
    !item.summaryReadingData && item.summary && readings[item.summary]
      ? buildReadingSearchData(item.summary, readings[item.summary])
      : null;

  let nextTagDataList: Array<JapaneseReadingSearchData | null> | undefined = item.tagReadingDataList;
  let tagsUpdated = false;
  if (item.tags.length > 0) {
    for (let i = 0; i < item.tags.length; i += 1) {
      const tag = item.tags[i];
      if (!tag || !readings[tag]) continue;
      if (nextTagDataList?.[i]) continue;
      const built = buildReadingSearchData(tag, readings[tag]);
      if (!built) continue;
      if (!tagsUpdated) {
        nextTagDataList = nextTagDataList
          ? [...nextTagDataList]
          : Array.from({ length: item.tags.length }, (): JapaneseReadingSearchData | null => null);
        tagsUpdated = true;
      }
      nextTagDataList![i] = built;
    }
  }

  if (nextNameData || nextAuthorData || nextOriginalAuthorData || nextSummaryData || tagsUpdated) {
    changed = true;
  }
  if (!changed) return item;

  const updated: CatalogStorePackage = { ...item };
  if (nextNameData) {
    updated.nameReadingData = nextNameData;
    updated.nameReadingKey = nextNameData.mapped.normalizedText;
    updated.nameReadingCompactKey = nextNameData.compactMapped.normalizedText;
  }
  if (nextAuthorData) {
    updated.authorReadingData = nextAuthorData;
    updated.authorReadingKey = nextAuthorData.mapped.normalizedText;
    updated.authorReadingCompactKey = nextAuthorData.compactMapped.normalizedText;
  }
  if (nextOriginalAuthorData) {
    updated.originalAuthorReadingData = nextOriginalAuthorData;
    updated.originalAuthorReadingKey = nextOriginalAuthorData.mapped.normalizedText;
    updated.originalAuthorReadingCompactKey = nextOriginalAuthorData.compactMapped.normalizedText;
  }
  if (nextSummaryData) {
    updated.summaryReadingData = nextSummaryData;
    updated.summaryReadingKey = nextSummaryData.mapped.normalizedText;
    updated.summaryReadingCompactKey = nextSummaryData.compactMapped.normalizedText;
  }
  if (tagsUpdated && nextTagDataList) {
    updated.tagReadingDataList = nextTagDataList;
    updated.tagReadingKeys = nextTagDataList.map((entry) => entry?.mapped.normalizedText ?? '');
    updated.tagReadingCompactKeys = nextTagDataList.map((entry) => entry?.compactMapped.normalizedText ?? '');
  }
  return updated;
}

export function initCatalog(): CatalogState {
  // ストアの初期状態（アプリ起動直後）
  return {
    items: [],
    itemsRevision: 0,
    loading: true,
    error: null,
    allTags: [],
    allTypes: [],
    installedMap: {},
    detectedMap: {},
    catalogSource: null,
    catalogCacheSource: null,
    catalogFetchedAt: '',
  };
}

export type CatalogAction =
  | { type: 'SET_ITEMS'; payload: CatalogBootstrapPackage[] }
  | { type: 'APPLY_READINGS'; payload: JapaneseReadingMap }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_INSTALLED_MAP'; payload: Record<string, string> }
  | { type: 'SET_DETECTED_MAP'; payload: DetectResultMap }
  | { type: 'SET_DETECTED_ONE'; payload: { id: string; result: DetectResult; forceLatest?: boolean } }
  | {
      type: 'SET_CATALOG_INFO';
      payload: { source: ResolvedCatalogSource; cacheSource: 'remote' | 'cache' | 'local'; fetchedAt: string };
    };

function catalogReducerInternal(state: CatalogState, action: CatalogAction): CatalogState {
  switch (action.type) {
    case 'SET_ITEMS': {
      // カタログ本体の差し替え
      // - installer があるものは downloadURL を installer:// に置き換え（UI でインストーラ起動）
      // - detectedMap（検出済みバージョン）から installed/isLatest を付加
      const cachedReadings = getCachedJapaneseReadings();
      const hasCachedReadings = Object.keys(cachedReadings).length > 0;
      const items = action.payload.map((item, index) => {
        const enriched: CatalogStorePackage = applyDetectedResult(
          {
            ...enrich({ ...item }),
            catalogIndex: index,
            installed: false,
            installedVersion: undefined,
            isLatest: false,
            detectedResult: MISSING_DETECT_RESULT,
          },
          state.detectedMap?.[item.id] ?? MISSING_DETECT_RESULT,
          state.installedMap[item.id],
        );
        return hasCachedReadings ? applyReadingsToPackage(enriched, cachedReadings) : enriched;
      });
      // タグ・種類の候補一覧を集計（重複排除）
      const tagSet = new Set(items.flatMap((item) => item.tags));
      const typeSet = new Set(items.map((item) => item.packageType));
      return {
        ...state,
        items,
        itemsRevision: state.itemsRevision + 1,
        allTags: Array.from(tagSet),
        allTypes: Array.from(typeSet),
      };
    }
    case 'APPLY_READINGS': {
      const readings = action.payload;
      if (!readings || Object.keys(readings).length === 0 || state.items.length === 0) {
        return state;
      }
      let anyChanged = false;
      const items = state.items.map((item) => {
        const next = applyReadingsToPackage(item, readings);
        if (next !== item) anyChanged = true;
        return next;
      });
      return anyChanged ? { ...state, items } : state;
    }
    case 'SET_LOADING':
      // ローディング状態の更新
      return { ...state, loading: action.payload };
    case 'SET_CATALOG_INFO':
      return {
        ...state,
        catalogSource: action.payload.source,
        catalogCacheSource: action.payload.cacheSource,
        catalogFetchedAt: action.payload.fetchedAt,
      };
    case 'SET_ERROR':
      // エラー文言の更新
      return { ...state, error: action.payload };
    case 'SET_INSTALLED_MAP': {
      // 記録済みバージョンの変更を items にも再反映し dispatch 順序への依存を防ぐ
      const installedMap = action.payload;
      const items = state.items.map((it) =>
        applyDetectedResult(it, state.detectedMap?.[it.id] ?? MISSING_DETECT_RESULT, installedMap[it.id]),
      );
      return { ...state, installedMap, items };
    }
    case 'SET_DETECTED_MAP': {
      // まとめて検出されたインストールバージョンを反映
      const detectedMap = action.payload;
      const items = state.items.map((it) =>
        applyDetectedResult(it, detectedMap[it.id] ?? MISSING_DETECT_RESULT, state.installedMap[it.id]),
      );
      return { ...state, detectedMap, items };
    }
    case 'SET_DETECTED_ONE': {
      // 単一パッケージの検出結果を反映（インストール/アンインストール直後など）
      const { id, result, forceLatest } = action.payload;
      if (!id) return state;

      const detectedMap = { ...state.detectedMap };
      detectedMap[id] = result;

      const index = state.items.findIndex((it) => it.id === id);
      if (index < 0) return { ...state, detectedMap };

      const items = [...state.items];
      items[index] = applyDetectedResult(state.items[index], detectedMap[id], state.installedMap[id], forceLatest);
      return { ...state, detectedMap, items };
    }
    default:
      // 未知のアクションはそのまま返す
      return state;
  }
}

export function CatalogProvider({
  children,
  init,
}: {
  children: React.ReactNode;
  init: ReturnType<typeof initCatalog>;
}) {
  // Provider で reducer を構築。state は useMemo でメモ化し不要な再描画を抑制
  const [state, dispatch] = useReducer(catalogReducerInternal, init);
  const itemsRef = useRef(state.items);
  itemsRef.current = state.items;

  // カタログ読み込み/更新のたびにバックグラウンドで漢字の読み仮名インデックスを2段階 (名前/作者/タグ -> 概要) で付与する
  useEffect(() => {
    if (state.itemsRevision === 0) return;
    const currentItems = itemsRef.current;
    if (currentItems.length === 0) return;

    let cancelled = false;
    const { priorityTexts, summaryTexts } = collectKanjiTextsForReadingBatches(currentItems);
    if (priorityTexts.length === 0 && summaryTexts.length === 0) return;

    void (async () => {
      if (priorityTexts.length > 0) {
        const priorityReadings = await resolveJapaneseReadingsViaIpc(priorityTexts);
        if (cancelled) return;
        if (Object.keys(priorityReadings).length > 0) {
          dispatch({ type: 'APPLY_READINGS', payload: priorityReadings });
        }
      }
      if (cancelled || summaryTexts.length === 0) return;
      const summaryReadings = await resolveJapaneseReadingsViaIpc(summaryTexts);
      if (cancelled) return;
      if (Object.keys(summaryReadings).length > 0) {
        dispatch({ type: 'APPLY_READINGS', payload: summaryReadings });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [state.itemsRevision]);

  const memoState = useMemo(() => state, [state]);
  return (
    <CatalogDispatchContext.Provider value={dispatch}>
      <CatalogStateContext.Provider value={memoState}>{children}</CatalogStateContext.Provider>
    </CatalogDispatchContext.Provider>
  );
}

export function useCatalog(): CatalogState {
  // 読み取り用フック。Provider 外での使用を防止
  const ctx = useContext(CatalogStateContext);
  if (!ctx) throw new Error('useCatalog must be used within CatalogProvider');
  return ctx;
}

export function useCatalogDispatch(): React.Dispatch<CatalogAction> {
  // 更新用フック。Provider 外での使用を防止
  const ctx = useContext(CatalogDispatchContext);
  if (!ctx) throw new Error('useCatalogDispatch must be used within CatalogProvider');
  return ctx;
}

export type PackageItem = CatalogStorePackage;

export type CatalogDispatch = (action: CatalogAction) => void;
