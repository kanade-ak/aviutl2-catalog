import { lazy } from 'react';
import { Unplug } from 'lucide-react';
import type { MainMenuPluginDefinition } from './types';

const ExtensionsPage = lazy(() => import('@/features/extensions/ui/ExtensionsPage'));

const extensionsPlugin: MainMenuPluginDefinition = {
  id: 'extensions',
  order: 60,
  labelKey: 'navigation.extensions',
  icon: Unplug,
  page: 'extensions',
  path: '/extensions',
  variant: 'ghost',
  shortcut: { code: 'KeyE', label: 'Alt+E' },
  component: ExtensionsPage,
};

export default extensionsPlugin;
