import { beginProfileOperation } from '../aviutl2Profiles';
import { assertCatalogSourceGeneration, getCatalogSourceGeneration } from '../catalogSource';

let operationTail: Promise<void> = Promise.resolve();
let pendingOperations = 0;

/** パッケージ操作全体を直列化し同時実行や環境切替による競合を防ぐ */
export async function withPackageOperationLock<T>(
  task: () => Promise<T>,
  expectedCatalogGeneration?: number,
): Promise<T> {
  const catalogGeneration = expectedCatalogGeneration ?? getCatalogSourceGeneration();
  pendingOperations += 1;
  const releaseProfileOp = beginProfileOperation();
  const prev = operationTail;
  let release!: () => void;
  operationTail = new Promise<void>((resolve) => {
    release = resolve;
  });

  try {
    await prev;
    assertCatalogSourceGeneration(catalogGeneration);
    return await task();
  } finally {
    pendingOperations = Math.max(0, pendingOperations - 1);
    release();
    releaseProfileOp();
  }
}

export function isPackageOperationRunning(): boolean {
  return pendingOperations > 0;
}
