import { lazy } from 'react';
import RotateCcwClockIcon from '@/components/icons/RotateCcwClockIcon';
import type { MainMenuPluginDefinition } from './types';

const HistoryPage = lazy(() => import('@/features/history/ui/HistoryPage'));

const historyPlugin: MainMenuPluginDefinition = {
  id: 'history',
  order: 70,
  labelKey: 'navigation.history',
  icon: RotateCcwClockIcon,
  page: 'history',
  path: '/history',
  variant: 'ghost',
  shortcut: { code: 'KeyH', label: 'Alt+H' },
  component: HistoryPage,
};

export default historyPlugin;
