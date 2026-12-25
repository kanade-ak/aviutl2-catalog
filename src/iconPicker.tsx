import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import IconPickerPage from '@/features/icon-picker/ui/IconPickerPage';
import { applyBootThemeInitClass, showCurrentWindow } from '@/bootstrap/window';
import { i18n, initializeI18n } from '@/i18n';
// eslint-disable-next-line import/no-unassigned-import
import '@/styles/index.css';

applyBootThemeInitClass();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element "#root" was not found.');
}
const root = createRoot(rootElement);

void initializeI18n().finally(() => {
  document.title = i18n.t('common:backend.windowTitles.iconPicker');
  root.render(
    <I18nextProvider i18n={i18n}>
      <IconPickerPage />
    </I18nextProvider>,
  );
  requestAnimationFrame(() => {
    document.documentElement.classList.remove('theme-init');
    void showCurrentWindow();
  });
});
