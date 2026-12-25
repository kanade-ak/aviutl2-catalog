import { SubmitEndpointResponse } from '@/lib/submitEndpoint';
import type { DeviceInfo } from '@/utils/diagnostics/types';
import type { PackageTypeFilterKey } from '@/utils/query';
export type { DeviceCpuInfo, DeviceGpuInfo, DeviceInfo, DeviceOsInfo } from '@/utils/diagnostics/types';

export type FeedbackPackageTypeKey = Exclude<PackageTypeFilterKey, 'all'>;

export interface FeedbackInstalledPackageItem {
  id: string;
  name: string;
  version: string;
  typeKey: FeedbackPackageTypeKey;
  entry: string;
}

export interface FeedbackInstalledPackageGroup {
  typeKey: FeedbackPackageTypeKey;
  items: FeedbackInstalledPackageItem[];
}

export type FeedbackMode = 'bug' | 'inquiry';
export type SubmitAction = 'issues' | 'feedback';

export interface BugFormState {
  title: string;
  detail: string;
  contact: string;
  includeApp: boolean;
  includeDevice: boolean;
  includeLog: boolean;
}

export interface InquiryFormState {
  title: string;
  detail: string;
  contact: string;
}

export interface FeedbackSuccessDialogState {
  open: boolean;
  message: string;
  url: string;
}

export interface FeedbackDiagnosticsSnapshot {
  device: DeviceInfo | null;
  installedPackages: string[];
  installedPackageGroups: FeedbackInstalledPackageGroup[];
  appLog: string;
  appVersion: string;
}

export interface FeedbackDiagnosticsState extends FeedbackDiagnosticsSnapshot {
  loading: boolean;
}

interface FeedbackSubmitPayloadBase {
  title: string;
  body: string;
  labels: string[];
  contact?: string;
}

export interface BugSubmitPayload extends FeedbackSubmitPayloadBase {
  action: 'issues';
  appVersion?: string;
  os?: string;
  cpu?: string;
  gpu?: string;
  installed?: string[];
}

export interface InquirySubmitPayload extends FeedbackSubmitPayloadBase {
  action: 'feedback';
}

export interface ParsedSubmitResponse {
  json: SubmitEndpointResponse | null;
  text: string;
}
