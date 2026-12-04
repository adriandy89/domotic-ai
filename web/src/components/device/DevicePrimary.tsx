import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Device } from '../../store/useDevicesStore';
import { getKeyReadings, getPrimaryToggle } from '../../lib/device-primary';
import { HEADLINE_READINGS } from '../../lib/device-card-layout';
import { cn } from '../../lib/utils';
import { BinaryToggle } from './BinaryToggle';
import { TONE_PILL, TONE_TEXT, formatReading } from './readings';

interface DevicePrimaryProps {
  device: Device;
  data: Record<string, unknown>;
  /** Send `{ [property]: value }`; without it the switch is read-only. */
  onChange?: (property: string, value: unknown) => void;
  className?: string;
}

/**
 * The headline of a device: its on/off switch and/or its key readings (the
 * first one stands out — a number in large type, a state as a tinted pill —
 * the next ones as small chips). Renders nothing when the device has neither.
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
    () =>
      getKeyReadings(device, data, HEADLINE_READINGS).map((r) =>
        formatReading(t, r),
      ),
    [device, data, t],
  );
  if (!toggle && readings.length === 0) return null;

  const [first, ...rest] = readings;
  const name = device.name || device.unique_id;
  // A number reads best large; a state ("Open", "Dry") as a pill.
  const firstIsNumber = first?.kind === 'numeric';

  return (
    <div className={cn('space-y-2.5', className)}>
      {toggle && (
        <div
          className={cn(
            'flex items-center justify-between gap-3 rounded-lg px-3 py-2 transition-colors',
            toggle.isOn ? 'bg-primary/10' : 'bg-muted/40',
          )}
        >
          <span
            className={cn(
              'truncate text-sm font-semibold',
              toggle.isOn ? 'text-primary' : 'text-muted-foreground',
            )}
          >
            {toggle.isOn === null
              ? t('devices.card.unknownState')
              : t(toggle.isOn ? 'devices.reading.on' : 'devices.reading.off')}
          </span>
          <BinaryToggle
            size="lg"
            isOn={toggle.isOn}
            disabled={!onChange}
            // role=switch announces on/off itself; the name says what it powers.
            label={name}
            onSet={(on) =>
              onChange?.(toggle.property, on ? toggle.valueOn : toggle.valueOff)
            }
          />
        </div>
      )}

      {first && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {firstIsNumber ? (
            <div className="flex min-w-0 items-center gap-1.5" title={first.name}>
              <first.Icon
                className={cn('h-4 w-4 shrink-0', TONE_TEXT[first.tone])}
                aria-hidden="true"
              />
              <span className="sr-only">{first.name}:</span>
              <span
                className={cn(
                  'font-display text-xl font-semibold leading-none tabular-nums whitespace-nowrap',
                  TONE_TEXT[first.tone],
                )}
              >
                {first.text}
              </span>
            </div>
          ) : (
            <div
              className={cn(
                'inline-flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold',
                TONE_PILL[first.tone],
              )}
              title={first.name}
            >
              <first.Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="sr-only">{first.name}:</span>
              <span className="truncate">{first.text}</span>
            </div>
          )}
          {rest.length > 0 && (
            <ul className="flex flex-wrap items-center gap-1.5">
              {rest.map((r) => (
                <li
                  key={r.name}
                  title={r.name}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-muted/50 px-2 py-0.5 text-xs font-medium text-muted-foreground"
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
