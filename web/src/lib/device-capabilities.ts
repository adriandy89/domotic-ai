// Frontend "device view-model": the single place that knows how each protocol exposes
// its capabilities. Mirrors the backend protocol-adapter pattern so the rest of the UI
// (cards, rules, schedules, reports, dashboard) can stay protocol-agnostic and never read
// `attributes.definition.exposes` (zigbee) or `attributes.config` (HA-discovery) directly.
//
// Zigbee passes through UNCHANGED (its native zigbee2mqtt exposes, preserving
// color/composite/climate richness). HA-discovery (wifi/zwave/ble) is derived from its
// `config.cmps` into the same `DeviceExpose` shape the `Feature` renderer already consumes.

import {
  Cpu,
  DoorOpen,
  Droplets,
  Eye,
  Flame,
  Gauge,
  Lightbulb,
  Thermometer,
  Tv,
  Volume2,
  WashingMachine,
  Wind,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type {
  Device,
  DeviceExpose,
  HaRawComponent,
  HaRawConfig,
} from '../store/useDevicesStore';
import type { Protocol } from './integration-templates';

/** zigbee2mqtt access bitmask, reused as the canonical access model for all protocols. */
export const FeatureAccessMode = {
  STATE: 1, // readable (published)
  SET: 2, // writable (command)
  GET: 4, // can be requested
} as const;

/** Metadata keys that are not user-facing measurements (mirrors backend HA_META_KEYS). */
const META_KEYS = new Set(['device', 'ts', 'timestamp']);

/** HA state_class values whose state is numeric (HA recorder statistics set). */
const NUMERIC_STATE_CLASSES = new Set([
  'measurement',
  'measurement_angle',
  'total',
  'total_increasing',
]);

/** Component-level abbreviation → full key (subset; backend uses the same map). */
const ABBR: Record<string, string> = {
  p: 'platform',
  dev_cla: 'device_class',
  unit_of_meas: 'unit_of_measurement',
  stat_cla: 'state_class',
  val_tpl: 'value_template',
  cmd_t: 'command_topic',
  uniq_id: 'unique_id',
  pl_on: 'payload_on',
  pl_off: 'payload_off',
  ops: 'options',
};

export function isHaDevice(device: Device): boolean {
  return device.attributes?.source === 'hadiscovery';
}

/** Resolve the protocol, preferring the explicit field, then the HA attributes, else zigbee. */
export function getDeviceProtocol(device: Device): Protocol {
  if (device.protocol) return device.protocol;
  if (isHaDevice(device)) {
    return (device.attributes?.protocol as Protocol) ?? 'wifi';
  }
  return 'zigbee';
}

function expand(comp: HaRawComponent): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(comp)) out[ABBR[k] ?? k] = v;
  return out;
}

function prettify(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/** Map one HA-discovery component to a `DeviceExpose`. */
function haComponentToExpose(
  objectId: string,
  rawComp: HaRawComponent,
): DeviceExpose {
  const cp = expand(rawComp);
  const platform = (cp.platform as string) ?? 'sensor';
  const unit = cp.unit_of_measurement as string | undefined;
  const deviceClass = cp.device_class as string | undefined;
  const stateClass = cp.state_class as string | undefined;
  const writable =
    cp.command_topic !== undefined ||
    ['switch', 'light', 'fan', 'lock', 'number', 'select', 'cover'].includes(
      platform,
    );
  const access = writable
    ? FeatureAccessMode.STATE | FeatureAccessMode.SET
    : FeatureAccessMode.STATE;

  // Diagnostics (timestamp/signal) are hidden from the main properties list, like
  // zigbee hides `linkquality` — they stay in the config but render in the footer.
  const isDiagnostic =
    META_KEYS.has(objectId) ||
    deviceClass === 'timestamp' ||
    deviceClass === 'signal_strength';

  const base: DeviceExpose = {
    name: objectId,
    property: objectId,
    label: (cp.name as string) ?? prettify(objectId),
    type: 'text',
    access,
    unit,
    ...(stateClass && { state_class: stateClass }),
    ...(deviceClass && { device_class: deviceClass }),
    ...(isDiagnostic && { category: 'diagnostic' }),
  };

  switch (platform) {
    case 'binary_sensor':
      return {
        ...base,
        type: 'binary',
        access: FeatureAccessMode.STATE,
        // For WiFi devices without explicit payloads, default to string ON/OFF
        // instead of boolean true/false (HA firmware sends "ON"/"OFF" for state values)
        value_on: (cp.payload_on as string | boolean) ?? 'ON',
        value_off: (cp.payload_off as string | boolean) ?? 'OFF',
      };
    case 'switch':
    case 'light':
    case 'fan':
      return {
        ...base,
        type: 'binary',
        value_on: (cp.payload_on as string | boolean) ?? 'ON',
        value_off: (cp.payload_off as string | boolean) ?? 'OFF',
      };
    case 'lock':
      return {
        ...base,
        type: 'binary',
        value_on: (cp.payload_on as string | boolean) ?? 'LOCK',
        value_off: (cp.payload_off as string | boolean) ?? 'UNLOCK',
      };
    case 'number':
      return {
        ...base,
        type: 'numeric',
        value_min: cp.min as number | undefined,
        value_max: cp.max as number | undefined,
        value_step: cp.step as number | undefined,
      };
    case 'select':
      return {
        ...base,
        type: 'enum',
        values: (cp.options as string[] | undefined) ?? [],
      };
    case 'text':
      // The ESP32 relay firmware publishes its on-board scheduler as a JSON
      // array on a `text` component named "schedule". It's editable from the
      // device card (the ScheduleFeature modal sends a `{schedule:[...]}`
      // command), but the SET bit is intentionally kept off so `schedule`
      // stays out of the rule/schedule action pickers, where editing an 8-entry
      // array isn't supported. The card modal calls `onChange` directly.
      if (objectId === 'schedule') {
        return { ...base, type: 'schedule', access: FeatureAccessMode.STATE };
      }
      // Free-text input when the component declares a command topic (e.g. the
      // lan-bridge pairing code); read-only value display otherwise.
      if (cp.command_topic !== undefined) {
        return { ...base, type: 'text' };
      }
      return { ...base, type: 'value', access: FeatureAccessMode.STATE };
    case 'sensor':
    default:
      // A numeric state_class (HA recorder semantics) or a unit → numeric
      // (shows "11.7ppm"). Otherwise the value may be a number
      // (air_quality_raw) or a string (sound_class), so use the generic
      // `value` display which renders either faithfully.
      return {
        ...base,
        type:
          unit || (stateClass && NUMERIC_STATE_CLASSES.has(stateClass))
            ? 'numeric'
            : 'value',
      };
  }
}

/** The HA platform (`switch`, `lock`…) of one HA-discovery component. */
export function haPlatformOf(
  device: Device,
  objectId: string,
): string | undefined {
  const cmps = device.attributes?.config?.cmps;
  if (!isHaDevice(device) || !cmps || !Object.hasOwn(cmps, objectId))
    return undefined;
  const component = cmps[objectId];
  if (!component || typeof component !== 'object') return undefined;
  const platform = expand(component).platform;
  return typeof platform === 'string' ? platform : undefined;
}

/** Derive `DeviceExpose[]` from an HA-discovery raw config. */
function deriveHaExposes(config: HaRawConfig | undefined): DeviceExpose[] {
  if (!config?.cmps) return [];
  return Object.entries(config.cmps)
    .filter(([, c]) => c && typeof c === 'object' && Object.keys(c).length > 0)
    .map(([objectId, comp]) => haComponentToExpose(objectId, comp));
}

/**
 * The canonical capability list for a device, regardless of protocol. Zigbee returns its
 * native exposes unchanged; HA-discovery is derived from `config.cmps`.
 */
export function getDeviceExposes(device: Device): DeviceExpose[] {
  if (isHaDevice(device)) {
    return deriveHaExposes(device.attributes?.config);
  }
  return device.attributes?.definition?.exposes ?? [];
}

/** Flatten composite exposes (zigbee nests sub-features under `features`). */
export function flattenExposes(exposes: DeviceExpose[]): DeviceExpose[] {
  const out: DeviceExpose[] = [];
  for (const e of exposes) {
    if (e.features && e.features.length > 0)
      out.push(...flattenExposes(e.features));
    else out.push(e);
  }
  return out;
}

/** Writable exposes (access has the SET bit) — for rules/schedules action pickers. */
export function getPublishableExposes(device: Device): DeviceExpose[] {
  return flattenExposes(getDeviceExposes(device)).filter(
    (e) => (e.access & FeatureAccessMode.SET) !== 0,
  );
}

/** Readable exposes (access has the STATE bit) — for conditions/reports. */
export function getReadableExposes(device: Device): DeviceExpose[] {
  return flattenExposes(getDeviceExposes(device)).filter(
    (e) => (e.access & FeatureAccessMode.STATE) !== 0,
  );
}

/**
 * Media device (TV, streamer): a settable binary `power`, a settable numeric
 * `volume` and a settable enum `input` or `app`. The type checks keep zigbee
 * false-positives out (a plug's `power` is a numeric W measurement, a siren's
 * `volume` is an enum) — only remote-controllable media devices match.
 */
export function isMediaDevice(device: Device): boolean {
  const byProp = new Map(
    flattenExposes(getDeviceExposes(device)).map((e) => [e.property, e]),
  );
  const settable = (e: DeviceExpose | undefined, type: string) =>
    !!e && e.type === type && (e.access & FeatureAccessMode.SET) !== 0;

  return (
    settable(byProp.get('power'), 'binary') &&
    settable(byProp.get('volume'), 'numeric') &&
    (settable(byProp.get('input'), 'enum') || settable(byProp.get('app'), 'enum'))
  );
}

/** True if the device exposes any property/name in `names`. */
export function hasExpose(device: Device, names: string[]): boolean {
  const wanted = new Set(names);
  return flattenExposes(getDeviceExposes(device)).some(
    (e) => wanted.has(e.property) || wanted.has(e.name),
  );
}

// ── Presentation helpers ──────────────────────────────────────────────────────

/** Pick a card icon from the device's exposes/property names (protocol-agnostic). */
export function getDeviceIcon(device: Device): LucideIcon {
  const names = new Set(
    flattenExposes(getDeviceExposes(device)).flatMap((e) => [
      e.name,
      e.property,
    ]),
  );
  const has = (...keys: string[]) => keys.some((k) => names.has(k));

  if (has('appliance_state')) return WashingMachine;
  if (isMediaDevice(device)) return Tv;
  if (has('state', 'switch')) return Lightbulb;
  if (has('temperature')) return Thermometer;
  if (has('humidity', 'water_leak')) return Droplets;
  if (has('contact')) return DoorOpen;
  if (has('occupancy', 'presence')) return Eye;
  if (has('smoke')) return Flame;
  if (
    has('alarm') ||
    [...names].some((n) => n?.includes('noise') || n?.includes('sound'))
  )
    return Volume2;
  if (
    [...names].some(
      (n) =>
        n?.includes('co_ppm') ||
        n?.includes('gas') ||
        n?.includes('air_quality'),
    )
  )
    return Wind;
  if (has('power', 'energy')) return Zap;
  if ([...names].some((n) => n?.endsWith('_ppm') || n?.includes('pressure')))
    return Gauge;
  return Cpu;
}

/** Vendor/model/description, protocol-aware. */
export function getDeviceMeta(device: Device): {
  vendor: string;
  model: string;
  description: string | null;
} {
  if (isHaDevice(device)) {
    const dev = device.attributes?.config?.dev ?? {};
    return {
      vendor: (dev.mf as string) || 'Unknown',
      model: (dev.mdl as string) || device.model,
      description: device.description,
    };
  }
  return {
    vendor: device.attributes?.definition?.vendor || 'Unknown',
    model: device.attributes?.definition?.model || device.model,
    description:
      device.attributes?.definition?.description || device.description,
  };
}

/** Below this battery % a device is flagged as low (dashboard, filters). */
export const LOW_BATTERY_PERCENT = 20;

export type SignalLevel = 'excellent' | 'good' | 'fair' | 'poor' | 'unknown';

export interface SignalInfo {
  /** Translate with `devices.signalLevel.<level>`. */
  level: SignalLevel;
  /** 0-4 bars for the signal meter (0 = unknown). */
  bars: 0 | 1 | 2 | 3 | 4;
  /** Text colour token class for the level. */
  color: string;
  /** Raw reading for tooltips (LQI number or "-65dBm"). */
  value: number | string;
}

export interface DeviceFooterMeta {
  /** Online state when known (HA availability / `Device.online`); undefined = unknown. */
  online?: boolean;
  /** Link/signal strength (LQI for zigbee, wifi RSSI for HA). */
  signal: SignalInfo;
  battery?: number;
  /** Whether to show the battery badge. */
  hasBattery: boolean;
  /** Whether the device is mains-powered (AC badge). */
  isMains: boolean;
  /** Raw network role ("EndDevice", "Router"…); translate with `devices.networkRole.<type>`. */
  typeLabel: string;
}

const SIGNAL_STYLE: Record<Exclude<SignalLevel, 'unknown'>, Pick<SignalInfo, 'bars' | 'color'>> = {
  excellent: { bars: 4, color: 'text-success' },
  good: { bars: 3, color: 'text-primary' },
  fair: { bars: 2, color: 'text-warning' },
  poor: { bars: 1, color: 'text-destructive' },
};

const UNKNOWN_SIGNAL: SignalInfo = {
  level: 'unknown',
  bars: 0,
  color: 'text-muted-foreground',
  value: 'N/A',
};

function signal(level: Exclude<SignalLevel, 'unknown'>, value: number | string): SignalInfo {
  return { level, value, ...SIGNAL_STYLE[level] };
}

/** Zigbee link quality (0-255). */
export function lqiToSignal(lqi?: number): SignalInfo {
  if (lqi === undefined) return UNKNOWN_SIGNAL;
  if (lqi >= 150) return signal('excellent', lqi);
  if (lqi >= 80) return signal('good', lqi);
  if (lqi >= 40) return signal('fair', lqi);
  return signal('poor', lqi);
}

/** WiFi RSSI in dBm: closer to 0 is better. */
export function rssiToSignal(rssi?: number): SignalInfo {
  if (rssi === undefined) return UNKNOWN_SIGNAL;
  const value = `${rssi}dBm`;
  if (rssi >= -60) return signal('excellent', value);
  if (rssi >= -70) return signal('good', value);
  if (rssi >= -80) return signal('fair', value);
  return signal('poor', value);
}

/** Normalized footer metadata for the card, protocol-aware. */
export function getDeviceFooterMeta(
  device: Device,
  data: Record<string, unknown>,
): DeviceFooterMeta {
  // A null or textual level must not render as an empty (0%) battery.
  const battery =
    typeof data.battery === 'number' && Number.isFinite(data.battery)
      ? data.battery
      : undefined;
  if (isHaDevice(device)) {
    return {
      online: device.online,
      signal: rssiToSignal(data.wifi_rssi as number | undefined),
      battery,
      hasBattery: battery !== undefined,
      isMains: false,
      typeLabel: 'Device',
    };
  }
  const powerSource = (device.attributes?.power_source || '').toLowerCase();
  return {
    online: device.online,
    signal: lqiToSignal(data.linkquality as number | undefined),
    battery,
    hasBattery: powerSource.includes('battery'),
    isMains: powerSource.includes('mains'),
    typeLabel: device.attributes?.type || 'Device',
  };
}
