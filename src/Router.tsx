// アプリケーションのルーティング設定
import { Suspense, lazy } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import RouterFallback from '@/components/RouterFallback';
import DeepLinkHandler from '@/features/deep-link/ui/DeepLinkHandler';
import DeprecatedPackagesDialog from '@/features/deprecation/DeprecatedPackagesDialog';
import AppShell from '@/layouts/app-shell/AppShell';
import { MAIN_MENU_PLUGINS } from '@/layouts/app-shell/mainMenu';
import { APP_ROUTE_PATHS } from '@/routePaths';

const Package = lazy(() => import('@/features/package/ui/PackagePage'));
const Settings = lazy(() => import('@/features/settings/ui/SettingsPage'));
const Feedback = lazy(() => import('@/features/feedback/ui/FeedbackPage'));

export default function AppRouter() {
  const { t } = useTranslation('common');

  return (
    <BrowserRouter>
      <DeepLinkHandler />
      <DeprecatedPackagesDialog />
      <Suspense fallback={<div className="p-6">{t('router.loading')}</div>}>
        <Routes>
          <Route element={<AppShell />}>
            {MAIN_MENU_PLUGINS.map((plugin) => {
              const Page = plugin.component;
              return <Route key={plugin.id} path={plugin.path} element={<Page />} />;
            })}
            <Route path={APP_ROUTE_PATHS.settings} element={<Settings />} />
            <Route path={APP_ROUTE_PATHS.feedback} element={<Feedback />} />
            <Route path={APP_ROUTE_PATHS.packageDraftPreview} element={<Package />} />
            <Route path={APP_ROUTE_PATHS.packageDetail} element={<Package />} />
            <Route path="*" element={<RouterFallback />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
