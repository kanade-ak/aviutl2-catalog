import { useCallback } from 'react';
import {
  addCustomShortcut,
  removeCustomShortcut,
  updateCustomShortcut,
  useCustomShortcuts,
  type CustomShortcutInput,
} from '@/utils/customShortcuts';
import { ipc } from '@/utils/invokeIpc';

export default function useCustomShortcutsSettings() {
  const { loaded, shortcuts } = useCustomShortcuts();

  const onAdd = useCallback((input: CustomShortcutInput) => addCustomShortcut(input), []);
  const onUpdate = useCallback((id: string, input: CustomShortcutInput) => updateCustomShortcut(id, input), []);
  const onRemove = useCallback((id: string) => removeCustomShortcut(id), []);
  const onImportPng = useCallback((sourcePath: string) => ipc.importCustomShortcutIcon({ sourcePath }), []);

  return {
    loaded,
    shortcuts,
    onAdd,
    onUpdate,
    onRemove,
    onImportPng,
  };
}
