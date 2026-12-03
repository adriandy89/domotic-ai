import type { Device, DeviceExpose } from '../store/useDevicesStore';
import {
  FeatureAccessMode,
  getDeviceExposes,
  isHaDevice,
} from './device-capabilities';

/**
 * What a device is "mostly about", so a card or a dashboard tile can put it
 * first: its on/off switch, and its key sensor readings.
 */

export interface PrimaryToggle {
  property: string;
  valueOn: unknown;
  valueOff: unknown;
  /** null when the device has not reported its state yet. */
  isOn: boolean | null;
}

export type KeyReading =
  | {
      kind: 'numeric';
      key: ReadingKey;
      property: string;
      value: number;
      unit?: string;
    }
  | { kind: 'binary'; key: ReadingKey; property: string; active: boolean };

/** Most to least important; the first one present is the headline value. */
export const READING_KEYS = [
  'temperature',
  'contact',
  'occupancy',
  'presence',
  'water_leak',
  'smoke',
  'gas',
  'power',
  'humidity',
  'illuminance',
  'co2',
  'pm25',
  'voc',
  'pressure',
  'energy',
] as const;

export type ReadingKey = (typeof READING_KEYS)[number];

interface Leaf {
  expose: DeviceExpose;
  value: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Flatten exposes, pairing each leaf with its value. Wrapper exposes with a
 * property (`light_l1`) keep their sub-values nested under it, the way the
 * card's CompositeFeature reads them. Command composites (siren `warning`,
 * colours) are skipped: they are not a state.
 */
function leaves(
  exposes: DeviceExpose[],
  data: Record<string, unknown>,
  out: Leaf[] = [],
): Leaf[] {
  for (const expose of exposes) {
    if (expose.features && expose.features.length > 0) {
      if (expose.type === 'composite') continue;
      const nested =
        expose.property && isRecord(data[expose.property])
          ? (data[expose.property] as Record<string, unknown>)
          : data;
      leaves(expose.features, nested, out);
    } else {
      out.push({ expose, value: data[expose.property] });
    }
  }
  return out;
}

/** Same rule as the card's BinaryFeature: trust `value_on` when declared. */
function binaryIsOn(expose: DeviceExpose, value: unknown): boolean {
  return expose.value_on !== undefined
    ? value === expose.value_on
    : value === true || value === 'ON';
}

const isLockLike = (e: DeviceExpose) =>
  e.value_on === 'LOCK' || e.name.toLowerCase().includes('lock');

/**
 * The one switch a quick control can flip, or null. Zigbee only offers its
 * main `state`; HA-discovery switches are named freely, so any settable
 * binary counts there. Locks are never offered (fail closed), and when there
 * is more than one candidate (multi-gang) the choice is ambiguous: null.
 */
export function getPrimaryToggle(
  device: Device,
  data: Record<string, unknown>,
): PrimaryToggle | null {
  const ha = isHaDevice(device);
  const candidates = leaves(getDeviceExposes(device), data).filter(
    ({ expose }) =>
      expose.type === 'binary' &&
      (expose.access & FeatureAccessMode.SET) !== 0 &&
      expose.category !== 'diagnostic' &&
      !isLockLike(expose) &&
      (ha || expose.name === 'state'),
  );
  if (candidates.length !== 1) return null;
  const { expose, value } = candidates[0];
  return {
    property: expose.property,
    valueOn: expose.value_on ?? true,
    valueOff: expose.value_off ?? false,
    isOn:
      value === undefined || value === null ? null : binaryIsOn(expose, value),
  };
}

function readingKey(expose: DeviceExpose): ReadingKey | undefined {
  const names = [expose.name, expose.property, expose.device_class];
  return READING_KEYS.find((key) => names.includes(key));
}

/**
 * The device's most telling sensor values, most important first. Only values
 * of the right type count (a numeric reading must be a finite number), so a
 * malformed payload shows nothing rather than a wrong number.
 */
export function getKeyReadings(
  device: Device,
  data: Record<string, unknown>,
  max = 3,
): KeyReading[] {
  const found: KeyReading[] = [];
  for (const { expose, value } of leaves(getDeviceExposes(device), data)) {
    if (expose.category === 'diagnostic') continue;
    const key = readingKey(expose);
    if (!key || found.some((r) => r.key === key)) continue;
    if (expose.type === 'binary') {
      if (value === undefined || value === null) continue;
      found.push({
        kind: 'binary',
        key,
        property: expose.property,
        active: binaryIsOn(expose, value),
      });
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      found.push({
        kind: 'numeric',
        key,
        property: expose.property,
        value,
        unit: expose.unit,
      });
    }
  }
  found.sort(
    (a, b) => READING_KEYS.indexOf(a.key) - READING_KEYS.indexOf(b.key),
  );
  return found.slice(0, max);
}
