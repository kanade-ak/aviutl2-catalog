/**
 * 送信先は VITE_SUBMIT_ENDPOINT のみで切り替える:
 * - 本番: https://submit-api.neosku.workers.dev/api/submit (Cloudflare Worker へ multipart POST)
 * - テスト用 GitHub PR: github-pr://<owner>/<repo> (gh CLI 経由で PR 作成)
 */
import * as tauriHttp from '@tauri-apps/plugin-http';
import * as z from 'zod';
import { i18n } from '@/i18n';
import type { SubmitEndpointResponse } from '@/lib/submitEndpoint';
import { ipc } from '@/utils/invokeIpc';
import type { RegisterSourceSubmitFile } from './build';
import type { SubmitPackagePayload } from '../ui/types';

const PRODUCTION_SUBMIT_ENDPOINT = 'https://submit-api.neosku.workers.dev/api/submit';
const BLOCKED_GH_PR_REPOS = new Set(['neosku/aviutl2-catalog-data']);
const SUBMIT_TIMEOUT_MS = 30000;

const submitEndpointResponseSchema = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
  detail: z.string().optional(),
  pr_url: z.string().optional(),
  public_issue_url: z.string().optional(),
  url: z.string().optional(),
});

export type SubmitTargetInfo =
  | {
      kind: 'http';
      url: string;
      displayLabel: string;
      isTestTarget: boolean;
    }
  | {
      kind: 'github-pr';
      repo: string;
      baseBranch?: string;
      displayLabel: string;
      isTestTarget: true;
    };

export interface SendCatalogSubmissionArgs {
  endpoint: string;
  payload: SubmitPackagePayload;
  files: RegisterSourceSubmitFile[];
}

export interface SendCatalogSubmissionResult {
  url: string;
  message: string;
}

export function resolveSubmitTarget(rawEndpoint: string): SubmitTargetInfo {
  const endpoint = String(rawEndpoint || '').trim();
  if (!endpoint) {
    throw new Error(i18n.t('common:errors.submitEndpointRequired'));
  }

  const ghMatch = endpoint.match(/^github-pr:\/\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:@([A-Za-z0-9._/-]+))?$/i);
  if (ghMatch) {
    const repo = ghMatch[1];
    const baseBranch = ghMatch[2]?.trim() || undefined;
    if (BLOCKED_GH_PR_REPOS.has(repo.toLowerCase())) {
      throw new Error(i18n.t('register:errors.submitBlockedOfficialRepo', { repo }));
    }
    return {
      kind: 'github-pr',
      repo,
      baseBranch,
      displayLabel: baseBranch ? `${repo} (${baseBranch})` : repo,
      isTestTarget: true,
    };
  }

  const isLocalHttp = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(endpoint);
  if (!/^https:\/\//i.test(endpoint) && !isLocalHttp) {
    throw new Error(i18n.t('common:errors.submitEndpointHttps'));
  }

  let displayLabel = endpoint;
  try {
    const parsed = new URL(endpoint);
    displayLabel = parsed.host;
  } catch {}

  const isProduction = endpoint.toLowerCase() === PRODUCTION_SUBMIT_ENDPOINT;
  return {
    kind: 'http',
    url: endpoint,
    displayLabel,
    isTestTarget: !isProduction,
  };
}

export function describeSubmitTargetSafe(rawEndpoint: string): SubmitTargetInfo | null {
  try {
    return resolveSubmitTarget(rawEndpoint);
  } catch {
    return null;
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function mapUploadPathToRepoPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (normalized === 'index.json') return 'index.json';
  if (normalized.startsWith('md/') || normalized.startsWith('image/')) return normalized;
  if (/\.md$/i.test(normalized)) return `md/${normalized}`;
  return `image/${normalized}`;
}

function buildTestPrBody(payload: SubmitPackagePayload, repoPaths: string[]): string {
  const lines = [
    '### パッケージ情報',
    `- ID: ${payload.packageId}`,
    `- パッケージ名: ${payload.packageName}`,
    `- 作者: ${payload.packageAuthor}`,
    '- 形式: v1',
    '',
  ];
  if (payload.sender) {
    lines.push('### 送信者', payload.sender, '');
  }
  lines.push('### ファイル一覧', ...repoPaths.map((p) => `- ${p}`));
  return lines.join('\n');
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `submit-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isTauriRuntimeAvailable(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function isTauriHttpUnavailableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /__TAURI_INTERNALS__|not running inside Tauri|cannot find module|invoke is not a function/i.test(message);
}

async function fetchAndReadSubmitResponse(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; responseJson: SubmitEndpointResponse | null; responseText: string }> {
  const controller = new AbortController();
  const requestInit: RequestInit = { ...init, signal: controller.signal };
  const { promise: timeoutPromise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    controller.abort();
    reject(new Error(i18n.t('register:errors.submitTimeout', { seconds: Math.round(timeoutMs / 1000) })));
  }, timeoutMs);

  try {
    return await Promise.race([
      (async () => {
        // 送信後の通信断で browser fetch へ再送すると二重投稿になるため Tauri ランタイムが無い場合のみブラウザ fetch へフォールバックする
        let res: Response;
        if (isTauriRuntimeAvailable()) {
          try {
            res = await tauriHttp.fetch(url, requestInit);
          } catch (tauriErr) {
            if (!controller.signal.aborted && isTauriHttpUnavailableError(tauriErr)) {
              res = await fetch(url, requestInit);
            } else {
              throw tauriErr;
            }
          }
        } else {
          res = await fetch(url, requestInit);
        }
        const contentType = res.headers.get('content-type') || '';
        let responseJson: SubmitEndpointResponse | null = null;
        let responseText = '';
        if (contentType.includes('application/json')) {
          const parsed = await res.json().catch(() => null);
          const validated = submitEndpointResponseSchema.safeParse(parsed);
          responseJson = validated.success ? validated.data : null;
        } else if (res.status !== 204) {
          responseText = await res.text().catch(() => '');
        }
        return { ok: res.ok, status: res.status, responseJson, responseText };
      })(),
      timeoutPromise,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function sendCatalogSubmission(args: SendCatalogSubmissionArgs): Promise<SendCatalogSubmissionResult> {
  const target = resolveSubmitTarget(args.endpoint);

  if (target.kind === 'github-pr') {
    const repoFiles = await Promise.all(
      args.files.map(async (entry) => ({
        path: mapUploadPathToRepoPath(entry.path),
        contentBase64: await blobToBase64(entry.file),
      })),
    );
    const body = buildTestPrBody(
      args.payload,
      repoFiles.map((f) => f.path),
    );
    const response = await ipc.submitCatalogPrViaGh({
      request: {
        repo: target.repo,
        baseBranch: target.baseBranch,
        title: args.payload.title,
        body,
        branchPrefix: args.payload.packageId,
        labels: args.payload.labels,
        files: repoFiles,
      },
    });
    return {
      url: response.pr_url || '',
      message: response.message || i18n.t('common:submit.successDefault'),
    };
  }

  const formData = new FormData();
  for (const sourceFile of args.files) {
    formData.append('files[]', sourceFile.file, sourceFile.path);
  }
  formData.append('payload', JSON.stringify(args.payload));

  const idempotencyKey = createIdempotencyKey();
  const { ok, status, responseJson, responseText } = await fetchAndReadSubmitResponse(
    target.url,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: formData,
    },
    SUBMIT_TIMEOUT_MS,
  );
  if (!ok) {
    const responseError = typeof responseJson?.error === 'string' ? responseJson.error : '';
    const responseMessage = typeof responseJson?.message === 'string' ? responseJson.message : '';
    const responseDetail = typeof responseJson?.detail === 'string' ? responseJson.detail : '';
    const message = responseError || responseMessage || responseDetail || responseText || `HTTP ${status}`;
    throw new Error(message);
  }

  const url =
    (typeof responseJson?.pr_url === 'string' && responseJson.pr_url) ||
    (typeof responseJson?.public_issue_url === 'string' && responseJson.public_issue_url) ||
    (typeof responseJson?.url === 'string' && responseJson.url) ||
    '';
  const message =
    (typeof responseJson?.message === 'string' ? responseJson.message : '') ||
    responseText ||
    i18n.t('common:submit.successDefault');
  return { url, message };
}
