import { lazy } from 'react';
import { RefreshCw } from 'lucide-react';
import type { MainMenuPluginDefinition } from './types';

const UpdatesPage = lazy(() => import('@/features/updates/ui/UpdatesPage'));

const updatesPlugin: MainMenuPluginDefinition = {
  id: 'updates',
  order: 20,
  labelKey: 'navigation.updates',
  icon: RefreshCw,
  page: 'updates',
  path: '/updates',
  shortcut: { code: 'KeyU', label: 'Alt+U' },
  component: UpdatesPage,
  getBadgeCount: ({ updateAvailableCount }) => updateAvailableCount,
};

export default updatesPlugin;
