export const APP_ROUTE_PATHS = {
  home: '/',
  links: '/links',
  updates: '/updates',
  settings: '/settings',
  register: '/register',
  feedback: '/feedback',
  niconiCommons: '/niconi-commons',
  extensions: '/extensions',
  history: '/history',
  customLaunch: '/custom-launch',
  packageDraftPreview: '/package/draft/:draftId',
  packageDetail: '/package/:id',
} as const;

export const PACKAGE_DETAIL_PATH_PREFIX = APP_ROUTE_PATHS.packageDetail.replace(':id', '');
