import { ChevronRight, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  getDeviceFooterMeta,
  getDeviceIcon,
} from '../../lib/device-capabilities';
import { deviceCategory } from '../../lib/device-filter';
import { formatDate, formatRelativeTimeShort } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { Device, DeviceData } from '../../store/useDevicesStore';
import type { Home } from '../../store/useHomesStore';
import DeviceImage from './DeviceImage';
import { BatteryMeter, SignalBars } from './DeviceMeters';
import { DeviceQuickValue } from './DeviceQuickValue';

interface DeviceListProps {
  devices: Device[];
  devicesData: Record<string, DeviceData>;
  homes: Record<string, Home>;
  showHome: boolean;
  onCommand?: (deviceId: string, command: Record<string, unknown>) => void;
}

/** Compact table: one row per device, its quick value, signal and battery. */
export function DeviceList({
  devices,
  devicesData,
  homes,
  showHome,
  onCommand,
}: DeviceListProps) {
  const { t } = useTranslation();

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card/40">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th
              scope="col"
              className="w-[45%] px-3 py-2 font-medium md:w-[32%]"
            >
              {t('devices.list.name')}
            </th>
            {showHome && (
              <th
                scope="col"
                className="hidden w-[14%] px-3 py-2 font-medium md:table-cell"
              >
                {t('devices.list.home')}
              </th>
            )}
            <th scope="col" className="px-3 py-2 font-medium">
              {t('devices.list.value')}
            </th>
            <th
              scope="col"
              className="hidden w-20 px-3 py-2 font-medium sm:table-cell"
            >
              {t('devices.list.signal')}
            </th>
            <th
              scope="col"
              className="hidden w-24 px-3 py-2 font-medium sm:table-cell"
            >
              {t('devices.list.battery')}
            </th>
            <th
              scope="col"
              className="hidden w-40 px-3 py-2 font-medium lg:table-cell"
            >
              {t('devices.list.lastSeen')}
            </th>
            <th scope="col" className="w-12 px-2 py-2">
              <span className="sr-only">{t('devices.list.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {devices.map((device) => {
            const entry = devicesData[device.id];
            const data = entry?.data ?? {};
            const meta = getDeviceFooterMeta(device, data);
            const offline = meta.online === false;
            const lastSeen =
              entry?.timestamp ??
              (data.last_seen as string | number | undefined);
            const name = device.name || device.unique_id;
            return (
              <tr
                key={device.id}
                className="border-b border-border/50 last:border-0 hover:bg-muted/30"
              >
                <td className="px-3 py-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <DeviceImage
                      device={device}
                      className={cn(
                        'h-8 w-8 shrink-0 rounded-md',
                        offline && 'opacity-60 grayscale',
                      )}
                      FallbackIcon={getDeviceIcon(device)}
                    />
                    <div className="min-w-0">
                      <div
                        className="truncate font-medium text-foreground"
                        title={name}
                      >
                        {name}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        {offline && (
                          <span className="inline-flex items-center gap-1">
                            <WifiOff className="h-3 w-3" aria-hidden="true" />
                            {t('devices.card.offline')}
                            <span aria-hidden="true">·</span>
                          </span>
                        )}
                        <span className="truncate">
                          {t(`devices.category.${deviceCategory(device)}`)}
                        </span>
                      </div>
                    </div>
                  </div>
                </td>
                {showHome && (
                  <td className="hidden px-3 py-2 text-muted-foreground md:table-cell">
                    {homes[device.home_id]?.name ?? '—'}
                  </td>
                )}
                <td className="px-3 py-2">
                  <DeviceQuickValue
                    device={device}
                    data={data}
                    showState
                    onChange={
                      onCommand
                        ? (property, value) =>
                            onCommand(device.id, { [property]: value })
                        : undefined
                    }
                  />
                </td>
                <td className="hidden px-3 py-2 sm:table-cell">
                  <SignalBars signal={meta.signal} />
                </td>
                <td className="hidden px-3 py-2 sm:table-cell">
                  {meta.battery !== undefined ? (
                    <BatteryMeter level={meta.battery} />
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td
                  className="hidden whitespace-nowrap px-3 py-2 text-xs text-muted-foreground lg:table-cell"
                  title={lastSeen ? formatDate(lastSeen) : undefined}
                >
                  {lastSeen
                    ? formatRelativeTimeShort(lastSeen)
                    : t('devices.card.never')}
                </td>
                <td className="px-2 py-2 text-right">
                  <Link
                    to={`/devices/${device.id}`}
                    aria-label={t('dashboard.favorites.openDevice', { name })}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
