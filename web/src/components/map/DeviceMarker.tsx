import { AlertTriangle, BatteryLow, WifiOff } from 'lucide-react';
import * as React from 'react';
import { getDeviceIcon } from '../../lib/device-capabilities';
import type { MarkerState } from '../../lib/map-markers';
import { cn } from '../../lib/utils';
import type { Device } from '../../store/useDevicesStore';
import DeviceImage from '../device/DeviceImage';

interface DeviceMarkerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  device: Device;
  state: MarkerState;
  /** Accessible name: device name and what its state means. */
  label: string;
  /** Live value under the icon ("21.6 °C", "Open"). */
  chip: string | null;
  showName: boolean;
  selected: boolean;
  editing: boolean;
  dragging?: boolean;
  /**
   * Shown from the side list: rings spread from the badge. A new number
   * plays them again (see `pingOf`).
   */
  ping?: number;
}

/**
 * A device on the floor plan: its picture in a round badge with a halo for
 * its state (on: warm glow, danger: pulsing red, open: amber, offline:
 * dimmed) and a chip with its live value. A real button, so it can take a
 * popover trigger, focus and keyboard moves.
 */
export const DeviceMarker = React.forwardRef<
  HTMLButtonElement,
  DeviceMarkerProps
>(function DeviceMarker(
  {
    device,
    state,
    label,
    chip,
    showName,
    selected,
    editing,
    dragging,
    ping,
    className,
    ...props
  },
  ref,
) {
  const name = device.name || device.unique_id;
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      className={cn(
        'group flex flex-col items-center gap-1 rounded-full outline-none',
        editing ? 'cursor-grab touch-none' : 'cursor-pointer',
        dragging && 'cursor-grabbing',
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          'relative flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card shadow-md transition-[transform,box-shadow]',
          'group-hover:scale-105 group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background',
          state.toggle === true && 'bg-warning/15 ring-4 ring-warning/40',
          state.alert === 'warning' && 'ring-4 ring-warning/70',
          state.alert === 'danger' &&
            'ring-4 ring-destructive/70 motion-safe:animate-pulse',
          state.offline && 'opacity-60 grayscale',
          selected &&
            'ring-2 ring-primary ring-offset-2 ring-offset-background',
          dragging && 'scale-110 shadow-lg',
        )}
      >
        <DeviceImage
          device={device}
          className="h-9 w-9 rounded-full"
          iconClassName="h-5 w-5"
          FallbackIcon={getDeviceIcon(device)}
        />
        {/* Behind the badge: the tint never covers the device's picture. */}
        {ping !== undefined && (
          <span
            key={ping}
            className="pointer-events-none absolute inset-0 -z-10"
            aria-hidden="true"
          >
            <span className="absolute inset-0 rounded-full border-2 border-primary bg-primary/20 animate-locate-ping" />
            <span className="absolute inset-0 rounded-full border-2 border-primary bg-primary/20 animate-locate-ping animate-locate-ping-late" />
          </span>
        )}
        {state.alert && (
          <span
            className={cn(
              'absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full shadow',
              state.alert === 'danger'
                ? 'bg-destructive text-destructive-foreground'
                : 'bg-warning text-warning-foreground',
            )}
            aria-hidden="true"
          >
            <AlertTriangle className="h-3 w-3" />
          </span>
        )}
        {state.lowBattery && (
          <span
            className="absolute -left-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-warning text-warning-foreground shadow"
            aria-hidden="true"
          >
            <BatteryLow className="h-3 w-3" />
          </span>
        )}
        {state.offline && (
          <span
            className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-muted text-muted-foreground shadow"
            aria-hidden="true"
          >
            <WifiOff className="h-3 w-3" />
          </span>
        )}
      </span>
      {chip && (
        <span
          className="rounded-full border border-border bg-popover/90 px-1.5 py-0.5 text-xs font-semibold tabular-nums leading-none text-foreground shadow-sm"
          aria-hidden="true"
        >
          {chip}
        </span>
      )}
      {showName && (
        <span
          className="max-w-[9rem] truncate rounded bg-background/85 px-1 text-xs font-medium text-foreground shadow-sm"
          aria-hidden="true"
        >
          {name}
        </span>
      )}
    </button>
  );
});
