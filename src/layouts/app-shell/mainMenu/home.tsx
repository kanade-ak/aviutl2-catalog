import { PackageSearch } from 'lucide-react';
import HomePage from '@/features/home/ui/HomePage';
import type { MainMenuPluginDefinition } from './types';

const homePlugin: MainMenuPluginDefinition = {
  id: 'home',
  order: 10,
  labelKey: 'navigation.home',
  icon: PackageSearch,
  page: 'home',
  path: '/',
  matchMode: 'exact',
  shortcut: { code: 'KeyP', label: 'Alt+P' },
  component: HomePage,
};

export default homePlugin;
