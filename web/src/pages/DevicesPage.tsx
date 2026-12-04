import { useMemo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Home, Wifi, WifiOff, Search, SearchX } from 'lucide-react';
import { useHomesStore } from '../store/useHomesStore';
import { useDevicesStore, type Device } from '../store/useDevicesStore';
import { api } from '../lib/api';
import { sendDeviceCommand } from '../lib/device-commands';
import { devicePermissions } from '../lib/device-permissions';
import { useAuthStore } from '../store/useAuthStore';
import DeviceCard from '../components/device/DeviceCard';
import { DeviceList } from '../components/device/DeviceList';
import {
  DevicesToolbar,
  type DevicesView,
} from '../components/device/DevicesToolbar';
import { Button } from '../components/ui/button';
import { EmptyState } from '../components/ui/empty-state';
import { cn } from '../lib/utils';
import { getDeviceExposes } from '../lib/device-capabilities';
import {
  cardExposes,
  estimateDeviceCardHeight,
} from '../lib/device-card-layout';
import { MasonryGrid } from '../components/ui/masonry-grid';
import {
  NO_FILTERS,
  filterDevices,
  parseDeviceFilters,
  writeDeviceFilters,
  type DeviceFilters,
} from '../lib/device-filter';
import { PageHeader } from '../components/layout/PageHeader';
import { DevicesSkeleton } from '../components/ui/loading-skeletons';

const VIEW_KEY = 'devices-view';

function readView(): DevicesView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

// Count of user-facing (non-diagnostic) properties — used to order the grid
// (small cards first, so the masonry starts with an even top row).
function countMainExposes(device: Device): number {
  return cardExposes(getDeviceExposes(device)).length;
}

export default function DevicesPage() {
  const { t } = useTranslation();
  const { homes, homeIds, isLoading: homesLoading } = useHomesStore();
  const { devices, devicesByHome, devicesData } = useDevicesStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(
    () => parseDeviceFilters(searchParams, homeIds),
    [searchParams, homeIds],
  );
  const setFilters = useCallback(
    (next: DeviceFilters) =>
      setSearchParams((prev) => writeDeviceFilters(prev, next), {
        replace: true,
      }),
    [setSearchParams],
  );
  const [view, setViewState] = useState<DevicesView>(readView);
  const setView = useCallback((next: DevicesView) => {
    setViewState(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Private mode / storage full: the choice just isn't remembered.
    }
  }, []);

  // Data is already fetched on auth - no need to refetch on page navigation

  // Send command to device (failures are reported as a toast). A GUEST
  // only views: no handler, so the controls render disabled.
  const { canControl } = devicePermissions(useAuthStore((s) => s.user?.role));
  const sendCommand = useCallback(
    (deviceId: string, command: Record<string, unknown>) => {
      void sendDeviceCommand(t, deviceId, command);
    },
    [t],
  );
  const handleCommand = canControl ? sendCommand : undefined;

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

  // Filter, then group by home (in the homes' order).
  const { homeGroups, shownCount } = useMemo(() => {
    const groups = homeIds
      .map((homeId) => {
        const home = homes[homeId];
        const homeDevices = filterDevices(
          (devicesByHome[homeId] || [])
            .map((id) => devices[id])
            .filter(Boolean),
          devicesData,
          filters,
        ).sort(
          (a, b) =>
            countMainExposes(a) - countMainExposes(b) ||
            a.name.localeCompare(b.name),
        );
        return { home, devices: homeDevices };
      })
      .filter((group) => group.home && group.devices.length > 0);
    return {
      homeGroups: groups,
      shownCount: groups.reduce((n, g) => n + g.devices.length, 0),
    };
  }, [homeIds, homes, devicesByHome, devices, devicesData, filters]);

  // Estimated card heights, to balance the masonry columns. They depend on
  // the devices only (not their live values), so columns stay put.
  const cardHeights = useMemo(
    () =>
      new Map(
        homeGroups.map(({ home, devices: list }) => [
          home.id,
          list.map(estimateDeviceCardHeight),
        ]),
      ),
    [homeGroups],
  );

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
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-success/10 text-success">
              <Wifi className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap text-sm font-medium">
                {t('devices.online', { count: connectedHomes })}
              </span>
            </div>
            {homeIds.length - connectedHomes > 0 && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-destructive/10 text-destructive">
                <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap text-sm font-medium">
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

      {totalDevices > 0 && (
        <DevicesToolbar
          filters={filters}
          onFiltersChange={setFilters}
          homes={homeIds.map((id) => homes[id]).filter(Boolean)}
          view={view}
          onViewChange={setView}
          shown={shownCount}
          total={totalDevices}
        />
      )}

      {/* Empty state: no devices at all */}
      {!(homesLoading && homeIds.length === 0) && totalDevices === 0 && (
        <EmptyState
          icon={Search}
          title={t('devices.empty.title')}
          description={t('devices.empty.description')}
        />
      )}

      {/* Empty state: nothing matches the filters */}
      {totalDevices > 0 && shownCount === 0 && (
        <EmptyState
          icon={SearchX}
          title={t('devices.noMatches.title')}
          description={t('devices.noMatches.description')}
          action={
            <Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>
              {t('devices.toolbar.clear')}
            </Button>
          }
        />
      )}

      {/* Homes with devices */}
      {homeGroups.map(({ home, devices: homeDevices }) => (
        <section
          key={home.id}
          className="space-y-3"
          aria-labelledby={`home-${home.id}-title`}
        >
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
                aria-hidden="true"
              />
            </div>
            <div>
              <h2
                id={`home-${home.id}-title`}
                className="font-display text-lg font-semibold text-foreground"
              >
                {home.name}
              </h2>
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

          {view === 'list' ? (
            <DeviceList
              devices={homeDevices}
              devicesData={devicesData}
              homes={homes}
              showHome={false}
              onCommand={handleCommand}
            />
          ) : (
            // Masonry: every column stacks on its own, so short cards leave
            // no holes under them.
            <MasonryGrid
              items={homeDevices}
              itemKey={(device) => device.id}
              heights={cardHeights.get(home.id)}
              // 320: a 4-option segmented control still fits on one line.
              minColumnWidth={320}
              renderItem={(device) => (
                <DeviceCard
                  device={device}
                  deviceData={devicesData[device.id]}
                  onCommand={handleCommand}
                  onRename={handleRename}
                  onRemove={handleRemove}
                />
              )}
            />
          )}
        </section>
      ))}
    </div>
  );
}
