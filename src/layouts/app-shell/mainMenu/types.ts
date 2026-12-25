import type { ComponentType } from 'react';
import type { ParseKeys } from 'i18next';
import type { SidebarButtonVariant, SidebarIconType } from '../components/SidebarButton';

export type MainMenuTranslationKey = ParseKeys<'nav'>;

export interface MainMenuPluginDefinition {
  id: string;
  order: number;
  labelKey: MainMenuTranslationKey;
  icon: SidebarIconType;
  page: string;
  path: string;
  matchMode?: 'exact' | 'prefix';
  variant?: SidebarButtonVariant;
  shortcut?: { code: KeyboardEvent['code']; label: string };
  component: ComponentType;
  getBadgeCount?: (context: { updateAvailableCount: number }) => number;
}
