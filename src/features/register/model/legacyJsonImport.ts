import { i18n } from '@/i18n';
import { createEmptyPackageForm } from './factories';
import { getErrorMessage, samePackageId } from './helpers';
import { isLegacyPackageJsonInput, legacyEntryToForm, mergeLegacyJsonIntoForm } from './legacyCatalog';
import type { RegisterPackageForm } from './types';

export interface LegacyJsonImportPackage {
  packageForm: RegisterPackageForm;
  tags: string[];
}

export interface LegacyJsonImportResult {
  packages: LegacyJsonImportPackage[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractPackageInputs(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (!isPlainObject(parsed)) throw new Error(i18n.t('register:errors.jsonInvalidInput'));
  if (Array.isArray(parsed.packages)) return parsed.packages;
  if (isPlainObject(parsed.packages)) return Object.values(parsed.packages);
  return [parsed];
}

export function importLegacyCatalogJson(args: {
  jsonText: string;
  currentForm?: RegisterPackageForm;
  existingLegacyEntries?: Record<string, unknown>[];
  baseUrl?: string;
}): LegacyJsonImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(args.jsonText);
  } catch (error) {
    throw new Error(i18n.t('register:errors.jsonParseFailed', { detail: getErrorMessage(error) }), { cause: error });
  }

  const rawPackages = extractPackageInputs(parsed);
  if (rawPackages.length === 0) throw new Error(i18n.t('register:errors.jsonNoTargets'));
  const packages = rawPackages.map((item) => {
    if (!isLegacyPackageJsonInput(item) || !isPlainObject(item)) {
      throw new Error(i18n.t('register:errors.jsonInvalidInput'));
    }
    const targetId = typeof item.id === 'string' ? item.id.trim() : '';
    const matchedLegacy = targetId
      ? args.existingLegacyEntries?.find((entry) => typeof entry.id === 'string' && samePackageId(entry.id, targetId))
      : undefined;
    const baseForm =
      args.currentForm && (!targetId || samePackageId(args.currentForm.id, targetId))
        ? args.currentForm
        : matchedLegacy
          ? legacyEntryToForm({ entry: matchedLegacy, baseUrl: args.baseUrl ?? '' })
          : createEmptyPackageForm();
    return mergeLegacyJsonIntoForm({ baseForm, patch: item, baseUrl: args.baseUrl ?? '' });
  });
  return { packages };
}
