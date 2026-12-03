import { useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Home, Wifi, WifiOff, Search } from 'lucide-react';
import { useHomesStore } from '../store/useHomesStore';
import { useDevicesStore, type Device } from '../store/useDevicesStore';
import { api } from '../lib/api';
import DeviceCard from '../components/device/DeviceCard';
import { Card, CardContent } from '../components/ui/card';
import { cn } from '../lib/utils';
import { getDeviceExposes } from '../lib/device-capabilities';
import { PageHeader } from '../components/layout/PageHeader';
import { DevicesSkeleton } from '../components/ui/loading-skeletons';

// Count of user-facing (non-diagnostic) properties — used to order the grid.
function countMainExposes(device: Device): number {
  return getDeviceExposes(device).filter(
    (e) => e.category !== 'diagnostic' && e.name !== 'linkquality',
  ).length;
}

export default function DevicesPage() {
  const { t } = useTranslation();
  const { homes, homeIds, isLoading: homesLoading } = useHomesStore();
  const { devices, devicesByHome, devicesData } = useDevicesStore();

  // Data is already fetched on auth - no need to refetch on page navigation

  // Send command to device
  const handleCommand = useCallback(
    async (deviceId: string, command: Record<string, unknown>) => {
      try {
        const res = await api.post('/devices/command/send', {
          device_id: deviceId,
          command,
        });
        // The endpoint returns 200 even when the device layer rejects the
        // command (`{ ok: false, validationErrors }`). Surface that instead of
        // failing silently — otherwise a rejected command looks like a no-op.
        const data = res.data as {
          ok?: boolean;
          code?: string;
          error?: string;
          validationErrors?: { property: string; message: string }[];
        };
        if (data && data.ok === false) {
          const detail =
            data.validationErrors?.map((e) => e.message).join(' · ') ||
            data.error ||
            data.code ||
            '';
          console.error('Command rejected:', deviceId, command, data);
          toast.error(t('devices.card.commandFailed'), { description: detail });
          return;
        }
        console.log('Command sent:', deviceId, command);
      } catch (error: any) {
        console.error('Failed to send command:', error);
        toast.error(t('devices.card.commandError'));
      }
    },
    [t],
  );

  // Rename device
  const handleRename = useCallback(
    async (deviceId: string, newName: string) => {
      try {
        const response = await api.put(`/devices/${deviceId}`, {
          name: newName,
        });
        if (response.data?.ok) {
          // Update device name in store
          useDevicesStore.getState().updateDevice(deviceId, { name: newName });
          console.log('Device renamed:', deviceId, newName);
        }
      } catch (error: any) {
        console.error('Failed to rename device:', error);
      }
    },
    [],
  );

  // Remove device
  const handleRemove = useCallback(async (deviceId: string) => {
    if (!confirm(t('devices.card.confirmRemove'))) return;
    try {
      await api.delete(`/devices/${deviceId}`);
      useDevicesStore.getState().removeDevice(deviceId);
    } catch (error: any) {
      console.error('Failed to remove device:', error);
    }
  }, []);

  // Group devices by home
  const homeGroups = useMemo(() => {
    return homeIds
      .map((homeId) => {
        const home = homes[homeId];
        const deviceIds = devicesByHome[homeId] || [];
        const homeDevices = deviceIds
          .map((id) => devices[id])
          .filter(Boolean)
          .sort((a, b) => a.name.localeCompare(b.name));

        return {
          home,
          devices: homeDevices,
        };
      })
      .filter((group) => group.devices.length > 0);
  }, [homeIds, homes, devicesByHome, devices]);

  const totalDevices = Object.keys(devices).length;
  const connectedHomes = homeIds.filter((id) => homes[id]?.connected).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('devices.title')}
        description={t('devices.subtitle', {
          count: totalDevices,
          homes: homeIds.length,
        })}
        actions={
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-success/10 text-success">
              <Wifi className="h-4 w-4" />
              <span className="text-sm font-medium">
                {t('devices.online', { count: connectedHomes })}
              </span>
            </div>
            {homeIds.length - connectedHomes > 0 && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-destructive/10 text-destructive">
                <WifiOff className="h-4 w-4" />
                <span className="text-sm font-medium">
                  {t('devices.offline', {
                    count: homeIds.length - connectedHomes,
                  })}
                </span>
              </div>
            )}
          </div>
        }
      />

      {homesLoading && homeIds.length === 0 && <DevicesSkeleton />}

      {/* Empty state */}
      {!(homesLoading && homeIds.length === 0) && homeGroups.length === 0 && (
        <Card className="bg-card/40 border-border">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Search className="h-12 w-12 text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-semibold text-foreground mb-2">
              {t('devices.empty.title')}
            </h3>
            <p className="text-muted-foreground text-center max-w-md">
              {t('devices.empty.description')}
            </p>
          </CardContent>
        </Card>
      )}

      {/* Homes with devices */}
      {homeGroups.map(({ home, devices: homeDevices }) => (
        <div key={home.id} className="space-y-4">
          {/* Home header */}
          <div className="flex items-center gap-3">
            <div
              className={cn(
                'p-2 rounded-lg',
                home.connected ? 'bg-success/10' : 'bg-destructive/10',
              )}
            >
              <Home
                className={cn(
                  'h-5 w-5',
                  home.connected ? 'text-success' : 'text-destructive',
                )}
              />
            </div>
            <div>
              <h3 className="text-xl font-semibold text-foreground">
                {home.name}
              </h3>
              <p className="text-sm text-muted-foreground">
                {t('devices.group', {
                  count: homeDevices.length,
                  status: home.connected
                    ? t('common.connected')
                    : t('common.disconnected'),
                })}
              </p>
            </div>
          </div>

          {/* Devices grid */}
          <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {homeDevices
              .sort((a, b) => countMainExposes(a) - countMainExposes(b))
              .map((device) => (
                <DeviceCard
                  key={device.id}
                  device={device}
                  deviceData={devicesData[device.id]}
                  onCommand={handleCommand}
                  onRename={handleRename}
                  onRemove={handleRemove}
                />
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}
