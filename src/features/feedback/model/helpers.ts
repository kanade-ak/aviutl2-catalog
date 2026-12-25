import { FEEDBACK_NEW_ISSUE_URL, SUBMIT_ACTIONS } from './constants';
import type {
  BugFormState,
  FeedbackDiagnosticsSnapshot,
  FeedbackInstalledPackageGroup,
  FeedbackInstalledPackageItem,
  FeedbackMode,
  FeedbackPackageTypeKey,
  BugSubmitPayload,
  InquiryFormState,
  InquirySubmitPayload,
  ParsedSubmitResponse,
} from './types';
import * as z from 'zod';
import { i18n } from '@/i18n';
import { ORDERED_PACKAGE_TYPE_KEYS, packageTypeKeyFromRaw, packageTypeKeyToTranslationKey } from '@/utils/query';

type BugPayloadDiagnostics = Pick<FeedbackDiagnosticsSnapshot, 'device' | 'installedPackages' | 'appVersion'> & {
  installedPackageGroups?: FeedbackInstalledPackageGroup[];
};

export interface FeedbackCatalogPackageMeta {
  id: string;
  name?: string;
  packageType?: string;
}

export const FEEDBACK_PACKAGE_TYPE_ORDER: readonly FeedbackPackageTypeKey[] = ORDERED_PACKAGE_TYPE_KEYS.filter(
  (key): key is FeedbackPackageTypeKey => key !== 'all',
);
const submitEndpointResponseSchema = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
  detail: z.string().optional(),
  pr_url: z.string().optional(),
  public_issue_url: z.string().optional(),
  url: z.string().optional(),
});

function formatOs(device: BugPayloadDiagnostics['device']) {
  const nameVersion = `${device?.os?.name || ''} ${device?.os?.version || ''}`.trim();
  const arch = String(device?.os?.arch || '').trim();
  if (!nameVersion && !arch) return '';
  if (!arch) return nameVersion;
  return nameVersion ? `${nameVersion} (${arch})` : arch;
}

function formatCpu(device: BugPayloadDiagnostics['device']) {
  return `${device?.cpu?.model || ''}${device?.cpu?.cores ? ` / Cores: ${device.cpu.cores}` : ''}${
    device?.cpu?.logicalProcessors ? ` / Logical: ${device.cpu.logicalProcessors}` : ''
  }${device?.cpu?.maxClockMHz ? ` / Max Clock: ${device.cpu.maxClockMHz} MHz` : ''}`.trim();
}

function formatGpu(device: BugPayloadDiagnostics['device']) {
  return `${device?.gpu?.name || device?.gpu?.vendor || ''} ${device?.gpu?.driver || ''}`.trim();
}

export function buildGitHubIssueBody(bug: BugFormState, diagnostics: BugPayloadDiagnostics): string {
  const parts: string[] = [bug.detail.trim()];
  const metaLines: string[] = [];
  const contact = bug.contact.trim();
  if (contact) metaLines.push(`**Contact:** ${contact}`);
  if (bug.includeApp) {
    const appVersion = String(diagnostics.appVersion || '').trim();
    if (appVersion) metaLines.push(`**App Version:** ${appVersion}`);
    const groups = diagnostics.installedPackageGroups;
    if (groups && groups.length > 0) {
      const totalCount = groups.reduce((sum, group) => sum + group.items.length, 0);
      metaLines.push(`**Installed Packages (${totalCount}):**`);
      groups.forEach((group) => {
        const typeLabel = i18n.t(`common:packageTypes.${packageTypeKeyToTranslationKey(group.typeKey)}`);
        metaLines.push(`[${typeLabel}]`);
        group.items.forEach((item) => metaLines.push(`- ${item.entry}`));
      });
    } else if (diagnostics.installedPackages.length > 0) {
      metaLines.push(`**Installed Packages (${diagnostics.installedPackages.length}):**`);
      diagnostics.installedPackages.forEach((entry) => metaLines.push(`- ${entry}`));
    }
  }
  if (bug.includeDevice) {
    const os = formatOs(diagnostics.device);
    const cpu = formatCpu(diagnostics.device);
    const gpu = formatGpu(diagnostics.device);
    if (os) metaLines.push(`**OS:** ${os}`);
    if (cpu) metaLines.push(`**CPU:** ${cpu}`);
    if (gpu) metaLines.push(`**GPU:** ${gpu}`);
  }
  if (metaLines.length > 0) {
    parts.push('', '---', '', ...metaLines);
  }
  return parts.join('\n').trim();
}

function truncateBodyToEncodedBudget(body: string, maxEncodedLength: number): string {
  if (maxEncodedLength <= 0) return '';
  if (encodeURIComponent(body).length <= maxEncodedLength) return body;
  const suffix = '\n\n…';
  if (encodeURIComponent(suffix).length > maxEncodedLength) return '';
  const chars = Array.from(body);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = chars.slice(0, mid).join('') + suffix;
    if (encodeURIComponent(candidate).length <= maxEncodedLength) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return chars.slice(0, low).join('') + suffix;
}

export function buildGitHubIssueUrl(bug: BugFormState, diagnostics: BugPayloadDiagnostics): string {
  const rawTitle = `${i18n.t('feedback:payload.bugTitlePrefix')}: ${bug.title.trim()}`;
  const titleChars = Array.from(rawTitle);
  const title = titleChars.length > 200 ? `${titleChars.slice(0, 199).join('')}…` : rawTitle;
  const body = buildGitHubIssueBody(bug, diagnostics);
  const baseUrl = `${FEEDBACK_NEW_ISSUE_URL}?title=${encodeURIComponent(title)}&body=`;
  // ブラウザ/GitHub の URL 長制限を避けるため本文はエンコード後の長さで予算を設ける
  const maxEncodedBodyLength = Math.max(0, 7000 - baseUrl.length);
  const safeBody = truncateBodyToEncodedBudget(body, maxEncodedBodyLength);
  return `${baseUrl}${encodeURIComponent(safeBody)}`;
}

export function validateSubmitEndpoint(submitEndpoint: string) {
  if (!submitEndpoint) return i18n.t('common:errors.submitEndpointRequired');
  if (!/^https:\/\//i.test(submitEndpoint)) return i18n.t('common:errors.submitEndpointHttps');
  return '';
}

export function buildBugPayload(bug: BugFormState, diagnostics: BugPayloadDiagnostics): BugSubmitPayload {
  const os = bug.includeDevice ? formatOs(diagnostics.device) : '';
  const cpu = bug.includeDevice ? formatCpu(diagnostics.device) : '';
  const gpu = bug.includeDevice ? formatGpu(diagnostics.device) : '';
  const installed =
    bug.includeApp && diagnostics.installedPackages.length > 0 ? diagnostics.installedPackages : undefined;
  return {
    action: SUBMIT_ACTIONS.bug,
    title: `${i18n.t('feedback:payload.bugTitlePrefix')}: ${bug.title.trim()}`,
    body: bug.detail.trim(),
    labels: ['bug', 'from-client'],
    contact: bug.contact.trim() || undefined,
    appVersion: bug.includeApp ? diagnostics.appVersion || undefined : undefined,
    os: os || undefined,
    cpu: cpu || undefined,
    gpu: gpu || undefined,
    installed,
  };
}

export function buildInquiryPayload(inquiry: InquiryFormState): InquirySubmitPayload {
  return {
    action: SUBMIT_ACTIONS.inquiry,
    title: `${i18n.t('feedback:payload.inquiryTitlePrefix')}: ${inquiry.title.trim()}`,
    body: inquiry.detail.trim(),
    labels: ['inquiry', 'from-client'],
    contact: inquiry.contact.trim() || undefined,
  };
}

export function appendAttachments(formData: FormData, attachments: File[]) {
  attachments.forEach((file) => {
    formData.append('files[]', file, file.name || 'attachment');
  });
}

export function appendAppLog(formData: FormData, appLog: string, enabled: boolean) {
  if (!enabled || !appLog) return;
  const blob = new Blob([appLog], { type: 'text/plain' });
  formData.append('files[]', blob, 'app.log');
}

export function mergeAttachments(current: File[], selected: File[]) {
  const merged = Array.from(current);
  const existing = new Set(merged.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
  selected.forEach((file) => {
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    if (existing.has(key)) return;
    merged.push(file);
    existing.add(key);
  });
  return merged;
}

export function groupAndSortInstalledPackages(
  installedMap: unknown,
  catalogItems: readonly FeedbackCatalogPackageMeta[] = [],
): FeedbackInstalledPackageGroup[] {
  if (!installedMap || typeof installedMap !== 'object') return [];
  const metaById = new Map<string, FeedbackCatalogPackageMeta>();
  for (const item of catalogItems) {
    const id = String(item?.id ?? '').trim();
    if (id) metaById.set(id.toLowerCase(), item);
  }

  const buckets = new Map<FeedbackPackageTypeKey, FeedbackInstalledPackageItem[]>(
    FEEDBACK_PACKAGE_TYPE_ORDER.map((typeKey) => [typeKey, []]),
  );

  const entries = Object.entries(installedMap as Record<string, unknown>);
  for (const [rawId, version] of entries) {
    const id = String(rawId || '').trim();
    if (!id) continue;
    const meta = metaById.get(id.toLowerCase());
    const typeKey = packageTypeKeyFromRaw(meta?.packageType);
    const normalizedVersion = typeof version === 'string' ? version.trim() : String(version ?? '').trim();
    const entry = normalizedVersion ? `${id} ${normalizedVersion}` : id;
    const name = String(meta?.name ?? '').trim() || id;
    buckets.get(typeKey)?.push({
      id,
      name,
      version: normalizedVersion,
      typeKey,
      entry,
    });
  }

  const groups: FeedbackInstalledPackageGroup[] = [];
  let remaining = 300;
  for (const typeKey of FEEDBACK_PACKAGE_TYPE_ORDER) {
    if (remaining <= 0) break;
    const list = buckets.get(typeKey);
    if (!list || list.length === 0) continue;
    const sorted = list
      .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .slice(0, remaining);
    remaining -= sorted.length;
    if (sorted.length > 0) {
      groups.push({ typeKey, items: sorted });
    }
  }
  return groups;
}

export function toInstalledPackages(
  installedMap: unknown,
  catalogItems: readonly FeedbackCatalogPackageMeta[] = [],
): string[] {
  return groupAndSortInstalledPackages(installedMap, catalogItems).flatMap((group) =>
    group.items.map((item) => item.entry),
  );
}

export async function parseSubmitResponse(response: Response): Promise<ParsedSubmitResponse> {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const raw = await response.json().catch(() => null);
    const parsed = submitEndpointResponseSchema.safeParse(raw);
    return { json: parsed.success ? parsed.data : null, text: '' };
  }
  if (response.status !== 204) {
    const text = await response.text().catch(() => '');
    return { json: null, text };
  }
  return { json: null, text: '' };
}

export function resolveSubmitErrorMessage(response: Response, parsed: ParsedSubmitResponse) {
  return parsed.json?.error || parsed.json?.message || parsed.json?.detail || parsed.text || `HTTP ${response.status}`;
}

export function resolveSubmitSuccessMessage(mode: FeedbackMode, parsed: ParsedSubmitResponse) {
  const fallback = mode === 'bug' ? i18n.t('feedback:messages.bugSuccess') : i18n.t('feedback:messages.inquirySuccess');
  return parsed.json?.message || parsed.text || fallback;
}

export function resolveSubmitSuccessUrl(parsed: ParsedSubmitResponse) {
  return parsed.json?.pr_url || parsed.json?.public_issue_url || parsed.json?.url || '';
}

export function toErrorMessage(error: unknown, fallback = i18n.t('common:errors.submitFailed')) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return fallback;
}
