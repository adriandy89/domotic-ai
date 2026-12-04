import type { Device, DeviceExpose } from '../store/useDevicesStore';
import {
  FeatureAccessMode,
  flattenExposes,
  getDeviceExposes,
  haPlatformOf,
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
  /** Type of the nearest wrapper (`light`, `lock`…); undefined at top level. */
  wrapper?: string;
  /** Read under a wrapper's property (`light_l1.state`). */
  nested: boolean;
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
  wrapper?: string,
  nested = false,
): Leaf[] {
  for (const expose of exposes) {
    if (expose.features && expose.features.length > 0) {
      if (expose.type === 'composite') continue;
      const inner =
        expose.property && isRecord(data[expose.property])
          ? (data[expose.property] as Record<string, unknown>)
          : data;
      leaves(
        expose.features,
        inner,
        out,
        expose.type,
        nested || Boolean(expose.property),
      );
    } else {
      out.push({ expose, value: data[expose.property], wrapper, nested });
    }
  }
  return out;
}

/**
 * On, off, or null when unknown: not reported yet, or a value that is
 * neither the on nor the off payload (`'on'` for `'ON'`). Undeclared
 * payloads accept true/'ON' and false/'OFF'.
 */
export function binaryState(
  expose: DeviceExpose,
  value: unknown,
): boolean | null {
  const on = expose.value_on !== undefined ? [expose.value_on] : [true, 'ON'];
  const off =
    expose.value_off !== undefined ? [expose.value_off] : [false, 'OFF'];
  if (on.includes(value as boolean | string)) return true;
  if (off.includes(value as boolean | string)) return false;
  return null;
}

/** Same rule as the card's BinaryFeature: trust `value_on` when declared. */
function binaryIsOn(expose: DeviceExpose, value: unknown): boolean {
  return expose.value_on !== undefined
    ? value === expose.value_on
    : value === true || value === 'ON';
}

/** Zigbee wrappers and HA platforms whose binary is a plain on/off. */
const TOGGLE_KINDS = new Set(['switch', 'light', 'fan']);

const LOCK_VALUES = new Set(['LOCK', 'UNLOCK', 'LOCKED', 'UNLOCKED']);

/** Accent-free fragments that name a safety actuator (en/es/fr). */
const SAFETY_TERMS = [
  'lock',
  'alarm',
  'siren',
  'sirena',
  'sirene',
  'alarma',
  'alarme',
  'garage',
  'garaje',
  'cerradura',
  'cerrojo',
  'serrure',
  'verrou',
  'portail',
  'porton',
  'puerta',
  'valve',
  'valvula',
  'vanne',
];

/** Short ones count only as whole words: "outdoor" is not a door. */
const SAFETY_WORDS = new Set(['arm', 'disarm', 'door', 'gate', 'porte']);

const plainText = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

/** Whether free text names a lock, alarm, siren, door, gate or valve. */
function namesSafetyActuator(parts: unknown[]): boolean {
  const text = plainText(
    parts.map((v) => (typeof v === 'string' ? v : '')).join(' '),
  );
  return (
    SAFETY_TERMS.some((term) => text.includes(term)) ||
    text.split(/[^a-z0-9]+/).some((word) => SAFETY_WORDS.has(word))
  );
}

/**
 * A lock, alarm, siren, door, gate or valve, judged by its payloads and
 * names. A heuristic: see `deviceNamesSafety` for generic relays.
 */
function isSafetyActuator(expose: DeviceExpose): boolean {
  const payloads = [expose.value_on, expose.value_off].map((v) =>
    String(v ?? '').toUpperCase(),
  );
  if (payloads.some((p) => LOCK_VALUES.has(p))) return true;
  return namesSafetyActuator([expose.name, expose.property, expose.label]);
}

/**
 * A generic relay exposes a plain `state`: only the words the user (or the
 * model's definition) gave the device tell that it drives a gate or valve.
 */
function deviceNamesSafety(device: Device): boolean {
  return namesSafetyActuator([
    device.name,
    device.description,
    device.category,
    device.attributes?.definition?.description,
  ]);
}

/**
 * A device that drives a lock, alarm, siren, door, gate or valve: by its
 * names, or by any of its controls' payloads and names. Whole-room actions
 * leave it out (fail closed: a false alarm only skips a blind).
 */
export function isSafetyDevice(device: Device): boolean {
  return (
    deviceNamesSafety(device) ||
    flattenExposes(getDeviceExposes(device)).some(isSafetyActuator)
  );
}

/**
 * The one switch a quick control can flip, or null. Zigbee only offers the
 * `state` of a light/switch/fan; HA-discovery switches are named freely, so
 * any settable binary of a switch/light/fan component counts there. Locks,
 * alarms, sirens, doors, gates and valves are never offered (fail closed),
 * nor a relay (anything but a light) on a device named or described as one,
 * nor a state read under a wrapper property (it would be written elsewhere).
 * When more than one candidate is left (multi-gang) the choice is
 * ambiguous: null.
 */
export function getPrimaryToggle(
  device: Device,
  data: Record<string, unknown>,
): PrimaryToggle | null {
  const ha = isHaDevice(device);
  const namedForSafety = deviceNamesSafety(device);
  const candidates = leaves(getDeviceExposes(device), data).filter(
    ({ expose, wrapper, nested }) => {
      if (
        expose.type !== 'binary' ||
        (expose.access & FeatureAccessMode.SET) === 0 ||
        expose.category === 'diagnostic' ||
        nested ||
        isSafetyActuator(expose)
      )
        return false;
      const kind = ha ? haPlatformOf(device, expose.property) : wrapper;
      if (ha ? !TOGGLE_KINDS.has(kind ?? '') : expose.name !== 'state')
        return false;
      if (!ha && wrapper !== undefined && !TOGGLE_KINDS.has(wrapper))
        return false;
      // A light never drives a gate: "Garage light" keeps its toggle.
      return kind === 'light' || !namedForSafety;
    },
  );
  if (candidates.length !== 1) return null;
  const { expose, value } = candidates[0];
  return {
    property: expose.property,
    valueOn: expose.value_on ?? true,
    valueOff: expose.value_off ?? false,
    isOn: binaryState(expose, value),
  };
}

/** HA device classes that mean one of the reading keys. */
const DEVICE_CLASS_KEYS = new Map<string, ReadingKey>([
  ['door', 'contact'],
  ['window', 'contact'],
  ['opening', 'contact'],
  ['garage_door', 'contact'],
  ['moisture', 'water_leak'],
  ['motion', 'occupancy'],
]);

function readingKey(expose: DeviceExpose): ReadingKey | undefined {
  const names = [expose.name, expose.property, expose.device_class];
  return (
    READING_KEYS.find((key) => names.includes(key)) ??
    (expose.device_class
      ? DEVICE_CLASS_KEYS.get(expose.device_class)
      : undefined)
  );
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
