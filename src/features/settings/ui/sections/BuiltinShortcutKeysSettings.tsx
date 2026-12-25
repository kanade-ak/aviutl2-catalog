import { useCallback, useState } from 'react';
import { Keyboard, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import ShortcutKeyRecorder from '@/components/ShortcutKeyRecorder';
import { surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { SIDEBAR_SHORTCUT_ITEMS, resolveSidebarShortcutBinding } from '@/layouts/app-shell/sidebarConfig';
import { useCustomShortcuts } from '@/utils/customShortcuts';
import { useSidebarShortcutOverrides } from '@/utils/sidebarShortcutOverrides';
import {
  DISABLED_SHORTCUT_BINDING,
  formatShortcutKeyBinding,
  isSameShortcutKeyBinding,
  type ShortcutKeyBinding,
} from '@/utils/shortcutKeys';
import { toErrorMessage } from '../../model/helpers';

export default function BuiltinShortcutKeysSettings() {
  const { t } = useTranslation(['settings', 'nav', 'common']);
  const { loaded, overrides, setOverride, resetOverride } = useSidebarShortcutOverrides();
  const { shortcuts: customShortcuts } = useCustomShortcuts();
  const [error, setError] = useState('');

  const findConflictName = useCallback(
    (targetId: string, candidate: ShortcutKeyBinding): string | null => {
      if (!candidate.code) return null;
      for (const item of SIDEBAR_SHORTCUT_ITEMS) {
        if (item.id === targetId) continue;
        const resolved = resolveSidebarShortcutBinding(item.id, item.shortcut, overrides);
        if (isSameShortcutKeyBinding(resolved, candidate)) {
          return t(`nav:${item.labelKey}`);
        }
      }
      for (const shortcut of customShortcuts) {
        if (
          isSameShortcutKeyBinding(
            {
              code: shortcut.keyCode,
              ctrl: shortcut.keyCtrl,
              alt: shortcut.keyAlt,
              shift: shortcut.keyShift,
            },
            candidate,
          )
        ) {
          return shortcut.name;
        }
      }
      return null;
    },
    [customShortcuts, overrides, t],
  );

  const handleChange = useCallback(
    (id: string, binding: ShortcutKeyBinding) => {
      const conflictName = findConflictName(id, binding);
      if (conflictName) {
        setError(
          t('extension.customShortcuts.errors.duplicateKey', {
            key: formatShortcutKeyBinding(binding),
            name: conflictName,
          }),
        );
        return;
      }
      setError('');
      void setOverride(id, binding).catch((err: unknown) => {
        setError(toErrorMessage(err, t('common:errors.unknown')));
      });
    },
    [findConflictName, setOverride, t],
  );

  const handleReset = useCallback(
    (id: string) => {
      const target = SIDEBAR_SHORTCUT_ITEMS.find((item) => item.id === id);
      if (target) {
        const defaultBinding = resolveSidebarShortcutBinding(target.id, target.shortcut, {});
        const conflictName = findConflictName(id, defaultBinding);
        if (conflictName) {
          setError(
            t('extension.customShortcuts.errors.duplicateKey', {
              key: formatShortcutKeyBinding(defaultBinding),
              name: conflictName,
            }),
          );
          return;
        }
      }
      setError('');
      void resetOverride(id).catch((err: unknown) => {
        setError(toErrorMessage(err, t('common:errors.unknown')));
      });
    },
    [findConflictName, resetOverride, t],
  );

  const handleRemove = useCallback(
    (id: string) => {
      setError('');
      void setOverride(id, DISABLED_SHORTCUT_BINDING).catch((err: unknown) => {
        setError(toErrorMessage(err, t('common:errors.unknown')));
      });
    },
    [setOverride, t],
  );

  const handleRecorderError = useCallback(() => {
    setError(t('extension.customShortcuts.errors.modifierRequired'));
  }, [t]);

  return (
    <CollapsibleSection
      storageKey="extensions:section:builtin-shortcuts"
      icon={Keyboard}
      title={t('extension.builtinShortcuts.title')}
    >
      <div className="p-6 space-y-4">
        <p className={text.mutedXs}>{t('extension.builtinShortcuts.description')}</p>

        {!loaded ? (
          <div className={text.mutedXs}>{t('common:status.preparing')}</div>
        ) : (
          <ul className="space-y-2">
            {SIDEBAR_SHORTCUT_ITEMS.map((item) => {
              const binding = resolveSidebarShortcutBinding(item.id, item.shortcut, overrides);
              const hasOverride = Boolean(overrides[item.id]);
              const isDisabled = !binding.code;
              return (
                <li
                  key={item.id}
                  className={cn(
                    surface.panelLgSubtle,
                    'flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{t(`nav:${item.labelKey}`)}</span>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <ShortcutKeyRecorder
                      binding={binding}
                      onChange={(next) => handleChange(item.id, next)}
                      onError={handleRecorderError}
                      placeholder={
                        isDisabled
                          ? t('extension.builtinShortcuts.disabled')
                          : t('extension.customShortcuts.keyPlaceholder')
                      }
                      recordingText={t('extension.customShortcuts.keyRecording')}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      className="cursor-pointer"
                      disabled={isDisabled}
                      onClick={() => handleRemove(item.id)}
                      title={t('extension.builtinShortcuts.remove')}
                    >
                      <Trash2 size={14} /> {t('extension.builtinShortcuts.remove')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      className="cursor-pointer"
                      disabled={!hasOverride}
                      onClick={() => handleReset(item.id)}
                      title={t('extension.builtinShortcuts.reset')}
                    >
                      <RotateCcw size={14} /> {t('extension.builtinShortcuts.reset')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
            {error}
          </div>
        ) : null}
      </div>
    </CollapsibleSection>
  );
}
