import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { getDeviceIcon } from '../../lib/device-capabilities';
import { groupByRoom } from '../../lib/home3d/room-summary';
import { cn } from '../../lib/utils';
import type { Device } from '../../store/useDevicesStore';
import type { HomeLayoutDoc } from '../../vendor/home-layout';
import DeviceImage from '../device/DeviceImage';
import { DeviceQuickValue } from '../device/DeviceQuickValue';
import { DetailsButton } from '../map/DetailsButton';
import type { Command } from '../map/MarkerQuickActions';

type DevicesData = Record<
  string,
  { data: Record<string, unknown> } | undefined
>;

/**
 * One device: picture, name (to find it in 3D), its quick value and a
 * button to its details.
 */
export function DeviceRow({
  device,
  data,
  selected,
  onLocate,
  onCommand,
  onDetails,
}: {
  device: Device;
  data: Record<string, unknown>;
  selected?: boolean;
  /** Absent for a device not placed in 3D. */
  onLocate?: (deviceId: string) => void;
  onCommand?: Command;
  onDetails?: (deviceId: string) => void;
}) {
  const { t } = useTranslation();
  const name = device.name || device.unique_id;
  return (
    <li
      className={cn(
        'flex items-center gap-2 rounded-lg px-2 py-1.5',
        selected ? 'bg-primary/10' : 'hover:bg-muted/40',
      )}
    >
      <DeviceImage
        device={device}
        className="h-8 w-8 shrink-0 rounded-md"
        FallbackIcon={getDeviceIcon(device)}
      />
      <div className="min-w-0 flex-1">
        {onLocate ? (
          <button
            type="button"
            onClick={() => onLocate(device.id)}
            aria-label={t('home3d.list.locate', { name })}
            className="block w-full truncate rounded-sm text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {name}
          </button>
        ) : (
          <p className="truncate text-sm font-medium text-foreground">{name}</p>
        )}
        <DeviceQuickValue
          device={device}
          data={data}
          onChange={
            onCommand
              ? (property, value) => onCommand(device.id, { [property]: value })
              : undefined
          }
          className="mt-0.5 text-xs"
        />
      </div>
      {onDetails && (
        <DetailsButton id={device.id} name={name} onDetails={onDetails} />
      )}
    </li>
  );
}

interface RoomDeviceListProps {
  doc: HomeLayoutDoc;
  devices: Device[];
  devicesData: DevicesData;
  selectedId: string | null;
  onLocate: (deviceId: string) => void;
  onCommand?: Command;
  /** Opens a device's details in place of the list. */
  onDetails?: (deviceId: string) => void;
}

/**
 * The home's devices by room, then those not placed in 3D: everything the
 * scene shows, reachable without the canvas.
 */
export function RoomDeviceList({
  doc,
  devices,
  devicesData,
  selectedId,
  onLocate,
  onCommand,
  onDetails,
}: RoomDeviceListProps) {
  const { t } = useTranslation();
  const byId = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices]);
  const { rooms, unplaced } = useMemo(
    () =>
      groupByRoom(
        doc,
        devices.map((d) => d.id),
      ),
    [doc, devices],
  );
  const multiLevel = doc.levels.length > 1;

  const section = (
    key: string,
    title: string,
    ids: string[],
    placed: boolean,
  ) => (
    <section key={key} aria-label={title}>
      <h3 className="mb-1 flex items-center justify-between px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
        <span className="tabular-nums">{ids.length}</span>
      </h3>
      <ul className="space-y-0.5">
        {ids.map((id) => {
          const device = byId.get(id);
          if (!device) return null;
          return (
            <DeviceRow
              key={id}
              device={device}
              data={devicesData[id]?.data ?? {}}
              selected={selectedId === id}
              onLocate={placed ? onLocate : undefined}
              onCommand={onCommand}
              onDetails={onDetails}
            />
          );
        })}
      </ul>
    </section>
  );

  return (
    <div className="space-y-3">
      <h2 className="px-1 text-sm font-semibold text-foreground">
        {t('home3d.list.title')}
      </h2>
      {devices.length === 0 && (
        <p className="px-2 text-xs text-muted-foreground">
          {t('home3d.list.none')}
        </p>
      )}
      {rooms.map((group) => {
        const level = doc.levels.find((l) => l.id === group.levelId);
        const room = group.roomId
          ? doc.rooms.find((r) => r.id === group.roomId)
          : undefined;
        const title = room
          ? multiLevel && level
            ? `${room.name} · ${level.name}`
            : room.name
          : (level?.name ?? '');
        return section(
          `${group.levelId}/${group.roomId ?? ''}`,
          title,
          group.deviceIds,
          true,
        );
      })}
      {unplaced.length > 0 &&
        section('unplaced', t('home3d.list.unplaced'), unplaced, false)}
    </div>
  );
}
