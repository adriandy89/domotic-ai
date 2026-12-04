import { BatteryWarning, ChevronRight, Wifi } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { SignalLevel } from '../../lib/device-capabilities';
import type { SignalSummary } from '../../lib/dashboard-summary';
import { cn } from '../../lib/utils';
import type { Device } from '../../store/useDevicesStore';
import { BatteryMeter, SignalBars } from '../device/DeviceMeters';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ui/card';

const LEVELS: { level: SignalLevel; bar: string; dot: string }[] = [
  { level: 'excellent', bar: 'bg-success', dot: 'bg-success' },
  { level: 'good', bar: 'bg-primary', dot: 'bg-primary' },
  { level: 'fair', bar: 'bg-warning', dot: 'bg-warning' },
  { level: 'poor', bar: 'bg-destructive', dot: 'bg-destructive' },
  {
    level: 'unknown',
    bar: 'bg-muted-foreground/30',
    dot: 'bg-muted-foreground/40',
  },
];

/** Lists are capped; the devices-health report has everything. */
const MAX_ROWS = 5;

interface NetworkHealthCardProps {
  signal: SignalSummary;
  lowBattery: { device: Device; battery: number }[];
  className?: string;
}

/** Signal distribution bar, weakest links, and batteries running low. */
export function NetworkHealthCard({
  signal,
  lowBattery,
  className,
}: NetworkHealthCardProps) {
  const { t } = useTranslation();
  const total = Object.values(signal.counts).reduce((a, b) => a + b, 0);

  return (
    <Card className={cn('bg-card/40', className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 pb-3">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Wifi className="h-5 w-5 text-primary" aria-hidden="true" />
            {t('dashboard.network.title')}
          </CardTitle>
          <CardDescription>{t('dashboard.network.subtitle')}</CardDescription>
        </div>
        <Link
          to="/reports/devices-health"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('dashboard.network.viewReport')}
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Signal distribution */}
        <section aria-labelledby="network-signal-title" className="space-y-2">
          <h3
            id="network-signal-title"
            className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
          >
            {t('dashboard.network.signal')}
          </h3>
          {total > 0 && (
            <div
              className="flex h-2.5 overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={`${t('dashboard.network.distribution')}: ${LEVELS.filter(
                (l) => signal.counts[l.level] > 0,
              )
                .map(
                  (l) =>
                    `${t(`devices.signalLevel.${l.level}`)} ${signal.counts[l.level]}`,
                )
                .join(', ')}`}
            >
              {LEVELS.map(({ level, bar }) =>
                signal.counts[level] > 0 ? (
                  <span
                    key={level}
                    className={cn('h-full', bar)}
                    style={{
                      width: `${(signal.counts[level] / total) * 100}%`,
                    }}
                  />
                ) : null,
              )}
            </div>
          )}
          <ul
            className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground"
            aria-hidden="true"
          >
            {LEVELS.filter((l) => signal.counts[l.level] > 0).map(
              ({ level, dot }) => (
                <li key={level} className="inline-flex items-center gap-1">
                  <span className={cn('h-2 w-2 rounded-full', dot)} />
                  {t(`devices.signalLevel.${level}`)}
                  <span className="font-medium tabular-nums text-foreground">
                    {signal.counts[level]}
                  </span>
                </li>
              ),
            )}
          </ul>
          {signal.weak.length === 0 ? (
            <p className="text-sm text-success">
              {t('dashboard.network.allGood')}
            </p>
          ) : (
            <>
              <p className="text-sm font-medium text-warning">
                {t('dashboard.network.weakSignal', {
                  count: signal.weak.length,
                })}
              </p>
              <ul className="space-y-1">
                {signal.weak.slice(0, MAX_ROWS).map(({ device, signal: s }) => (
                  <li
                    key={device.id}
                    className="flex items-center justify-between gap-3 rounded-md bg-background/40 px-2.5 py-1.5"
                  >
                    <span className="truncate text-sm" title={device.name}>
                      {device.name}
                    </span>
                    <SignalBars signal={s} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        {/* Batteries */}
        <section aria-labelledby="network-battery-title" className="space-y-2">
          <h3
            id="network-battery-title"
            className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
          >
            {t('dashboard.network.batteries')}
          </h3>
          {lowBattery.length === 0 ? (
            <p className="text-sm text-success">
              {t('dashboard.network.batteriesOk')}
            </p>
          ) : (
            <ul className="space-y-1">
              {lowBattery.slice(0, MAX_ROWS).map(({ device, battery }) => (
                <li
                  key={device.id}
                  className="flex items-center justify-between gap-3 rounded-md bg-background/40 px-2.5 py-1.5"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <BatteryWarning
                      className="h-4 w-4 shrink-0 text-warning"
                      aria-hidden="true"
                    />
                    <span className="truncate text-sm" title={device.name}>
                      {device.name}
                    </span>
                  </span>
                  <BatteryMeter level={battery} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
