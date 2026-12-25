import type { BugFormState, FeedbackMode, FeedbackSuccessDialogState, InquiryFormState, SubmitAction } from './types';

export const FEEDBACK_REPO_URL = 'https://github.com/kanade-ak/aviutl2-catalog';
export const FEEDBACK_ISSUES_URL = `${FEEDBACK_REPO_URL}/issues`;
export const FEEDBACK_NEW_ISSUE_URL = `${FEEDBACK_REPO_URL}/issues/new`;
export const FEEDBACK_X_HANDLE = '@kanade_tuku';
export const FEEDBACK_X_URL = 'https://x.com/kanade_tuku';

export const FEEDBACK_INITIAL_MODE: FeedbackMode = 'bug';

export const SUBMIT_ACTIONS = {
  bug: 'issues',
  inquiry: 'feedback',
} as const satisfies Record<FeedbackMode, SubmitAction>;

export const DEFAULT_BUG_FORM: BugFormState = {
  title: '',
  detail: '',
  contact: '',
  includeApp: true,
  includeDevice: true,
  includeLog: true,
};

export const DEFAULT_INQUIRY_FORM: InquiryFormState = {
  title: '',
  detail: '',
  contact: '',
};

export const EMPTY_SUCCESS_DIALOG: FeedbackSuccessDialogState = {
  open: false,
  message: '',
  url: '',
};
