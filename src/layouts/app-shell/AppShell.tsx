import { useTranslation } from 'react-i18next';
import { Outlet, useOutletContext } from 'react-router-dom';
import ErrorDialog from '@/components/ErrorDialog';
import PortableMismatchAlert from '@/components/PortableMismatchAlert';
import AppSidebar from './components/AppSidebar';
import useAppShellState from './hooks/useAppShellState';
import type { HomeContextValue } from './types';
import { cn } from '@/lib/cn';

export default function AppShell() {
  const { t } = useTranslation('settings');
  const state = useAppShellState();

  return (
    <div className="flex h-full bg-slate-50 dark:bg-slate-950 font-sans text-slate-800 dark:text-slate-100 overflow-hidden">
      <AppSidebar
        isSidebarCollapsed={state.isSidebarCollapsed}
        activePage={state.activePage}
        updateAvailableCount={state.updateAvailableCount}
        actionHandlers={state.sidebarActionHandlers}
      />

      <main className="flex-1 flex flex-col min-w-0 bg-slate-50 dark:bg-slate-950">
        {state.portableModeMismatch && state.activePage !== 'settings' ? (
          <div className="shrink-0 px-6 pt-3">
            <PortableMismatchAlert
              message={t('app.portableMode.mismatchWarning')}
              actionLabel={t('app.portableMode.switchToPortable')}
              disabled={state.portableFixBusy}
              onSwitch={() => void state.enablePortableModeForActiveProfile()}
            />
          </div>
        ) : null}
        <div
          className={cn(
            'flex-1',
            state.activePage === 'home'
              ? 'overflow-hidden px-0 pt-0 pb-0'
              : 'overflow-y-auto scroll-smooth px-6 [scrollbar-gutter:stable]',
            state.activePage === 'register' ? 'pt-0 pb-0' : state.activePage === 'home' ? '' : 'pt-6 pb-6',
          )}
          ref={state.activePage === 'home' ? undefined : state.scrollContainerRef}
        >
          <Outlet context={state.outletContext} />
        </div>
      </main>

      <ErrorDialog open={Boolean(state.error)} message={state.error} onClose={() => state.setError('')} />
    </div>
  );
}

export function useHomeContext(): HomeContextValue {
  return useOutletContext<HomeContextValue>();
}
