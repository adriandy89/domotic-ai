import { useId, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { lensText, type LensMark } from '../../lib/home3d/lenses';
import { markerState } from '../../lib/map-markers';
import { pingOf, type MarkerPing } from '../../lib/marker-ping';
import type { Device } from '../../store/useDevicesStore';
import type { DevicePlacement } from '../../vendor/home-layout';
import { DeviceMarker } from '../map/DeviceMarker';
import { markerText } from '../map/marker-text';
import { MarkerQuickActions, type Command } from '../map/MarkerQuickActions';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';

/** Distance (px) from a marker's top to its icon centre: the anchor. */
const MARKER_ANCHOR = 22;

interface DeviceChipsProps {
  placements: DevicePlacement[];
  devices: Record<string, Device | undefined>;
  devicesData: Record<string, { data: Record<string, unknown> } | undefined>;
  /** Filled here, moved by ChipProjector inside the canvas. */
  chipRefs: RefObject<Map<string, HTMLElement>>;
  popoverId: string | null;
  onPopover: (deviceId: string | null) => void;
  onCommand?: Command;
  onDetails: (deviceId: string) => void;
  /**
   * The editor's Devices mode: a chip selects its device (no popover), and
   * the selected one is highlighted.
   */
  onSelect?: (deviceId: string) => void;
  selectedId?: string | null;
  /** The active lens's mark of each device (LQI, an open door…). */
  lensMarks?: ReadonlyMap<string, LensMark>;
  /** A device shown from the side list: its chip rings. */
  ping?: MarkerPing | null;
}

/**
 * The devices of the shown level as the same markers as the 2D plan (live
 * halo, badges and value chip), over the canvas. Each opens the plan's
 * quick actions.
 */
export function DeviceChips({
  placements,
  devices,
  devicesData,
  chipRefs,
  popoverId,
  onPopover,
  onCommand,
  onDetails,
  onSelect,
  selectedId,
  lensMarks,
  ping = null,
}: DeviceChipsProps) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {placements.map((p) => {
        const device = devices[p.deviceId];
        if (!device) return null;
        const data = devicesData[device.id]?.data ?? {};
        const state = markerState(device, data);
        const text = markerText(t, device, state);
        const open = popoverId === device.id;
        const mark = lensMarks?.get(device.id);
        const lens = mark ? lensText(t, mark, i18n.resolvedLanguage) : null;
        return (
          <div
            key={device.id}
            ref={(el) => {
              if (el) chipRefs.current?.set(device.id, el);
              else chipRefs.current?.delete(device.id);
            }}
            className="pointer-events-auto absolute left-0 top-0"
            // Hidden until the canvas has placed it.
            style={{ visibility: 'hidden', zIndex: open ? 30 : 10 }}
          >
            <div
              className="relative"
              style={{ transform: `translate(-50%, -${MARKER_ANCHOR}px)` }}
            >
              {onSelect ? (
                <DeviceMarker
                  device={device}
                  state={state}
                  label={text.label}
                  chip={text.chip}
                  showName={false}
                  selected={selectedId === device.id}
                  aria-pressed={selectedId === device.id}
                  editing={false}
                  ping={pingOf(ping, device.id)}
                  onClick={() => onSelect(device.id)}
                />
              ) : (
                <Popover
                  open={open}
                  onOpenChange={(next) => onPopover(next ? device.id : null)}
                >
                  <PopoverTrigger asChild>
                    <DeviceMarker
                      device={device}
                      state={state}
                      label={text.label}
                      chip={text.chip}
                      showName={false}
                      selected={open}
                      editing={false}
                      ping={pingOf(ping, device.id)}
                    />
                  </PopoverTrigger>
                  <PopoverContent
                    side="top"
                    className="w-64 p-3"
                    aria-labelledby={titleId}
                  >
                    <MarkerQuickActions
                      device={device}
                      data={data}
                      status={text.status}
                      titleId={titleId}
                      onCommand={onCommand}
                      onDetails={() => {
                        onPopover(null);
                        onDetails(device.id);
                      }}
                    />
                  </PopoverContent>
                </Popover>
              )}
              {lens && mark && (
                <span
                  className="pointer-events-none absolute left-1/2 top-full mt-0.5 -translate-x-1/2 whitespace-nowrap rounded-full px-1.5 py-px text-[10px] font-semibold leading-4 text-white shadow-sm"
                  style={{ background: mark.color }}
                >
                  {lens}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
