import { useEffect, useState } from 'react';
import Button from '@/components/ui/Button';
import { formatShortcutKeyBinding, type ShortcutKeyBinding } from '@/utils/shortcutKeys';

interface ShortcutKeyRecorderProps {
  binding: ShortcutKeyBinding | null;
  onChange: (binding: ShortcutKeyBinding) => void;
  onError?: () => void;
  placeholder: string;
  recordingText: string;
}

const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
]);

export default function ShortcutKeyRecorder({
  binding,
  onChange,
  onError,
  placeholder,
  recordingText,
}: ShortcutKeyRecorderProps) {
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    if (!recording) return;
    const handler = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.code === 'Escape') {
        setRecording(false);
        return;
      }
      if (MODIFIER_CODES.has(event.code)) return;
      if (!event.ctrlKey && !event.altKey && !event.shiftKey) {
        onError?.();
        setRecording(false);
        return;
      }
      onChange({
        code: event.code,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
      });
      setRecording(false);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [onChange, onError, recording]);

  const label = binding ? formatShortcutKeyBinding(binding) : '';

  return (
    <Button
      variant={recording ? 'primary' : 'secondary'}
      size="default"
      type="button"
      className="cursor-pointer"
      onClick={() => setRecording((prev) => !prev)}
      onBlur={() => setRecording(false)}
    >
      {recording ? recordingText : label || placeholder}
    </Button>
  );
}
