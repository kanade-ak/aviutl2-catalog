export interface ShortcutKeyBinding {
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

// code が空のバインディングはショートカットキー削除 (未設定) を表す
export const DISABLED_SHORTCUT_BINDING: ShortcutKeyBinding = { code: '', ctrl: false, alt: false, shift: false };

export function isShortcutKeyBindingDisabled(
  binding: { code?: string } | null | undefined,
): binding is { code: '' } | null | undefined {
  return !binding || !String(binding.code ?? '').trim();
}

export function defaultAltShortcutBinding(code: string): ShortcutKeyBinding {
  return { code: String(code || ''), ctrl: false, alt: true, shift: false };
}

export function normalizeShortcutKeyBinding(raw: unknown): ShortcutKeyBinding | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.code !== 'string') return null;
  const code = value.code.trim();
  if (!code) {
    return DISABLED_SHORTCUT_BINDING;
  }
  return {
    code,
    ctrl: value.ctrl === true,
    alt: value.alt === true,
    shift: value.shift === true,
  };
}

export function formatShortcutKeyBinding(binding: {
  code: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}): string {
  if (!binding.code) return '';
  const parts: string[] = [];
  if (binding.ctrl) parts.push('Ctrl');
  if (binding.alt) parts.push('Alt');
  if (binding.shift) parts.push('Shift');
  let keyLabel = binding.code;
  if (keyLabel.startsWith('Key')) keyLabel = keyLabel.slice(3);
  else if (keyLabel.startsWith('Digit')) keyLabel = keyLabel.slice(5);
  parts.push(keyLabel);
  return parts.join('+');
}

export function matchesShortcutKeyBinding(
  event: KeyboardEvent,
  binding: { code: string; ctrl?: boolean; alt?: boolean; shift?: boolean } | null | undefined,
): boolean {
  if (!binding || !binding.code || binding.code !== event.code) return false;
  return (
    Boolean(binding.ctrl) === event.ctrlKey &&
    Boolean(binding.alt) === event.altKey &&
    Boolean(binding.shift) === event.shiftKey
  );
}

export function isSameShortcutKeyBinding(
  a: { code: string; ctrl?: boolean; alt?: boolean; shift?: boolean } | null | undefined,
  b: { code: string; ctrl?: boolean; alt?: boolean; shift?: boolean } | null | undefined,
): boolean {
  if (!a?.code || !b?.code) return false;
  return (
    a.code === b.code &&
    Boolean(a.ctrl) === Boolean(b.ctrl) &&
    Boolean(a.alt) === Boolean(b.alt) &&
    Boolean(a.shift) === Boolean(b.shift)
  );
}
