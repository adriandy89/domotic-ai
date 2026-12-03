import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Device } from '../../store/useDevicesStore';
import { getKeyReadings, getPrimaryToggle } from '../../lib/device-primary';
import { cn } from '../../lib/utils';
import { Switch } from '../ui/switch';
import { TONE_TEXT, formatReading } from './readings';

interface DeviceQuickValueProps {
  device: Device;
  data: Record<string, unknown>;
  onChange?: (property: string, value: unknown) => void;
  /** Show the on/off text next to the switch. */
  showState?: boolean;
  className?: string;
}

/**
 * One compact control or value for rows and tiles: the device's switch when
 * it has one, otherwise its headline reading, otherwise a dash.
 */
export function DeviceQuickValue({
  device,
  data,
  onChange,
  showState = false,
  className,
}: DeviceQuickValueProps) {
  const { t } = useTranslation();
  const toggle = useMemo(() => getPrimaryToggle(device, data), [device, data]);
  const reading = useMemo(() => {
    const [first] = getKeyReadings(device, data, 1);
    return first ? formatReading(t, first) : null;
  }, [device, data, t]);

  if (toggle) {
    return (
      <span className={cn('inline-flex items-center gap-2', className)}>
        {showState && (
          <span
            className={cn(
              'text-xs font-medium',
              toggle.isOn ? 'text-primary' : 'text-muted-foreground',
            )}
            aria-hidden="true"
          >
            {toggle.isOn === null
              ? t('devices.card.unknownState')
              : t(toggle.isOn ? 'devices.reading.on' : 'devices.reading.off')}
          </span>
        )}
        <Switch
          checked={toggle.isOn === true}
          disabled={!onChange}
          aria-label={device.name || device.unique_id}
          onCheckedChange={(on) =>
            onChange?.(toggle.property, on ? toggle.valueOn : toggle.valueOff)
          }
        />
      </span>
    );
  }

  if (reading) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums',
          TONE_TEXT[reading.tone],
          className,
        )}
        title={reading.name}
      >
        <reading.Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="sr-only">{reading.name}:</span>
        {reading.text}
      </span>
    );
  }

  return (
    <span className={cn('text-sm text-muted-foreground', className)}>—</span>
  );
}
