import {
  Box,
  Home as HomeIcon,
  Map as MapIcon,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { Badge } from '../components/ui/badge';
import { Card, CardContent } from '../components/ui/card';
import { EmptyState } from '../components/ui/empty-state';
import { Skeleton } from '../components/ui/skeleton';
import { homeSummary } from '../lib/dashboard-summary';
import { formatNumber } from '../lib/format';
import { markerState } from '../lib/map-markers';
import { cn } from '../lib/utils';
import {
  useDevicesStore,
  type Device,
  type DeviceData,
} from '../store/useDevicesStore';
import type { Home } from '../store/useHomesStore';
import { useHomesStore } from '../store/useHomesStore';

const linkClass =
  'relative z-10 inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background/60 px-3 text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The plan thumbnail with a dot per placed device, coloured by state. */
function PlanThumbnail({
  home,
  devices,
  devicesData,
}: {
  home: Home;
  devices: Device[];
  devicesData: Record<string, DeviceData>;
}) {
  const { t } = useTranslation();
  return (
    <div className="relative aspect-[5/3] overflow-hidden bg-muted">
      {home.image ? (
        <img
          src={home.image}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-accent/20">
          <HomeIcon className="h-16 w-16 text-muted-foreground/30" />
        </div>
      )}
      {home.image &&
        devices
          .filter((d) => d.show_on_map)
          .map((device) => {
            const state = markerState(
              device,
              devicesData[device.id]?.data ?? {},
            );
            return (
              <span
                key={device.id}
                aria-hidden="true"
                className={cn(
                  'absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-background shadow',
                  state.alert === 'danger'
                    ? 'bg-destructive'
                    : state.alert === 'warning'
                      ? 'bg-warning'
                      : state.offline
                        ? 'bg-muted-foreground'
                        : 'bg-primary',
                )}
                style={{ left: `${device.x ?? 0}%`, top: `${device.y ?? 0}%` }}
              />
            );
          })}
      {/* Opaque backing: the tinted badge alone is unreadable on a photo. */}
      <div className="absolute right-2 top-2 rounded-full bg-background">
        <Badge
          variant={home.connected ? 'success' : 'destructive'}
          className="flex items-center gap-1 shadow-sm"
        >
          {home.connected ? (
            <Wifi className="h-3 w-3" aria-hidden="true" />
          ) : (
            <WifiOff className="h-3 w-3" aria-hidden="true" />
          )}
          <span className="text-xs">
            {home.connected ? t('common.online') : t('common.offline')}
          </span>
        </Badge>
      </div>
    </div>
  );
}

export default function HomesPage() {
  const { t } = useTranslation();
  const { homes, homeIds, isLoading } = useHomesStore();
  const devicesById = useDevicesStore((s) => s.devices);
  const devicesByHome = useDevicesStore((s) => s.devicesByHome);
  const devicesData = useDevicesStore((s) => s.devicesData);

  // Data is already fetched on auth - no need to refetch on page navigation

  const cards = useMemo(
    () =>
      homeIds
        .map((id) => homes[id])
        .filter((home): home is Home => Boolean(home))
        .map((home) => {
          const devices = (devicesByHome[home.id] ?? [])
            .map((id) => devicesById[id])
            .filter((d): d is Device => Boolean(d));
          return {
            home,
            devices,
            summary: homeSummary(devices, devicesData),
          };
        }),
    [homeIds, homes, devicesByHome, devicesById, devicesData],
  );

  if (isLoading && homeIds.length === 0) {
    return (
      <div className="space-y-6" aria-busy="true">
        <PageHeader title={t('homes.title')} />
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="aspect-[5/4] w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t('homes.title')} />

      {cards.length === 0 ? (
        <EmptyState icon={HomeIcon} title={t('homes.empty')} />
      ) : (
        <ul className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {cards.map(({ home, devices, summary }) => (
            <li key={home.id}>
              <Card className="group relative h-full overflow-hidden transition-colors hover:border-primary/50">
                <PlanThumbnail
                  home={home}
                  devices={devices}
                  devicesData={devicesData}
                />
                <CardContent className="space-y-3 p-4">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-semibold text-foreground">
                      {/* Stretched link: the whole card opens the plan. */}
                      <Link
                        to={`/homes/${home.id}?view=plan`}
                        className="rounded-sm after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {home.name}
                      </Link>
                    </h2>
                    <p className="truncate text-xs text-muted-foreground">
                      {home.description || t('common.noDescription')}
                    </p>
                  </div>

                  <dl className="grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-lg bg-muted/40 px-2 py-1.5">
                      <dt className="text-muted-foreground">
                        {t('homes.devices', { count: summary.total })}
                      </dt>
                      <dd className="font-semibold tabular-nums text-foreground">
                        {t('homes.online', {
                          online: summary.online,
                          total: summary.total,
                        })}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-muted/40 px-2 py-1.5">
                      <dt className="sr-only">{t('dashboard.kpi.security')}</dt>
                      <dd
                        className={cn(
                          'flex items-center gap-1 font-semibold',
                          summary.alerts > 0 ? 'text-warning' : 'text-success',
                        )}
                      >
                        {summary.alerts > 0 ? (
                          <ShieldAlert
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        ) : (
                          <ShieldCheck
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        )}
                        {summary.alerts > 0
                          ? t('homes.alerts', { count: summary.alerts })
                          : t('homes.noAlerts')}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-muted/40 px-2 py-1.5">
                      <dt className="sr-only">{t('homes.temperature')}</dt>
                      <dd className="flex items-center gap-1 font-semibold tabular-nums text-foreground">
                        <Thermometer
                          className="h-3.5 w-3.5 text-info"
                          aria-hidden="true"
                        />
                        {summary.temperature === null
                          ? '—'
                          : `${formatNumber(summary.temperature, 1)} °C`}
                      </dd>
                    </div>
                  </dl>

                  <nav
                    aria-label={t('homes.viewsOf', { name: home.name })}
                    className="flex gap-2"
                  >
                    <Link
                      to={`/homes/${home.id}?view=plan`}
                      className={linkClass}
                    >
                      <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('homes.openPlan')}
                    </Link>
                    <Link
                      to={`/homes/${home.id}?view=3d`}
                      className={linkClass}
                    >
                      <Box className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('homes.open3d')}
                    </Link>
                  </nav>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
