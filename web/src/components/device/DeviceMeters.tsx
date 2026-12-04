import { useTranslation } from 'react-i18next';
import type { SignalInfo } from '../../lib/device-capabilities';
import { LOW_BATTERY_PERCENT } from '../../lib/device-capabilities';
import { cn } from '../../lib/utils';
import { Tooltip } from '../ui/tooltip';

/** Four rising bars; filled up to the signal level. */
export function SignalBars({
  signal,
  detail,
  className,
}: {
  signal: SignalInfo;
  /** Extra text for the tooltip (e.g. the zigbee network role). */
  detail?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const label = [
    t('devices.card.signalDetail', {
      label: t(`devices.signalLevel.${signal.level}`),
      value: signal.value,
    }),
    detail,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Tooltip content={label}>
      <span
        role="img"
        aria-label={label}
        className={cn(
          'inline-flex h-3.5 items-end gap-[2px]',
          signal.color,
          className,
        )}
      >
        {[1, 2, 3, 4].map((bar) => (
          <span
            key={bar}
            className={cn(
              'w-[3px] rounded-[1px]',
              bar <= signal.bars ? 'bg-current' : 'bg-muted-foreground/25',
            )}
            style={{ height: `${bar * 25}%` }}
          />
        ))}
      </span>
    </Tooltip>
  );
}

function batteryTone(level: number): string {
  if (level <= 10) return 'text-destructive';
  if (level < LOW_BATTERY_PERCENT) return 'text-warning';
  return 'text-success';
}

/** A battery outline filled to its level, with the % next to it. */
export function BatteryMeter({
  level,
  showValue = true,
  className,
}: {
  level: number;
  showValue?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const clamped = Math.max(0, Math.min(100, level));
  const label = t('devices.card.batteryLevel', { value: Math.round(clamped) });
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex items-center gap-1 tabular-nums',
        batteryTone(clamped),
        className,
      )}
    >
      <span className="relative inline-flex h-2.5 w-5 items-center rounded-[3px] border border-current p-[1px] after:absolute after:-right-[3px] after:h-1 after:w-[2px] after:rounded-r-sm after:bg-current">
        <span
          className="h-full rounded-[1px] bg-current"
          style={{ width: `${clamped}%` }}
        />
      </span>
      {showValue && (
        <span className="text-xs font-medium" aria-hidden="true">
          {Math.round(clamped)}%
        </span>
      )}
    </span>
  );
}
