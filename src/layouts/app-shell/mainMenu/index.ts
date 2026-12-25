// ./mainMenu/*.tsx に MainMenuPluginDefinition を default export するファイルを追加すると
// サイドバーのメインメニューとルーティングに自動で挿入される
import type { MainMenuPluginDefinition } from './types';

const modules = import.meta.glob<{ default: MainMenuPluginDefinition }>('./*.tsx', { eager: true });

export const MAIN_MENU_PLUGINS: readonly MainMenuPluginDefinition[] = Object.values(modules)
  .map((module) => module.default)
  .filter((plugin): plugin is MainMenuPluginDefinition => Boolean(plugin))
  .toSorted((a, b) => a.order - b.order);

export type { MainMenuPluginDefinition } from './types';
