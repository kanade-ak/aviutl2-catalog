import { AlertTriangle } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import Button from '@/components/ui/Button';

interface PortableMismatchAlertProps {
  message: string;
  actionLabel: string;
  onSwitch: () => void;
  disabled?: boolean;
}

export default function PortableMismatchAlert({
  message,
  actionLabel,
  onSwitch,
  disabled = false,
}: PortableMismatchAlertProps) {
  return (
    <Alert variant="warning" className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2 text-xs leading-relaxed">
        <AlertTriangle size={15} className="mt-0.5 shrink-0" />
        <span>{message}</span>
      </div>
      <Button
        variant="secondary"
        size="sm"
        type="button"
        className="shrink-0 cursor-pointer"
        disabled={disabled}
        onClick={onSwitch}
      >
        {actionLabel}
      </Button>
    </Alert>
  );
}
