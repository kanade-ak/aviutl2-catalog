import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import ZoneOverlayPage from '@/features/custom-launch/ui/ZoneOverlayPage';
// eslint-disable-next-line import/no-unassigned-import
import '@/features/custom-launch/ui/zoneOverlay.css';
import { i18n, initializeI18n } from '@/i18n';

const params = new URLSearchParams(window.location.search);
const monitorName = params.get('monitor') ?? '';
const rawIndex = Number(params.get('index') ?? '0');
const monitorIndex = Number.isFinite(rawIndex) ? rawIndex : 0;

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element "#root" was not found.');
}
const root = createRoot(rootElement);

void initializeI18n().finally(() => {
  document.title = i18n.t('settings:customLaunch.overlay.title');
  root.render(
    <I18nextProvider i18n={i18n}>
      <ZoneOverlayPage monitorName={monitorName} monitorIndex={monitorIndex} />
    </I18nextProvider>,
  );
});
