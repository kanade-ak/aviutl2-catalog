import { lazy } from 'react';
import { Link } from 'lucide-react';
import type { MainMenuPluginDefinition } from './types';

const LinksPage = lazy(() => import('@/features/links/ui/LinksPage'));

const linksPlugin: MainMenuPluginDefinition = {
  id: 'links',
  order: 30,
  labelKey: 'navigation.links',
  icon: Link,
  page: 'links',
  path: '/links',
  variant: 'ghost',
  shortcut: { code: 'KeyL', label: 'Alt+L' },
  component: LinksPage,
};

export default linksPlugin;
