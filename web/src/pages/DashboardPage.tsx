import { useCallback, useMemo } from 'react';
import {
  Cpu,
  Home,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHomesStore } from '../store/useHomesStore';
import { useDevicesStore } from '../store/useDevicesStore';
import { useAuthStore } from '../store/useAuthStore';
import { formatNumber } from '../lib/format';
import { sendDeviceCommand } from '../lib/device-commands';
import { devicePermissions } from '../lib/device-permissions';
import {
  climateReadings,
  greetingPeriod,
  lowBatteryDevices,
  recentlyActiveCount,
  securityIssues,
  signalSummary,
} from '../lib/dashboard-summary';
import { cn } from '../lib/utils';
import ElectricityPricesCard from '../components/dashboard/ElectricityPricesCard';
import HomesWeatherCard from '../components/dashboard/HomesWeatherCard';
import { KpiTile } from '../components/dashboard/KpiTile';
import { FavoritesCard } from '../components/dashboard/FavoritesCard';
import { SecurityCard } from '../components/dashboard/SecurityCard';
import { ClimateCard } from '../components/dashboard/ClimateCard';
import { NetworkHealthCard } from '../components/dashboard/NetworkHealthCard';
import { useVisibleInterval } from '../hooks/useVisibleInterval';
import { useSseConnected } from '../hooks/useSseConnected';
import { useWeatherStore } from '../store/useWeatherStore';
import { usePricingStore } from '../store/usePricingStore';
import { PageHeader } from '../components/layout/PageHeader';
import { DashboardSkeleton } from '../components/ui/loading-skeletons';

/** "Live" while the SSE stream is open; updates on drop and reconnect. */
function LivePill() {
  const { t } = useTranslation();
  const live = useSseConnected();
  return (
    <div
      role="status"
      className={cn(
        'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium',
        live
          ? 'bg-success/10 text-success'
          : 'bg-destructive/10 text-destructive',
      )}
    >
      {live ? (
        <span className="relative flex h-2 w-2" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full rounded-full bg-success opacity-60 motion-safe:animate-ping" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
        </span>
      ) : (
        <Radio className="h-3 w-3" aria-hidden="true" />
      )}
      {live ? t('dashboard.live') : t('common.disconnected')}
    </div>
  );
}

export default function DashboardPage() {
  const { t } = useTranslation();
  const { homes, homeIds, isLoading: homesLoading } = useHomesStore();
  const { devices, devicesData } = useDevicesStore();
  const userName = useAuthStore((s) => s.user?.name);
  const { canControl } = devicePermissions(useAuthStore((s) => s.user?.role));

  // Data is already fetched on auth - no need to refetch on page navigation.
  // While the dashboard tab is visible, auto-refresh every 1 min (paused when
  // hidden, catches up on refocus). SSE keeps sensors live; this resyncs them
  // and revalidates the non-SSE cards (weather, prices), each respecting its
  // own TTL. No page reload.
  useVisibleInterval(60_000, () => {
    const homesList = homeIds.map((id) => homes[id]).filter(Boolean);
    useDevicesStore.getState().fetchDevicesData(true);
    useWeatherStore.getState().fetchWeather(homesList);
    usePricingStore.getState().refreshCurrentPrices(homesList);
  });

  const sendCommand = useCallback(
    (deviceId: string, command: Record<string, unknown>) => {
      void sendDeviceCommand(t, deviceId, command);
    },
    [t],
  );
  // A GUEST only views: no handler, so the controls render disabled.
  const handleCommand = canControl ? sendCommand : undefined;

  const deviceList = useMemo(() => Object.values(devices), [devices]);
  const issues = useMemo(
    () => securityIssues(deviceList, devicesData),
    [deviceList, devicesData],
  );
  const climate = useMemo(
    () => climateReadings(deviceList, devicesData, homes),
    [deviceList, devicesData, homes],
  );
  const signal = useMemo(
    () => signalSummary(deviceList, devicesData),
    [deviceList, devicesData],
  );
  const lowBattery = useMemo(
    () => lowBatteryDevices(deviceList, devicesData),
    [deviceList, devicesData],
  );

  const totalHomes = homeIds.length;
  const offlineHomes = homeIds
    .map((id) => homes[id])
    .filter((home) => home && !home.connected);
  const totalDevices = deviceList.length;
  const onlineDevices = deviceList.filter((d) => d.online !== false).length;
  const activeDevices = recentlyActiveCount(devicesData, Date.now());
  const temps = climate.map((r) => r.temperature);
  const avgTemp =
    temps.length > 0 ? temps.reduce((a, b) => a + b, 0) / temps.length : null;

  const period = greetingPeriod(new Date().getHours());
  const firstName = userName?.trim().split(/\s+/)[0];
  const greeting = firstName
    ? t(`dashboard.greeting.${period}`, { name: firstName })
    : t(`dashboard.greetingAnon.${period}`);
  const summary = [
    t('dashboard.summary.homes', { count: totalHomes }),
    t('dashboard.summary.devicesOnline', {
      online: onlineDevices,
      total: totalDevices,
    }),
    issues.length === 0
      ? t('dashboard.summary.secure')
      : t('dashboard.summary.alerts', { count: issues.length }),
  ].join(' · ');

  if (homesLoading && homeIds.length === 0) {
    return (
      <div className="space-y-6" aria-busy="true">
        <PageHeader title={greeting} description={t('dashboard.subtitle')} />
        <DashboardSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={greeting}
        description={summary}
        actions={<LivePill />}
      />

      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <KpiTile
          icon={Home}
          label={t('dashboard.kpi.homes')}
          value={`${totalHomes - offlineHomes.length}/${totalHomes}`}
          detail={
            offlineHomes.length === 0
              ? t('dashboard.kpi.allHomesOnline')
              : offlineHomes.length === 1
                ? t('dashboard.kpi.homeOffline', { name: offlineHomes[0].name })
                : t('dashboard.kpi.homesOffline', {
                    count: offlineHomes.length,
                  })
          }
          tone={offlineHomes.length === 0 ? 'success' : 'warning'}
          to="/homes"
        />
        <KpiTile
          icon={Cpu}
          label={t('dashboard.kpi.devices')}
          value={`${onlineDevices}/${totalDevices}`}
          detail={t('dashboard.kpi.activeRecently', { count: activeDevices })}
          tone={onlineDevices === totalDevices ? 'success' : 'warning'}
          to="/devices"
        />
        <KpiTile
          icon={issues.length === 0 ? ShieldCheck : ShieldAlert}
          label={t('dashboard.kpi.security')}
          value={
            issues.length === 0
              ? t('dashboard.kpi.secure')
              : t('dashboard.kpi.alerts', { count: issues.length })
          }
          detail={
            issues.length === 0
              ? t('dashboard.kpi.noAlerts')
              : issues
                  .slice(0, 2)
                  .map((i) => i.device.name)
                  .join(', ')
          }
          tone={
            issues.length === 0
              ? 'success'
              : issues.some((i) => i.kind !== 'open')
                ? 'destructive'
                : 'warning'
          }
        />
        <KpiTile
          icon={Thermometer}
          label={t('dashboard.kpi.temperature')}
          value={avgTemp === null ? '—' : `${formatNumber(avgTemp, 1)} °C`}
          detail={
            temps.length === 0
              ? t('dashboard.kpi.noTemperature')
              : t('dashboard.kpi.tempRange', {
                  min: formatNumber(Math.min(...temps), 1),
                  max: formatNumber(Math.max(...temps), 1),
                })
          }
          tone="info"
          to="/reports/climate"
        />
      </div>

      {/* Desktop: two independent columns, so a tall card never stretches
          its neighbour into an empty box. Mobile: one column in DOM order
          (favourites, security, climate, network), so reading and Tab order
          match what is shown. */}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <FavoritesCard onCommand={handleCommand} />
          <SecurityCard issues={issues} homes={homes} />
        </div>
        <div className="space-y-4">
          <ClimateCard readings={climate} homes={homes} />
          <NetworkHealthCard signal={signal} lowBattery={lowBattery} />
        </div>
      </div>

      {/* Weather and prices: each card hides itself when it has nothing to
          show, and auto-fit lays out only the visible ones. */}
      <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
        <HomesWeatherCard />
        <ElectricityPricesCard />
      </div>
    </div>
  );
}
