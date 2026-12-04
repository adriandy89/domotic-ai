import { Droplets, Power, Thermometer, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { sendDeviceCommand } from '../../lib/device-commands';
import { allOffCommands, roomSummary } from '../../lib/home3d/room-summary';
import type { Device } from '../../store/useDevicesStore';
import type { HomeLayoutDoc } from '../../vendor/home-layout';
import { formatReading } from '../device/readings';
import type { Command } from '../map/MarkerQuickActions';
import { Button } from '../ui/button';
import { DeviceRow } from './RoomDeviceList';

interface RoomCardProps {
  doc: HomeLayoutDoc;
  roomId: string;
  devices: Record<string, Device | undefined>;
  devicesData: Record<string, { data: Record<string, unknown> } | undefined>;
  /** Absent for a role that may not switch devices (GUEST). */
  onCommand?: Command;
  onLocate: (deviceId: string) => void;
  /** Opens a device's details in place of the card. */
  onDetails?: (deviceId: string) => void;
  onClose: () => void;
}

/**
 * A room picked in the 3D view: size, mean temperature and humidity, its
 * devices, and "turn off the lights" (lights only: a relay may drive a
 * lock, a gate or a valve whatever its name says).
 */
export function RoomCard({
  doc,
  roomId,
  devices,
  devicesData,
  onCommand,
  onLocate,
  onDetails,
  onClose,
}: RoomCardProps) {
  const { t, i18n } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const room = doc.rooms.find((r) => r.id === roomId);
  const summary = roomSummary(doc, roomId, devices, devicesData);

  // Opening a room moves focus here, as the plan's details panel does.
  useEffect(() => {
    heading.current?.focus();
  }, [roomId]);

  if (!room || !summary) return null;
  const off = allOffCommands(summary.toggles);

  const turnAllOff = async () => {
    setBusy(true);
    const results = await Promise.all(
      off.map(({ deviceId, command }) =>
        sendDeviceCommand(t, deviceId, command),
      ),
    );
    setBusy(false);
    const done = results.filter(Boolean).length;
    if (done > 0) toast.success(t('home3d.room.allOffDone', { count: done }));
  };

  const reading = (key: 'temperature' | 'humidity', value: number | null) =>
    value === null
      ? null
      : formatReading(t, {
          kind: 'numeric',
          key,
          property: key,
          value,
          unit: key === 'temperature' ? '°C' : '%',
        }).text;
  const kindLabel = t(`home3d.rooms.${room.kind}`);
  const area = t('home3d.room.area', {
    area: new Intl.NumberFormat(i18n.language, {
      maximumFractionDigits: 1,
    }).format(summary.area),
  });
  const temp = reading('temperature', summary.avgTemp);
  const hum = reading('humidity', summary.avgHumidity);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 px-1">
          <h2
            ref={heading}
            tabIndex={-1}
            className="truncate text-sm font-semibold text-foreground focus:outline-none"
          >
            {room.name}
          </h2>
          <p className="text-xs text-muted-foreground">
            {[kindLabel === room.name ? null : kindLabel, area]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          aria-label={t('home3d.room.close')}
          onClick={onClose}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {(temp || hum) && (
        <dl className="grid grid-cols-2 gap-2">
          {temp && (
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                <Thermometer className="h-3.5 w-3.5" aria-hidden="true" />
                {t('home3d.room.temperature')}
              </dt>
              <dd className="text-lg font-semibold tabular-nums text-foreground">
                {temp}
              </dd>
            </div>
          )}
          {hum && (
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                <Droplets className="h-3.5 w-3.5" aria-hidden="true" />
                {t('home3d.room.humidity')}
              </dt>
              <dd className="text-lg font-semibold tabular-nums text-foreground">
                {hum}
              </dd>
            </div>
          )}
        </dl>
      )}

      {onCommand && summary.toggles.length > 0 && (
        <div className="space-y-1">
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            disabled={busy || off.length === 0}
            onClick={() => void turnAllOff()}
          >
            <Power className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {t('home3d.room.allOff')}
          </Button>
          {off.length === 0 && (
            <p className="px-1 text-xs text-muted-foreground">
              {t('home3d.room.nothingOn')}
            </p>
          )}
        </div>
      )}

      <section aria-label={t('home3d.room.devices')}>
        <h3 className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t('home3d.room.devices')}
        </h3>
        {summary.deviceIds.length === 0 ? (
          <p className="px-2 text-xs text-muted-foreground">
            {t('home3d.room.noDevices')}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {summary.deviceIds.map((id) => {
              const device = devices[id];
              return device ? (
                <DeviceRow
                  key={id}
                  device={device}
                  data={devicesData[id]?.data ?? {}}
                  onLocate={onLocate}
                  onCommand={onCommand}
                  onDetails={onDetails}
                />
              ) : null;
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
