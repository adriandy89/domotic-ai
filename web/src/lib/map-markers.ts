import type { Device } from '../store/useDevicesStore';
import { LOW_BATTERY_PERCENT } from './device-capabilities';
import {
  READING_KEYS,
  getKeyReadings,
  getPrimaryToggle,
  type KeyReading,
  type ReadingKey,
} from './device-primary';

/** What a floor-plan marker shows about its device. */
export interface MarkerState {
  offline: boolean;
  lowBattery: boolean;
  /** danger: smoke, gas, leak. warning: an open door or window. */
  alert: 'danger' | 'warning' | null;
  /** The quick switch: on, off, null when unknown, undefined when none. */
  toggle: boolean | null | undefined;
  /** The headline reading, for the value chip. */
  reading: KeyReading | null;
}

const DANGER_KEYS: ReadingKey[] = ['smoke', 'gas', 'water_leak'];

export function markerState(
  device: Device,
  data: Record<string, unknown>,
): MarkerState {
  const readings = getKeyReadings(device, data, READING_KEYS.length);
  const active = (keys: ReadingKey[]) =>
    readings.some(
      (r) => r.kind === 'binary' && r.active && keys.includes(r.key),
    );
  const battery = data.battery;
  const toggle = getPrimaryToggle(device, data);
  return {
    offline: device.online === false,
    lowBattery:
      data.battery_low === true ||
      (typeof battery === 'number' &&
        Number.isFinite(battery) &&
        battery < LOW_BATTERY_PERCENT),
    alert: active(DANGER_KEYS)
      ? 'danger'
      : active(['contact'])
        ? 'warning'
        : null,
    toggle: toggle ? toggle.isOn : undefined,
    reading: readings[0] ?? null,
  };
}

const byName = (a: Device, b: Device) =>
  (a.name || a.unique_id).localeCompare(b.name || b.unique_id, undefined, {
    sensitivity: 'base',
  });

/** Devices on the plan and not yet on it, each by name. */
export function splitPlacement(devices: Device[]): {
  placed: Device[];
  unplaced: Device[];
} {
  const sorted = [...devices].sort(byName);
  return {
    placed: sorted.filter((d) => d.show_on_map),
    unplaced: sorted.filter((d) => !d.show_on_map),
  };
}
