import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';

interface BinaryToggleProps {
  /** null while the state is unknown. */
  isOn: boolean | null;
  /** What it powers: the accessible name. */
  label: string;
  disabled?: boolean;
  size?: 'md' | 'lg';
  onSet: (on: boolean) => void;
  className?: string;
}

/**
 * A device's on/off control. While its state is unknown a switch would read
 * "off" and its first tap could only send "on", so two explicit buttons
 * stand in for it until the device reports.
 */
export function BinaryToggle({
  isOn,
  label,
  disabled,
  size = 'md',
  onSet,
  className,
}: BinaryToggleProps) {
  const { t } = useTranslation();
  if (isOn === null) {
    return (
      <span
        role="group"
        aria-label={label}
        className={cn('inline-flex shrink-0 gap-1', className)}
      >
        {([true, false] as const).map((on) => (
          <Button
            key={String(on)}
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={disabled}
            onClick={() => onSet(on)}
          >
            {t(on ? 'devices.card.turnOn' : 'devices.card.turnOff')}
          </Button>
        ))}
      </span>
    );
  }
  return (
    <Switch
      size={size}
      checked={isOn}
      disabled={disabled}
      aria-label={label}
      onCheckedChange={onSet}
      className={className}
    />
  );
}
