import { lazy } from 'react';
import { AppWindow } from 'lucide-react';
import type { MainMenuPluginDefinition } from './types';

const CustomLaunchPage = lazy(() => import('@/features/custom-launch/ui/CustomLaunchPage'));

const customLaunchPlugin: MainMenuPluginDefinition = {
  id: 'custom-launch',
  order: 80,
  labelKey: 'navigation.customLaunch',
  icon: AppWindow,
  page: 'custom-launch',
  path: '/custom-launch',
  variant: 'ghost',
  shortcut: { code: 'KeyZ', label: 'Alt+Z' },
  component: CustomLaunchPage,
};

export default customLaunchPlugin;
