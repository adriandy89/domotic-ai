import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { getDeviceIcon } from '../../lib/device-capabilities';
import { pinnedDevices } from '../../lib/favorites';
import { cn } from '../../lib/utils';
import { useDevicesStore } from '../../store/useDevicesStore';
import { useFavorites } from '../../store/useFavoritesStore';
import { useHomesStore } from '../../store/useHomesStore';
import DeviceImage from '../device/DeviceImage';
import { DeviceQuickValue } from '../device/DeviceQuickValue';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ui/card';

interface FavoritesCardProps {
  /** Absent for a role that only views: the controls render disabled. */
  onCommand?: (deviceId: string, command: Record<string, unknown>) => void;
  className?: string;
}

/** The user's pinned devices, each with its switch or headline value. */
export function FavoritesCard({ onCommand, className }: FavoritesCardProps) {
  const { t } = useTranslation();
  const { ids } = useFavorites();
  const devices = useDevicesStore((s) => s.devices);
  const devicesData = useDevicesStore((s) => s.devicesData);
  const homes = useHomesStore((s) => s.homes);
  // Favourites whose device was removed (or isn't loaded yet) are skipped.
  const pinned = pinnedDevices(ids, devices);

  return (
    <Card className={cn('bg-card/40', className)}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Star className="h-5 w-5 text-warning" aria-hidden="true" />
          {t('dashboard.favorites.title')}
        </CardTitle>
        <CardDescription>{t('dashboard.favorites.subtitle')}</CardDescription>
      </CardHeader>
      <CardContent>
        {pinned.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-4 py-8 text-center">
            <p className="font-medium text-foreground">
              {t('dashboard.favorites.emptyTitle')}
            </p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {t('dashboard.favorites.emptyDescription')}
            </p>
            <Link
              to="/devices"
              className="inline-flex h-9 items-center rounded-md border border-input bg-background/60 px-3 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('dashboard.favorites.goToDevices')}
            </Link>
          </div>
        ) : (
          <ul className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]">
            {pinned.map((device) => {
              const data = devicesData[device.id]?.data ?? {};
              const offline = device.online === false;
              const name = device.name || device.unique_id;
              return (
                <li
                  key={device.id}
                  className={cn(
                    'flex flex-col gap-3 rounded-lg border border-border bg-background/40 p-3',
                    offline && 'opacity-70',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <DeviceImage
                      device={device}
                      className={cn(
                        'h-9 w-9 shrink-0 rounded-lg',
                        offline && 'grayscale',
                      )}
                      FallbackIcon={getDeviceIcon(device)}
                    />
                    <div className="min-w-0 flex-1">
                      <Link
                        to={`/devices/${device.id}`}
                        className="block truncate rounded-sm text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={name}
                      >
                        {name}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">
                        {offline
                          ? t('devices.card.offline')
                          : (homes[device.home_id]?.name ?? '')}
                      </p>
                    </div>
                  </div>
                  <DeviceQuickValue
                    device={device}
                    data={data}
                    showState
                    className="w-full justify-between"
                    onChange={
                      onCommand
                        ? (property, value) =>
                            onCommand(device.id, { [property]: value })
                        : undefined
                    }
                  />
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
