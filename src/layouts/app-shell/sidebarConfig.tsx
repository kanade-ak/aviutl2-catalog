import type { ComponentType } from 'react';
import type { ParseKeys } from 'i18next';
import { ExternalLink, FolderOpen, MessagesSquare, PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-react';
import aviutl2Icon from '../../../src-tauri/icons/aviutl2.png';
import type { SidebarButtonVariant, SidebarIconProps, SidebarIconType } from './components/SidebarButton';
import { formatCustomShortcutKey, type CustomShortcut } from '@/utils/customShortcuts';
import { resolveCustomShortcutIcon } from '@/utils/customShortcutIcons';
import { defaultAltShortcutBinding, formatShortcutKeyBinding, type ShortcutKeyBinding } from '@/utils/shortcutKeys';
import { MAIN_MENU_PLUGINS } from './mainMenu';
import { type ActivePage, HOME_LIST_RESTORE_STATE } from './types';

type SidebarRouteMatchMode = 'exact' | 'prefix';

export type SidebarActionId = string;

export type SidebarActionHandler = () => void | Promise<void>;
export type SidebarActionHandlers = Record<string, SidebarActionHandler>;

interface SidebarShortcutDefinition {
  code: KeyboardEvent['code'];
  label: string;
  binding?: ShortcutKeyBinding;
}

interface SidebarRenderContext {
  activePage: ActivePage;
  isSidebarCollapsed: boolean;
  updateAvailableCount: number;
  t: (key: SidebarTranslationKey) => string;
  shortcutOverrides: Readonly<Record<string, ShortcutKeyBinding>>;
}

export type SidebarTranslationKey = ParseKeys<'nav'>;

type SidebarItemLabelDefinition =
  | {
      labelKey: SidebarTranslationKey;
      getLabel?: never;
    }
  | {
      labelKey?: never;
      getLabel: (context: SidebarRenderContext) => string;
    };

type SidebarItemIconDefinition =
  | {
      icon: SidebarIconType;
      getIcon?: never;
    }
  | {
      icon?: never;
      getIcon: (context: SidebarRenderContext) => SidebarIconType;
    };

type SidebarItemDefinition = SidebarItemLabelDefinition &
  SidebarItemIconDefinition & {
    id: SidebarActionId;
    variant?: SidebarButtonVariant;
    page?: string;
    path?: string;
    matchMode?: SidebarRouteMatchMode;
    badgeCount?: number;
    getBadgeCount?: (context: SidebarRenderContext) => number;
    shortcut?: SidebarShortcutDefinition;
    rightIcon?: ComponentType<{ size?: number; className?: string }>;
  };

export interface SidebarSectionDefinition {
  id: 'main-menu' | 'shortcuts' | 'custom-shortcuts' | 'app';
  label?: SidebarTranslationKey;
  className?: string;
  labelClassName?: string;
  hideDivider?: boolean;
  items: readonly SidebarItemDefinition[];
}

export interface ResolvedSidebarItemDefinition {
  id: SidebarActionId;
  label: string;
  icon: SidebarIconType;
  variant: SidebarButtonVariant;
  isActive: boolean;
  badgeCount: number;
  shortcut?: string;
  rightIcon?: ComponentType<{ size?: number; className?: string }>;
}

function AviUtlIcon({ size = 20, className }: SidebarIconProps) {
  return <img src={aviutl2Icon} alt="AviUtl2" width={size} height={size} className={className} />;
}

const feedbackSidebarItem = {
  id: 'feedback',
  labelKey: 'navigation.feedback',
  icon: MessagesSquare,
  page: 'feedback',
  path: '/feedback',
  variant: 'ghost',
  shortcut: { code: 'KeyF', label: 'Alt+F' },
} as const satisfies SidebarItemDefinition;

const settingsSidebarItem = {
  id: 'settings',
  labelKey: 'navigation.settings',
  icon: Settings,
  page: 'settings',
  path: '/settings',
  variant: 'ghost',
  shortcut: { code: 'KeyS', label: 'Alt+S' },
} as const satisfies SidebarItemDefinition;

const mainMenuItems: readonly SidebarItemDefinition[] = MAIN_MENU_PLUGINS.map((plugin) => ({
  id: plugin.id,
  labelKey: plugin.labelKey,
  icon: plugin.icon,
  page: plugin.page,
  path: plugin.path,
  matchMode: plugin.matchMode,
  variant: plugin.variant,
  shortcut: plugin.shortcut,
  getBadgeCount: plugin.getBadgeCount
    ? (context) => plugin.getBadgeCount!({ updateAvailableCount: context.updateAvailableCount })
    : undefined,
}));

export const SIDEBAR_SECTIONS: readonly SidebarSectionDefinition[] = [
  {
    id: 'main-menu',
    label: 'sections.mainMenu',
    labelClassName: 'mb-1',
    hideDivider: true,
    items: mainMenuItems,
  },
  {
    id: 'shortcuts',
    label: 'sections.shortcuts',
    className: 'pt-2',
    labelClassName: 'mt-2 mb-1',
    items: [
      {
        id: 'launch-aviutl2',
        labelKey: 'items.launchAviutl2',
        icon: AviUtlIcon,
        shortcut: { code: 'KeyA', label: 'Alt+A' },
        rightIcon: ExternalLink,
      },
      {
        id: 'open-data-dir',
        labelKey: 'items.openDataDir',
        icon: FolderOpen,
        shortcut: { code: 'KeyD', label: 'Alt+D' },
        rightIcon: ExternalLink,
      },
    ],
  },
  {
    id: 'app',
    className: 'mt-auto border-t border-slate-200 pt-3 dark:border-slate-800',
    items: [
      feedbackSidebarItem,
      settingsSidebarItem,
      {
        id: 'toggle-sidebar',
        getLabel: ({ isSidebarCollapsed, t }) =>
          isSidebarCollapsed ? t('items.openSidebar') : t('items.closeSidebar'),
        getIcon: ({ isSidebarCollapsed }) => (isSidebarCollapsed ? PanelLeftOpen : PanelLeftClose),
        variant: 'ghost',
        shortcut: { code: 'KeyB', label: 'Alt+B' },
      },
    ],
  },
];

export function buildCustomShortcutSection(shortcuts: readonly CustomShortcut[]): SidebarSectionDefinition | null {
  if (shortcuts.length === 0) return null;
  return {
    id: 'custom-shortcuts',
    label: 'sections.customShortcuts',
    className: 'pt-2',
    labelClassName: 'mt-2 mb-1',
    items: shortcuts.map((shortcut) => ({
      id: `custom:${shortcut.id}`,
      getLabel: () => shortcut.name,
      getIcon: () => resolveCustomShortcutIcon(shortcut.iconType, shortcut.iconValue, shortcut.iconNode),
      shortcut: shortcut.keyCode
        ? {
            code: shortcut.keyCode as KeyboardEvent['code'],
            label: formatCustomShortcutKey(shortcut),
            binding: {
              code: shortcut.keyCode,
              ctrl: Boolean(shortcut.keyCtrl),
              alt: Boolean(shortcut.keyAlt),
              shift: Boolean(shortcut.keyShift),
            },
          }
        : undefined,
    })),
  };
}

export interface SidebarVisibilityItem {
  id: SidebarActionId;
  labelKey: SidebarTranslationKey;
}

export interface SidebarVisibilityGroup {
  id: 'main-menu' | 'shortcuts';
  labelKey: SidebarTranslationKey;
  items: readonly SidebarVisibilityItem[];
}

// 設定画面で表示/非表示を切り替えられるサイドバー項目
export const SIDEBAR_VISIBILITY_GROUPS: readonly SidebarVisibilityGroup[] = SIDEBAR_SECTIONS.flatMap((section) => {
  if (section.id !== 'main-menu' && section.id !== 'shortcuts') return [];
  if (!section.label) return [];
  const items = section.items.flatMap((item) => (item.labelKey ? [{ id: item.id, labelKey: item.labelKey }] : []));
  return [{ id: section.id, labelKey: section.label, items }];
});

export const SIDEBAR_SHORTCUTS = SIDEBAR_SECTIONS.flatMap((section) =>
  section.items.flatMap((item) => (item.shortcut ? [{ id: item.id, shortcut: item.shortcut }] : [])),
);

export interface SidebarShortcutSettingItem {
  id: SidebarActionId;
  labelKey: SidebarTranslationKey;
  shortcut: SidebarShortcutDefinition;
}

// 拡張機能設定でキー変更できる既存ショートカット一覧
export const SIDEBAR_SHORTCUT_ITEMS: readonly SidebarShortcutSettingItem[] = SIDEBAR_SECTIONS.flatMap((section) =>
  section.items.flatMap((item) => {
    if (!item.shortcut) return [];
    const labelKey = (item.labelKey ??
      (item.id === 'toggle-sidebar' ? 'items.toggleSidebar' : null)) as SidebarTranslationKey | null;
    if (!labelKey) return [];
    return [{ id: item.id, labelKey, shortcut: item.shortcut }];
  }),
);

export function resolveSidebarShortcutBinding(
  itemId: string,
  shortcut: SidebarShortcutDefinition,
  overrides: Readonly<Record<string, ShortcutKeyBinding>> = {},
): ShortcutKeyBinding {
  return overrides[itemId] ?? shortcut.binding ?? defaultAltShortcutBinding(shortcut.code);
}

function matchesSidebarRoute(pathname: string, item: { path: string; matchMode?: SidebarRouteMatchMode }): boolean {
  if (item.matchMode === 'exact') return pathname === item.path;
  return pathname.startsWith(item.path);
}

export function resolveAppShellActivePage(pathname: string): ActivePage {
  for (const section of SIDEBAR_SECTIONS) {
    for (const item of section.items) {
      if (item.page && item.path && matchesSidebarRoute(pathname, { path: item.path, matchMode: item.matchMode })) {
        return item.page;
      }
    }
  }
  if (pathname.startsWith('/package')) return 'package';
  return '';
}

export function createSidebarRouteActionHandlers(
  navigate: (path: string, options?: { state?: unknown }) => void,
): SidebarActionHandlers {
  const handlers: SidebarActionHandlers = {};
  for (const section of SIDEBAR_SECTIONS) {
    for (const item of section.items) {
      if (!item.path) continue;
      const { id, path, page } = item;
      handlers[id] = () => navigate(path, page === 'home' ? { state: HOME_LIST_RESTORE_STATE } : undefined);
    }
  }
  return handlers;
}

export function resolveSidebarItem(
  item: SidebarItemDefinition,
  context: SidebarRenderContext,
): ResolvedSidebarItemDefinition {
  return {
    id: item.id,
    label: item.getLabel ? item.getLabel(context) : context.t(item.labelKey),
    icon: item.getIcon ? item.getIcon(context) : item.icon,
    variant: item.variant ?? 'default',
    isActive: item.page ? context.activePage === item.page : false,
    badgeCount: item.getBadgeCount ? item.getBadgeCount(context) : (item.badgeCount ?? 0),
    shortcut: item.shortcut
      ? formatShortcutKeyBinding(resolveSidebarShortcutBinding(item.id, item.shortcut, context.shortcutOverrides))
      : undefined,
    rightIcon: item.rightIcon,
  };
}
