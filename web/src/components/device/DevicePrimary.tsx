import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Device } from '../../store/useDevicesStore';
import { getKeyReadings, getPrimaryToggle } from '../../lib/device-primary';
import { cn } from '../../lib/utils';
import { Switch } from '../ui/switch';
import { TONE_TEXT, formatReading } from './readings';

interface DevicePrimaryProps {
  device: Device;
  data: Record<string, unknown>;
  /** Send `{ [property]: value }`; without it the switch is read-only. */
  onChange?: (property: string, value: unknown) => void;
  className?: string;
}

/**
 * The headline of a device: its on/off switch and/or its key readings (the
 * first one large, the next ones as small chips). Renders nothing when the
 * device has neither.
 */
export function DevicePrimary({
  device,
  data,
  onChange,
  className,
}: DevicePrimaryProps) {
  const { t } = useTranslation();
  const toggle = useMemo(() => getPrimaryToggle(device, data), [device, data]);
  const readings = useMemo(
    () => getKeyReadings(device, data, 3).map((r) => formatReading(t, r)),
    [device, data, t],
  );
  if (!toggle && readings.length === 0) return null;

  const [first, ...rest] = readings;
  const name = device.name || device.unique_id;

  return (
    <div className={cn('space-y-3', className)}>
      {toggle && (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2">
          <span
            className={cn(
              'text-sm font-semibold',
              toggle.isOn ? 'text-primary' : 'text-muted-foreground',
            )}
          >
            {toggle.isOn === null
              ? t('devices.card.unknownState')
              : t(toggle.isOn ? 'devices.reading.on' : 'devices.reading.off')}
          </span>
          <Switch
            size="lg"
            checked={toggle.isOn === true}
            disabled={!onChange}
            // role=switch announces on/off itself; the name says what it powers.
            aria-label={name}
            onCheckedChange={(on) =>
              onChange?.(toggle.property, on ? toggle.valueOn : toggle.valueOff)
            }
          />
        </div>
      )}

      {first && (
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-2" title={first.name}>
            <first.Icon
              className={cn('h-5 w-5 shrink-0', TONE_TEXT[first.tone])}
              aria-hidden="true"
            />
            <span className="sr-only">{first.name}:</span>
            <span
              className={cn(
                'font-display text-2xl font-semibold leading-none tabular-nums',
                TONE_TEXT[first.tone],
              )}
            >
              {first.text}
            </span>
          </div>
          {rest.length > 0 && (
            <ul className="flex flex-wrap items-center gap-1.5">
              {rest.map((r) => (
                <li
                  key={r.name}
                  title={r.name}
                  className="inline-flex items-center gap-1 rounded-full bg-muted/50 px-2 py-0.5 text-xs font-medium text-muted-foreground"
                >
                  <r.Icon
                    className={cn(
                      'h-3 w-3',
                      r.tone !== 'default' && TONE_TEXT[r.tone],
                    )}
                    aria-hidden="true"
                  />
                  <span className="sr-only">{r.name}:</span>
                  <span className="tabular-nums text-foreground">{r.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
