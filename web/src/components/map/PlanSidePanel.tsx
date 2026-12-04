import { MapPin, MapPinOff, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getDeviceIcon } from '../../lib/device-capabilities';
import {
  MAX_SEARCH_LENGTH,
  NO_FILTERS,
  filterDevices,
} from '../../lib/device-filter';
import { splitPlacement } from '../../lib/map-markers';
import { cn } from '../../lib/utils';
import type { Device, DeviceData } from '../../store/useDevicesStore';
import DeviceCard from '../device/DeviceCard';
import DeviceImage from '../device/DeviceImage';
import { DeviceQuickValue } from '../device/DeviceQuickValue';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { DEVICE_DRAG_TYPE } from './PlanViewport';
import { DetailsButton } from './DetailsButton';

type Command = (deviceId: string, command: Record<string, unknown>) => void;

interface PlanDeviceListProps {
  devices: Device[];
  devicesData: Record<string, DeviceData>;
  editing: boolean;
  selectedId: string | null;
  onLocate: (id: string) => void;
  /** Absent when the user may not edit the plan. */
  onPlace?: (id: string) => void;
  onRemove: (id: string) => void;
  onCommand?: Command;
  /** Opens a device's details in place of the list. */
  onDetails?: (id: string) => void;
}

/**
 * The home's devices beside the plan: the ones on it (tap to find one) and
 * the ones not placed yet ("Place", or drag onto the plan while editing).
 */
export function PlanDeviceList({
  devices,
  devicesData,
  editing,
  selectedId,
  onLocate,
  onPlace,
  onRemove,
  onCommand,
  onDetails,
}: PlanDeviceListProps) {
  const { t } = useTranslation();
  const searchId = useId();
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  // A removed device moves to "Not placed": focus follows it there.
  const focusPlaceOf = useRef<string | null>(null);
  useEffect(() => {
    const id = focusPlaceOf.current;
    if (!id) return;
    focusPlaceOf.current = null;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-place-id="${CSS.escape(id)}"]`)
      ?.focus();
  });
  const { placed, unplaced } = useMemo(
    () =>
      splitPlacement(
        filterDevices(devices, devicesData, { ...NO_FILTERS, query }),
      ),
    [devices, devicesData, query],
  );

  const row = (device: Device, onPlan: boolean) => {
    const name = device.name || device.unique_id;
    return (
      <li
        key={device.id}
        draggable={editing && !onPlan}
        onDragStart={(e) => {
          e.dataTransfer.setData(DEVICE_DRAG_TYPE, device.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        className={cn(
          'flex items-center gap-2 rounded-lg px-2 py-1.5',
          selectedId === device.id ? 'bg-primary/10' : 'hover:bg-muted/40',
          editing && !onPlan && 'cursor-grab',
        )}
      >
        <DeviceImage
          device={device}
          className="h-8 w-8 shrink-0 rounded-md"
          FallbackIcon={getDeviceIcon(device)}
        />
        <div className="min-w-0 flex-1">
          {onPlan ? (
            <button
              type="button"
              onClick={() => onLocate(device.id)}
              aria-label={t('map.list.locate', { name })}
              className="block w-full truncate rounded-sm text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {name}
            </button>
          ) : (
            <p className="truncate text-sm font-medium text-foreground">
              {name}
            </p>
          )}
          <DeviceQuickValue
            device={device}
            data={devicesData[device.id]?.data ?? {}}
            onChange={
              onCommand
                ? (property, value) =>
                    onCommand(device.id, { [property]: value })
                : undefined
            }
            className="mt-0.5 text-xs"
          />
        </div>
        {onPlan
          ? editing && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                aria-label={t('map.list.removeLabel', { name })}
                onClick={() => {
                  focusPlaceOf.current = device.id;
                  onRemove(device.id);
                }}
              >
                <MapPinOff className="h-4 w-4" />
              </Button>
            )
          : onPlace && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 shrink-0 px-2 text-xs"
                aria-label={t('map.list.placeLabel', { name })}
                data-place-id={device.id}
                onClick={() => onPlace(device.id)}
              >
                <MapPin className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {t('map.list.place')}
              </Button>
            )}
        {onDetails && (
          <DetailsButton id={device.id} name={name} onDetails={onDetails} />
        )}
      </li>
    );
  };

  const section = (title: string, list: Device[], onPlan: boolean) => (
    <section aria-label={title}>
      <h3 className="mb-1 flex items-center justify-between px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
        <span className="tabular-nums">{list.length}</span>
      </h3>
      {list.length > 0 ? (
        <ul className="space-y-0.5">{list.map((d) => row(d, onPlan))}</ul>
      ) : (
        <p className="px-2 py-2 text-xs text-muted-foreground">
          {query
            ? t('map.list.noMatches')
            : devices.length === 0
              ? t('map.list.none')
              : onPlan
                ? t('map.list.nonePlaced')
                : t('map.list.allPlaced')}
        </p>
      )}
    </section>
  );

  return (
    <div ref={listRef} className="space-y-3">
      <h2 className="px-1 text-sm font-semibold text-foreground">
        {t('map.list.title')}
      </h2>
      <div className="relative">
        <label htmlFor={searchId} className="sr-only">
          {t('map.list.search')}
        </label>
        <Search
          className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id={searchId}
          type="search"
          value={query}
          maxLength={MAX_SEARCH_LENGTH}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('map.list.search')}
          className="h-9 pl-9"
        />
      </div>
      {section(t('map.list.placed'), placed, true)}
      {section(t('map.list.unplaced'), unplaced, false)}
    </div>
  );
}

interface PlanDetailsPanelProps {
  device: Device;
  deviceData?: DeviceData;
  onClose: () => void;
  /** Absent when the user may not edit the plan. */
  onRemove?: (id: string) => void;
  onCommand?: Command;
}

/** The full device card beside the plan, instead of a modal over it. */
export function PlanDetailsPanel({
  device,
  deviceData,
  onClose,
  onRemove,
  onCommand,
}: PlanDetailsPanelProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  // Opening the panel (from a marker's popover) moves focus here.
  useEffect(() => {
    heading.current?.focus();
  }, [device.id]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2
          ref={heading}
          tabIndex={-1}
          className="px-1 text-sm font-semibold text-foreground focus:outline-none"
        >
          {t('map.details.title')}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label={t('map.details.close')}
          onClick={onClose}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <DeviceCard
        device={device}
        deviceData={deviceData}
        onCommand={onCommand}
      />
      {device.show_on_map && onRemove && (
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => onRemove(device.id)}
        >
          <MapPinOff className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('map.details.removeFromPlan')}
        </Button>
      )}
    </div>
  );
}
