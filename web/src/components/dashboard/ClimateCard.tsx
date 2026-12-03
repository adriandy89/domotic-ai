import { ChevronRight, Droplets, Thermometer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { ClimateReading, ComfortLevel } from '../../lib/dashboard-summary';
import { formatNumber } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { Home } from '../../store/useHomesStore';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ui/card';

const COMFORT_TONE: Record<
  ComfortLevel,
  { text: string; chip: string; bar: string }
> = {
  cold: { text: 'text-info', chip: 'bg-info/10 text-info', bar: 'bg-info' },
  comfortable: {
    text: 'text-success',
    chip: 'bg-success/10 text-success',
    bar: 'bg-success',
  },
  warm: {
    text: 'text-warning',
    chip: 'bg-warning/10 text-warning',
    bar: 'bg-warning',
  },
};

/** Show at most this many rooms; the report has the rest. */
const MAX_TILES = 9;

interface ClimateCardProps {
  readings: ClimateReading[];
  homes: Record<string, Home>;
  className?: string;
}

/** One tile per temperature sensor, coloured by the home's comfort band. */
export function ClimateCard({ readings, homes, className }: ClimateCardProps) {
  const { t } = useTranslation();
  const avg =
    readings.length > 0
      ? readings.reduce((sum, r) => sum + r.temperature, 0) / readings.length
      : null;
  const multiHome = new Set(readings.map((r) => r.device.home_id)).size > 1;

  return (
    <Card className={cn('bg-card/40', className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 pb-3">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Thermometer className="h-5 w-5 text-primary" aria-hidden="true" />
            {t('dashboard.climate.title')}
          </CardTitle>
          <CardDescription>
            {avg !== null
              ? t('dashboard.climate.avgTemp', { temp: formatNumber(avg, 1) })
              : t('dashboard.climate.noData')}
          </CardDescription>
        </div>
        <Link
          to="/reports/climate"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('dashboard.network.viewReport')}
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </CardHeader>
      <CardContent>
        {readings.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {t('dashboard.climate.noSensors')}
          </p>
        ) : (
          <ul className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]">
            {readings.slice(0, MAX_TILES).map((r) => {
              const tone = COMFORT_TONE[r.comfort];
              // Position of the reading on a band 5 °C either side of comfort.
              const lo = r.range.min - 5;
              const hi = r.range.max + 5;
              const pct = (v: number) =>
                Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
              return (
                <li
                  key={r.device.id}
                  className="rounded-lg border border-border bg-background/40 p-3"
                >
                  <p
                    className="truncate text-sm font-medium"
                    title={r.device.name}
                  >
                    {r.device.name}
                  </p>
                  {multiHome && (
                    <p className="truncate text-xs text-muted-foreground">
                      {homes[r.device.home_id]?.name}
                    </p>
                  )}
                  <div className="mt-2 flex items-end justify-between gap-2">
                    <span
                      className={cn(
                        'font-display text-2xl font-semibold leading-none tabular-nums',
                        tone.text,
                      )}
                    >
                      {formatNumber(r.temperature, 1)}°
                    </span>
                    {r.humidity !== null && (
                      <span
                        className="inline-flex items-center gap-0.5 text-xs text-muted-foreground tabular-nums"
                        title={t('dashboard.climate.humidity', {
                          value: formatNumber(r.humidity, 0),
                        })}
                      >
                        <Droplets
                          className="h-3 w-3 text-info"
                          aria-hidden="true"
                        />
                        <span className="sr-only">
                          {t('dashboard.climate.humidity', {
                            value: formatNumber(r.humidity, 0),
                          })}
                        </span>
                        <span aria-hidden="true">
                          {formatNumber(r.humidity, 0)}%
                        </span>
                      </span>
                    )}
                  </div>
                  <div
                    className="relative mt-3 h-1.5 rounded-full bg-muted"
                    title={t('dashboard.climate.comfortRange', {
                      min: formatNumber(r.range.min, 1),
                      max: formatNumber(r.range.max, 1),
                    })}
                    aria-hidden="true"
                  >
                    {/* The comfort band, then the reading's marker. */}
                    <span
                      className="absolute inset-y-0 rounded-full bg-success/30"
                      style={{
                        left: `${pct(r.range.min)}%`,
                        right: `${100 - pct(r.range.max)}%`,
                      }}
                    />
                    <span
                      className={cn(
                        'absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background',
                        tone.bar,
                      )}
                      style={{ left: `${pct(r.temperature)}%` }}
                    />
                  </div>
                  <span
                    className={cn(
                      'mt-2 inline-block rounded-full px-2 py-0.5 text-xs font-medium',
                      tone.chip,
                    )}
                  >
                    {t(`dashboard.climate.comfort.${r.comfort}`)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
