import { LICENSE_TEMPLATE_TYPES } from './constants';
import { createEmptyCopyright, createEmptyLicense } from './factories';
import { generateKey } from './helpers';
import type { RegisterLicense } from './types';
import {
  isOtherRegisterLicenseType,
  isUnknownRegisterLicenseType,
  normalizeRegisterLicenseType,
} from '@/utils/licenseTemplates';

type UnknownRecord = Record<string, unknown>;

interface ParsedLicenseInput {
  type: string;
  name: string;
  isCustom: boolean;
  licenseBody: string;
  copyrights: Array<{ years: string; holder: string }>;
}

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' ? (value as UnknownRecord) : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseLicenseInput(value: unknown): ParsedLicenseInput | null {
  const target = asRecord(value);
  if (!target) return null;
  const copyrights = (Array.isArray(target.copyrights) ? target.copyrights : []).map((item) => {
    const row = asRecord(item);
    return { years: asString(row?.years), holder: asString(row?.holder) };
  });
  return {
    type: asString(target.type),
    name: asString(target.name),
    isCustom: target.isCustom === true,
    licenseBody: asString(target.licenseBody),
    copyrights,
  };
}

export function parseLicenses(rawLicenses: unknown, legacyLicense = ''): RegisterLicense[] {
  const parsedLicenses = (Array.isArray(rawLicenses) ? rawLicenses : [])
    .map(parseLicenseInput)
    .filter((license): license is ParsedLicenseInput => license !== null)
    .map((target) => {
      const rawType = target.type;
      const sourceName = target.name.trim();
      const normalizedType = normalizeRegisterLicenseType(rawType);
      const isUnknown = isUnknownRegisterLicenseType(normalizedType);
      const isTemplateType = LICENSE_TEMPLATE_TYPES.has(rawType);
      const type: RegisterLicense['type'] =
        normalizedType || (isTemplateType ? (rawType as RegisterLicense['type']) : 'other');
      const licenseName = sourceName || (!isUnknown && !isTemplateType && rawType !== 'custom' ? rawType : '');
      const licenseBody = target.licenseBody;
      const isCustom =
        target.isCustom ||
        isUnknownRegisterLicenseType(type) ||
        isOtherRegisterLicenseType(type) ||
        !!licenseBody.trim();
      const copyrights = target.copyrights.length
        ? target.copyrights.map((copyright) => ({
            key: generateKey(),
            years: copyright.years,
            holder: copyright.holder,
          }))
        : [createEmptyCopyright()];
      return { key: generateKey(), type, licenseName, isCustom, licenseBody, copyrights };
    });
  if (parsedLicenses.length > 0) return parsedLicenses;
  if (legacyLicense) {
    const rawType = String(legacyLicense || '');
    const normalizedType = normalizeRegisterLicenseType(rawType);
    const isUnknown = isUnknownRegisterLicenseType(normalizedType);
    const isTemplateType = LICENSE_TEMPLATE_TYPES.has(rawType);
    const type: RegisterLicense['type'] =
      normalizedType || (isTemplateType ? (rawType as RegisterLicense['type']) : 'other');
    const licenseName = !isUnknown && !isTemplateType && rawType !== 'custom' ? rawType : '';
    return [{ ...createEmptyLicense(), type, licenseName, isCustom: false }];
  }
  return [createEmptyLicense()];
}

export function getFileExtension(name = ''): string {
  const index = name.lastIndexOf('.');
  if (index <= 0 || index === name.length - 1) return '';
  return name.slice(index + 1).toLowerCase();
}
