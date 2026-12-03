import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '../components/ui/card';
import {
  Home,
  Wifi,
  WifiOff,
  Cpu,
  Radio,
  Battery,
  Thermometer,
  ShieldCheck,
  ShieldAlert,
  Droplets,
  Wind,
  SignalLow,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHomesStore } from '../store/useHomesStore';
import { useDevicesStore } from '../store/useDevicesStore';
import { hasExpose } from '../lib/device-capabilities';
import { sseService } from '../lib/sse';
import { formatNumber } from '../lib/format';
import ElectricityPricesCard from '../components/dashboard/ElectricityPricesCard';
import HomesWeatherCard from '../components/dashboard/HomesWeatherCard';
import { useVisibleInterval } from '../hooks/useVisibleInterval';
import { useWeatherStore } from '../store/useWeatherStore';
import { usePricingStore } from '../store/usePricingStore';
import { PageHeader } from '../components/layout/PageHeader';
import { DashboardSkeleton } from '../components/ui/loading-skeletons';

export default function DashboardPage() {
  const { t } = useTranslation();
  const { homes, homeIds, isLoading: homesLoading } = useHomesStore();
  const { devices, devicesData } = useDevicesStore();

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

  // Calculate summaries from real data
  const totalHomes = homeIds.length;
  const connectedHomes = homeIds.filter((id) => homes[id]?.connected).length;
  const disconnectedHomes = totalHomes - connectedHomes;
  const totalDevices = Object.keys(devices).length;

  const activeDevices = Object.values(devicesData).filter((d) => {
    if (!d.timestamp) return false;
    const lastUpdate = new Date(d.timestamp).getTime();
    return Date.now() - lastUpdate < 5 * 60 * 1000;
  }).length;

  // --- SECURITY ANALYTICS ---
  const securityIssues = Object.values(devices)
    .map((device) => {
      const data = devicesData[device.id]?.data || {};
      const hasContact = hasExpose(device, ['contact']);
      const hasSmoke = hasExpose(device, ['smoke']);
      const hasWater = hasExpose(device, ['water_leak']);

      if (hasContact && data.contact === false)
        return {
          device,
          type: t('dashboard.security.open'),
          icon: ShieldAlert,
          color: 'text-destructive',
        };
      if (hasSmoke && data.smoke === true)
        return {
          device,
          type: t('dashboard.security.smoke'),
          icon: ShieldAlert,
          color: 'text-destructive animate-pulse',
        };
      if (hasWater && data.water_leak === true)
        return {
          device,
          type: t('dashboard.security.waterLeak'),
          icon: Droplets,
          color: 'text-info animate-pulse',
        };
      return null;
    })
    .filter((i): i is NonNullable<typeof i> => i !== null);

  const isSecure = securityIssues.length === 0;

  // --- CLIMATE ANALYTICS ---
  const climateSensors = Object.values(devices)
    .map((device) => {
      const data = devicesData[device.id]?.data;
      if (!data || data.temperature === undefined) return null;
      return {
        id: device.id,
        name: device.name,
        temp: data.temperature as number,
        humidity: data.humidity as number | undefined,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .sort((a, b) => b.temp - a.temp);

  const avgTemp =
    climateSensors.length > 0
      ? climateSensors.reduce((sum, s) => sum + s.temp, 0) /
        climateSensors.length
      : null;

  // --- MAINTENANCE ANALYTICS ---
  const lowBatteryDevices = Object.values(devices)
    .map((device) => {
      const data = devicesData[device.id]?.data;
      const battery = data?.battery as number | undefined;
      if (battery !== undefined && battery < 20) return { device, battery };
      return null;
    })
    .filter((d): d is NonNullable<typeof d> => d !== null);

  const poorSignalDevices = Object.values(devices)
    .map((device) => {
      const data = devicesData[device.id]?.data;
      const lqi = data?.linkquality as number | undefined;
      // LQI < 40 usually indicates weak signal
      if (lqi !== undefined && lqi < 40) return { device, lqi };
      return null;
    })
    .filter((d): d is NonNullable<typeof d> => d !== null);

  const summaryCards = [
    {
      title: t('dashboard.cards.totalHomes'),
      icon: Home,
      value: totalHomes.toString(),
      subtitle: t('dashboard.cards.totalHomesSub', {
        online: connectedHomes,
        offline: disconnectedHomes,
      }),
      color: 'text-primary',
    },
    {
      title: t('dashboard.cards.totalDevices'),
      icon: Cpu,
      value: totalDevices.toString(),
      subtitle: t('dashboard.cards.totalDevicesSub', { count: activeDevices }),
      color: 'text-success',
    },
    {
      title: t('dashboard.cards.connectionStatus'),
      icon: connectedHomes === totalHomes ? Wifi : WifiOff,
      value:
        connectedHomes === totalHomes
          ? t('dashboard.cards.allOnline')
          : t('dashboard.cards.offlineCount', { count: disconnectedHomes }),
      subtitle: sseService.isConnected()
        ? t('dashboard.cards.sseConnected')
        : t('dashboard.cards.sseDisconnected'),
      color: connectedHomes === totalHomes ? 'text-success' : 'text-warning',
    },
  ];

  if (homesLoading && homeIds.length === 0) {
    return (
      <div className="space-y-6" aria-busy="true">
        <PageHeader
          title={t('dashboard.title')}
          description={t('dashboard.subtitle')}
        />
        <DashboardSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('dashboard.title')}
        description={t('dashboard.subtitle')}
        actions={
          <div
            className={`flex items-center gap-1 px-3 py-1.5 rounded-full ${sseService.isConnected() ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive'}`}
          >
            <Radio className="h-3 w-3" />
            <span className="text-xs font-medium">
              {sseService.isConnected()
                ? t('dashboard.live')
                : t('common.disconnected')}
            </span>
          </div>
        }
      />

      {/* Summary Cards Row */}
      <div className="grid gap-4 md:grid-cols-3">
        {summaryCards.map((item, i) => (
          <Card key={i} className="bg-card/40 border-border">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {item.title}
              </CardTitle>
              <item.icon className={`h-4 w-4 ${item.color}`} />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-card-foreground">
                {item.value}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {item.subtitle}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Detailed Insights Grid */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {/* NETWORK HEALTH */}
        <Card className="bg-card/40 border-border col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Wifi className="h-5 w-5 text-primary" />
              {t('dashboard.network.title')}
            </CardTitle>
            <CardDescription>{t('dashboard.network.subtitle')}</CardDescription>
          </CardHeader>
          <CardContent>
            {poorSignalDevices.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-6 text-success gap-2">
                <Wifi className="h-10 w-10 opacity-50" />
                <span className="font-medium">
                  {t('dashboard.network.strong')}
                </span>
                <p className="text-xs text-muted-foreground">
                  {t('dashboard.network.allGoodLqi')}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm font-medium text-warning">
                  {t('dashboard.network.weakSignal', {
                    count: poorSignalDevices.length,
                  })}
                </p>
                <div className="space-y-2 max-h-[200px] overflow-y-auto pr-1 custom-scrollbar">
                  {poorSignalDevices.map((item) => (
                    <div
                      key={item.device.id}
                      className="flex justify-between items-center bg-background/30 p-2 rounded"
                    >
                      <span
                        className="text-sm truncate max-w-[150px]"
                        title={item.device.name}
                      >
                        {item.device.name}
                      </span>
                      <div className="flex items-center gap-1 text-xs text-muted-foreground">
                        <SignalLow className="h-3 w-3" />
                        {item.lqi} LQI
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* SECURITY STATUS */}
        <Card className="bg-card/40 border-border col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              {isSecure ? (
                <ShieldCheck className="h-5 w-5 text-success" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-destructive animate-pulse" />
              )}
              {t('dashboard.security.title')}
            </CardTitle>
            <CardDescription>
              {isSecure
                ? t('dashboard.security.allSecure')
                : t('dashboard.security.attention')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isSecure ? (
              <div className="flex flex-col items-center justify-center py-6 text-success gap-2">
                <ShieldCheck className="h-12 w-12 opacity-50" />
                <span className="font-medium">
                  {t('dashboard.security.systemSecure')}
                </span>
              </div>
            ) : (
              <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1 custom-scrollbar">
                {securityIssues.map((issue, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-3 rounded bg-destructive/10 border border-destructive/20"
                  >
                    <div className="flex items-center gap-2">
                      <issue.icon className={`h-4 w-4 ${issue.color}`} />
                      <span className="text-sm font-medium">
                        {issue.device.name}
                      </span>
                    </div>
                    <span className="text-xs font-bold text-destructive uppercase">
                      {issue.type}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* CLIMATE OVERVIEW */}
        <Card className="bg-card/40 border-border col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Thermometer className="h-5 w-5 text-destructive" />
              {t('dashboard.climate.title')}
            </CardTitle>
            <CardDescription>
              {avgTemp !== null
                ? t('dashboard.climate.avgTemp', {
                    temp: formatNumber(avgTemp, 1),
                  })
                : t('dashboard.climate.noData')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {climateSensors.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-6 text-muted-foreground gap-2">
                <Wind className="h-10 w-10 opacity-20" />
                <span className="text-sm">
                  {t('dashboard.climate.noSensors')}
                </span>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-muted-foreground pb-1 border-b border-border/50">
                  <span>{t('dashboard.climate.room')}</span>
                  <span>{t('dashboard.climate.tempHumidity')}</span>
                </div>
                <div className="space-y-2 max-h-[200px] overflow-y-auto pr-1 custom-scrollbar">
                  {climateSensors.map((sensor) => (
                    <div
                      key={sensor.id}
                      className="flex items-center justify-between py-1"
                    >
                      <span
                        className="text-sm truncate max-w-[140px]"
                        title={sensor.name}
                      >
                        {sensor.name}
                      </span>
                      <div className="flex items-center gap-3">
                        <span
                          className={`text-sm font-medium ${sensor.temp > 25 ? 'text-warning' : 'text-success'}`}
                        >
                          {`${formatNumber(sensor.temp, 1)}°C`}
                        </span>
                        {sensor.humidity && (
                          <span className="text-xs text-info flex items-center gap-0.5">
                            <Droplets className="h-3 w-3" />
                            {formatNumber(sensor.humidity)}%
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Bottom section: adaptive grid that collapses around hidden cards.
          Each card self-hides (battery conditional, weather/electricity return
          null), so auto-fit lays out only the visible ones with no empty gaps. */}
      <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
        {/* BATTERY HEALTH (Only if issues exist) */}
        {lowBatteryDevices.length > 0 && (
          <Card className="bg-card/40 border-warning/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg text-warning">
                <Battery className="h-5 w-5" />
                {t('dashboard.battery.title')}
              </CardTitle>
              <CardDescription>
                {t('dashboard.battery.subtitle', {
                  count: lowBatteryDevices.length,
                })}
              </CardDescription>
            </CardHeader>
            <CardContent className="@container">
              <div className="grid grid-cols-1 @sm:grid-cols-2 gap-3">
                {[...lowBatteryDevices]
                  .sort((a, b) => a.battery - b.battery)
                  .map((item) => (
                    <div
                      key={item.device.id}
                      className="flex items-center justify-between p-2 rounded bg-warning/10 border border-warning/20"
                    >
                      <span
                        className="text-sm font-medium truncate"
                        title={item.device.name}
                      >
                        {item.device.name}
                      </span>
                      <span
                        className={`text-xs font-bold ${item.battery < 10 ? 'text-destructive' : 'text-warning'}`}
                      >
                        {item.battery}%
                      </span>
                    </div>
                  ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* HOMES WEATHER CARD (self-hides when no home has coordinates) */}
        <HomesWeatherCard />

        {/* ELECTRICITY PRICES (self-hides when no home has a tariff) */}
        <ElectricityPricesCard />
      </div>
    </div>
  );
}
