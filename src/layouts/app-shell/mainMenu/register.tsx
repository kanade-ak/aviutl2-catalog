import { lazy } from 'react';
import { PlusCircle } from 'lucide-react';
import type { MainMenuPluginDefinition } from './types';

const RegisterPage = lazy(() => import('@/features/register/ui/RegisterPage'));

const registerPlugin: MainMenuPluginDefinition = {
  id: 'register',
  order: 50,
  labelKey: 'navigation.register',
  icon: PlusCircle,
  page: 'register',
  path: '/register',
  variant: 'ghost',
  shortcut: { code: 'KeyR', label: 'Alt+R' },
  component: RegisterPage,
};

export default registerPlugin;
