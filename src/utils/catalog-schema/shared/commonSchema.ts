import * as z from 'zod';

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export const isoDateSchema = z.string().refine(isValidIsoDate, { message: 'Invalid ISO calendar date (YYYY-MM-DD)' });
export const generatedAtSchema = z.string().min(1);
export const localeSchema = z.string().min(1);
export const nonEmptyStringSchema = z.string().min(1);
export const sha256Schema = z.string().regex(/^[A-Fa-f0-9]{64}$/);
export const xxh128Schema = z.string().regex(/^[A-Fa-f0-9]{32}$/);

// V1 には大文字を含む既存 ID があるため登録済み ID と同じ互換規則で検証する。
export const catalogPackageIdPattern = /^(?=.*\.)[A-Za-z0-9._-]+$/;
export const catalogPackageIdSchema = z.string().regex(catalogPackageIdPattern);

export const catalogPackageTypeValues = [
  'core',
  'mod',
  'inputPlugin',
  'outputPlugin',
  'generalPlugin',
  'filterPlugin',
  'script',
  'custom',
] as const;

export const catalogPackageRoleValues = ['primaryPackage', 'supportPackage'] as const;

export const catalogPackageTypeSchema = z.enum(catalogPackageTypeValues);
export const catalogPackageRoleSchema = z.enum(catalogPackageRoleValues);

export const relativePathOrUrlSchema = z.string().min(1);
export const nonEmptyStringArraySchema = z.array(nonEmptyStringSchema);

export const markdownRefSchema = z.object({
  markdownSource: relativePathOrUrlSchema,
});

export const deprecationSchema = z.object({
  message: nonEmptyStringSchema,
});

export type CatalogPackageType = z.infer<typeof catalogPackageTypeSchema>;
export type CatalogPackageRole = z.infer<typeof catalogPackageRoleSchema>;
