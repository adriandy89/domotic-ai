import type { Device, DeviceData } from '../store/useDevicesStore';
import {
  LOW_BATTERY_PERCENT,
  getDeviceExposes,
  getDeviceMeta,
  hasExpose,
  isHaDevice,
  isMediaDevice,
} from './device-capabilities';

export const DEVICE_CATEGORIES = [
  'lights',
  'switches',
  'security',
  'climate',
  'energy',
  'media',
  'other',
] as const;
export type DeviceCategory = (typeof DEVICE_CATEGORIES)[number];

export const DEVICE_STATUSES = ['online', 'offline', 'lowBattery'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

export interface DeviceFilters {
  query: string;
  homeId: string | 'all';
  category: DeviceCategory | 'all';
  status: DeviceStatus | 'all';
}

/** Longest search text read from the URL or typed. */
export const MAX_SEARCH_LENGTH = 100;

/** Words of the query that count; a pasted wall of text stays cheap. */
const MAX_SEARCH_WORDS = 10;

export const NO_FILTERS: DeviceFilters = {
  query: '',
  homeId: 'all',
  category: 'all',
  status: 'all',
};

const SECURITY_NAMES = [
  'contact',
  'occupancy',
  'presence',
  'smoke',
  'water_leak',
  'gas',
  'vibration',
  'alarm',
];

/** HA-discovery platforms of the device's components (light, switch…). */
function haPlatforms(device: Device): Set<string> {
  if (!isHaDevice(device)) return new Set();
  const cmps = device.attributes?.config?.cmps ?? {};
  return new Set(
    Object.values(cmps).map((c) => String(c?.p ?? c?.platform ?? '')),
  );
}

/** One coarse category per device, for the filter chips. */
export function deviceCategory(device: Device): DeviceCategory {
  if (isMediaDevice(device)) return 'media';
  const types = new Set(getDeviceExposes(device).map((e) => e.type));
  const platforms = haPlatforms(device);
  if (types.has('light') || platforms.has('light')) return 'lights';
  if (types.has('switch') || platforms.has('switch')) return 'switches';
  if (types.has('lock') || platforms.has('lock')) return 'security';
  if (hasExpose(device, SECURITY_NAMES)) return 'security';
  if (types.has('climate') || platforms.has('climate')) return 'climate';
  if (hasExpose(device, ['temperature', 'humidity'])) return 'climate';
  if (hasExpose(device, ['power', 'energy'])) return 'energy';
  return 'other';
}

/** Lowercase, accent-free, single-spaced: "Salón" matches "salon". */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function haystack(device: Device): string {
  const { vendor, model, description } = getDeviceMeta(device);
  return normalizeSearch(
    [device.name, device.unique_id, device.model, vendor, model, description]
      .filter(Boolean)
      .join(' '),
  );
}

function matchesStatus(
  device: Device,
  data: Record<string, unknown>,
  status: DeviceFilters['status'],
): boolean {
  switch (status) {
    case 'all':
      return true;
    case 'online':
      return device.online !== false;
    case 'offline':
      return device.online === false;
    case 'lowBattery':
      return (
        typeof data.battery === 'number' && data.battery < LOW_BATTERY_PERCENT
      );
    default:
      // Unknown filter value: match nothing rather than everything.
      return false;
  }
}

/** Every filter must match; every word of the query must appear. */
export function filterDevices(
  devices: Device[],
  devicesData: Record<string, DeviceData>,
  filters: DeviceFilters,
): Device[] {
  const words = [
    ...new Set(normalizeSearch(filters.query).split(' ').filter(Boolean)),
  ].slice(0, MAX_SEARCH_WORDS);
  return devices.filter((device) => {
    if (filters.homeId !== 'all' && device.home_id !== filters.homeId)
      return false;
    if (
      filters.category !== 'all' &&
      deviceCategory(device) !== filters.category
    )
      return false;
    if (
      !matchesStatus(device, devicesData[device.id]?.data ?? {}, filters.status)
    )
      return false;
    if (words.length > 0) {
      const text = haystack(device);
      if (!words.every((w) => text.includes(w))) return false;
    }
    return true;
  });
}

// ── URL state (?q=&home=&type=&status=) ─────────────────────────────────────

const PARAM = {
  query: 'q',
  homeId: 'home',
  category: 'type',
  status: 'status',
} as const;

const oneOf = <T extends string>(
  value: string | null,
  allowed: readonly T[],
): T | 'all' =>
  value !== null && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : 'all';

/** Filters from the URL; unknown homes/types/statuses read as "all". */
export function parseDeviceFilters(
  params: URLSearchParams,
  homeIds: readonly string[],
): DeviceFilters {
  return {
    query: (params.get(PARAM.query) ?? '').slice(0, MAX_SEARCH_LENGTH),
    homeId: oneOf(params.get(PARAM.homeId), homeIds),
    category: oneOf(params.get(PARAM.category), DEVICE_CATEGORIES),
    status: oneOf(params.get(PARAM.status), DEVICE_STATUSES),
  };
}

/** A copy of `params` with the filters written in (defaults removed). */
export function writeDeviceFilters(
  params: URLSearchParams,
  filters: DeviceFilters,
): URLSearchParams {
  const next = new URLSearchParams(params);
  // Kept as typed (a trailing space is the user about to type another word);
  // a blank query is dropped.
  const query = filters.query.trim() ? filters.query : '';
  const values: Record<keyof typeof PARAM, string> = {
    query,
    homeId: filters.homeId === 'all' ? '' : filters.homeId,
    category: filters.category === 'all' ? '' : filters.category,
    status: filters.status === 'all' ? '' : filters.status,
  };
  for (const key of Object.keys(PARAM) as (keyof typeof PARAM)[]) {
    if (values[key]) next.set(PARAM[key], values[key]);
    else next.delete(PARAM[key]);
  }
  return next;
}

export function activeFilterCount(filters: DeviceFilters): number {
  return [
    filters.query.trim() !== '',
    filters.homeId !== 'all',
    filters.category !== 'all',
    filters.status !== 'all',
  ].filter(Boolean).length;
}
