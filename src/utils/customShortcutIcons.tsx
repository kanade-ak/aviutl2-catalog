import {
  AppWindow,
  Bookmark,
  ExternalLink,
  FileText,
  FolderOpen,
  Gamepad2,
  Globe,
  Heart,
  Image,
  Link,
  MessageSquare,
  Music,
  Play,
  Settings,
  Sparkles,
  Star,
  Terminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { createElement, isValidElement, type ComponentType, type ReactElement } from 'react';
import type { SidebarIconProps, SidebarIconType } from '@/layouts/app-shell/components/SidebarButton';
import type { CustomShortcutIconNode, CustomShortcutIconType } from './customShortcuts';
import { toDisplayAssetUrl } from './displayAssetUrl';

export interface CustomShortcutIconPreset {
  key: string;
  icon: LucideIcon;
}

export const CUSTOM_SHORTCUT_ICON_PRESETS: readonly CustomShortcutIconPreset[] = [
  { key: 'globe', icon: Globe },
  { key: 'app', icon: AppWindow },
  { key: 'folder', icon: FolderOpen },
  { key: 'link', icon: Link },
  { key: 'external', icon: ExternalLink },
  { key: 'wrench', icon: Wrench },
  { key: 'star', icon: Star },
  { key: 'heart', icon: Heart },
  { key: 'sparkles', icon: Sparkles },
  { key: 'gamepad', icon: Gamepad2 },
  { key: 'music', icon: Music },
  { key: 'image', icon: Image },
  { key: 'file', icon: FileText },
  { key: 'terminal', icon: Terminal },
  { key: 'settings', icon: Settings },
  { key: 'message', icon: MessageSquare },
  { key: 'bookmark', icon: Bookmark },
  { key: 'play', icon: Play },
];

const PRESET_MAP = new Map(CUSTOM_SHORTCUT_ICON_PRESETS.map((preset) => [preset.key, preset.icon]));

export function getCustomShortcutPresetIcon(key: string): LucideIcon {
  return PRESET_MAP.get(key) ?? Globe;
}

const ALLOWED_SVG_TAGS = new Set(['path', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'rect']);

function renderLucideIconNode(
  iconNode: CustomShortcutIconNode,
  size: number,
  className?: string,
): ReactElement<SidebarIconProps> {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ? `lucide ${className}` : 'lucide'}
      aria-hidden="true"
    >
      {iconNode
        .filter(([tag]) => ALLOWED_SVG_TAGS.has(tag))
        .map(([tag, attrs], index) => createElement(tag, { ...attrs, key: attrs.key || `node-${index}` }))}
    </svg>
  ) as ReactElement<SidebarIconProps>;
}

export function resolveCustomShortcutIcon(
  iconType: CustomShortcutIconType,
  iconValue: string,
  iconNode?: CustomShortcutIconNode,
  size = 20,
): SidebarIconType {
  if (iconType === 'png' && iconValue.trim()) {
    const src = toDisplayAssetUrl(iconValue.trim());
    return (
      <img src={src} alt="" width={size} height={size} className="object-contain rounded-sm" aria-hidden="true" />
    ) as ReactElement<SidebarIconProps>;
  }
  // IconPicker から保存された lucide iconNode があればプリセットキー衝突より優先する
  if (Array.isArray(iconNode) && iconNode.length > 0) {
    return renderLucideIconNode(iconNode, size);
  }
  const preset = PRESET_MAP.get(iconValue);
  if (preset) return preset;
  return getCustomShortcutPresetIcon('globe');
}

export function renderCustomShortcutIcon(
  iconType: CustomShortcutIconType,
  iconValue: string,
  iconNode?: CustomShortcutIconNode,
  size = 18,
): ReactElement {
  const resolved = resolveCustomShortcutIcon(iconType, iconValue, iconNode, size);
  if (isValidElement<SidebarIconProps>(resolved)) return resolved;
  const Icon = resolved as ComponentType<SidebarIconProps>;
  return <Icon size={size} aria-hidden={true} />;
}
