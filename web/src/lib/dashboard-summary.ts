import type { Device, DeviceData } from '../store/useDevicesStore';
import type { Home } from '../store/useHomesStore';
import {
  LOW_BATTERY_PERCENT,
  getDeviceFooterMeta,
  type SignalInfo,
  type SignalLevel,
} from './device-capabilities';
import { READING_KEYS, getKeyReadings } from './device-primary';

/** Pure dashboard analytics: no React, no stores. */

export type GreetingPeriod = 'morning' | 'afternoon' | 'evening';

export function greetingPeriod(hour: number): GreetingPeriod {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 20) return 'afternoon';
  return 'evening';
}

const dataFor = (
  devicesData: Record<string, DeviceData>,
  id: string,
): Record<string, unknown> => devicesData[id]?.data ?? {};

const byName = (a: { device: Device }, b: { device: Device }) =>
  a.device.name.localeCompare(b.device.name);

// ── Security ────────────────────────────────────────────────────────────────

export type SecurityKind = 'smoke' | 'gas' | 'waterLeak' | 'open';

export interface SecurityIssue {
  device: Device;
  kind: SecurityKind;
}

/** Reading key → issue kind, most severe first. */
const SECURITY_KEYS: [string, SecurityKind][] = [
  ['smoke', 'smoke'],
  ['gas', 'gas'],
  ['water_leak', 'waterLeak'],
  ['contact', 'open'],
];

/**
 * Smoke, gas, leaks and open doors/windows. Binary semantics come from the
 * device's own `value_on`, so a contact reports "open" whatever its payload.
 */
export function securityIssues(
  devices: Device[],
  devicesData: Record<string, DeviceData>,
): SecurityIssue[] {
  const issues: (SecurityIssue & { rank: number })[] = [];
  for (const device of devices) {
    const readings = getKeyReadings(
      device,
      dataFor(devicesData, device.id),
      READING_KEYS.length,
    );
    SECURITY_KEYS.forEach(([key, kind], rank) => {
      if (
        readings.some((r) => r.kind === 'binary' && r.key === key && r.active)
      )
        issues.push({ device, kind, rank });
    });
  }
  return issues
    .sort((a, b) => a.rank - b.rank || byName(a, b))
    .map(({ device, kind }) => ({ device, kind }));
}

// ── Climate ─────────────────────────────────────────────────────────────────

export interface ComfortRange {
  min: number;
  max: number;
}

/** Default comfort band, the same as the climate report's. */
export const DEFAULT_COMFORT: ComfortRange = { min: 19, max: 24 };

const toNumber = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The home's comfort band (Prisma decimals arrive as strings). */
export function comfortRange(
  home: Pick<Home, 'comfort_min_temp' | 'comfort_max_temp'> | undefined,
): ComfortRange {
  const min = toNumber(home?.comfort_min_temp);
  const max = toNumber(home?.comfort_max_temp);
  if (min === null || max === null || min > max) return DEFAULT_COMFORT;
  return { min, max };
}

export type ComfortLevel = 'cold' | 'comfortable' | 'warm';

export function comfortLevel(
  temperature: number,
  range: ComfortRange,
): ComfortLevel {
  if (temperature < range.min) return 'cold';
  if (temperature > range.max) return 'warm';
  return 'comfortable';
}

export interface ClimateReading {
  device: Device;
  temperature: number;
  humidity: number | null;
  comfort: ComfortLevel;
  range: ComfortRange;
}

export function climateReadings(
  devices: Device[],
  devicesData: Record<string, DeviceData>,
  homes: Record<
    string,
    Pick<Home, 'comfort_min_temp' | 'comfort_max_temp'> | undefined
  >,
): ClimateReading[] {
  const out: ClimateReading[] = [];
  for (const device of devices) {
    const data = dataFor(devicesData, device.id);
    const temperature = data.temperature;
    if (typeof temperature !== 'number' || !Number.isFinite(temperature))
      continue;
    const humidity =
      typeof data.humidity === 'number' && Number.isFinite(data.humidity)
        ? data.humidity
        : null;
    const range = comfortRange(homes[device.home_id]);
    out.push({
      device,
      temperature,
      humidity,
      comfort: comfortLevel(temperature, range),
      range,
    });
  }
  return out.sort(byName);
}

// ── Per home ────────────────────────────────────────────────────────────────

export interface HomeSummary {
  total: number;
  online: number;
  /** Security issues (smoke, gas, leaks, open doors). */
  alerts: number;
  /** Mean of the temperature readings, null without any. */
  temperature: number | null;
}

/** Card stats for one home's devices. */
export function homeSummary(
  devices: Device[],
  devicesData: Record<string, DeviceData>,
): HomeSummary {
  const temps: number[] = [];
  for (const device of devices) {
    const data = dataFor(devicesData, device.id);
    for (const r of getKeyReadings(device, data, READING_KEYS.length)) {
      if (r.kind === 'numeric' && r.key === 'temperature') temps.push(r.value);
    }
  }
  return {
    total: devices.length,
    online: devices.filter((d) => d.online !== false).length,
    alerts: securityIssues(devices, devicesData).length,
    temperature:
      temps.length > 0 ? temps.reduce((a, b) => a + b, 0) / temps.length : null,
  };
}

// ── Maintenance ─────────────────────────────────────────────────────────────

export function lowBatteryDevices(
  devices: Device[],
  devicesData: Record<string, DeviceData>,
  threshold = LOW_BATTERY_PERCENT,
): { device: Device; battery: number }[] {
  return devices
    .map((device) => ({
      device,
      battery: dataFor(devicesData, device.id).battery,
    }))
    .filter(
      (d): d is { device: Device; battery: number } =>
        typeof d.battery === 'number' && d.battery < threshold,
    )
    .sort((a, b) => a.battery - b.battery);
}

export interface SignalSummary {
  counts: Record<SignalLevel, number>;
  /** Devices with a poor link, by name. */
  weak: { device: Device; signal: SignalInfo }[];
}

/** Link quality across protocols (zigbee LQI, wifi RSSI). */
export function signalSummary(
  devices: Device[],
  devicesData: Record<string, DeviceData>,
): SignalSummary {
  const counts: Record<SignalLevel, number> = {
    excellent: 0,
    good: 0,
    fair: 0,
    poor: 0,
    unknown: 0,
  };
  const weak: SignalSummary['weak'] = [];
  for (const device of devices) {
    const { signal } = getDeviceFooterMeta(
      device,
      dataFor(devicesData, device.id),
    );
    counts[signal.level]++;
    if (signal.level === 'poor') weak.push({ device, signal });
  }
  return { counts, weak: weak.sort(byName) };
}

/** Devices whose last report is within `windowMs` of `now` (default 5 min). */
export function recentlyActiveCount(
  devicesData: Record<string, DeviceData>,
  now: number,
  windowMs = 5 * 60_000,
): number {
  return Object.values(devicesData).filter((d) => {
    const at = d.timestamp ? Date.parse(d.timestamp) : NaN;
    return Number.isFinite(at) && now - at < windowMs;
  }).length;
}
