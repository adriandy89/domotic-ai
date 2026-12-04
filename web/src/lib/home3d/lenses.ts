import type { TFunction } from 'i18next';
import type { Device } from '../../store/useDevicesStore';
import type { HomeLayoutDoc } from '../../vendor/home-layout';
import { getDeviceExposes, lqiToSignal } from '../device-capabilities';
import { READING_KEYS, getKeyReadings } from '../device-primary';
import { deviceRooms } from '../../vendor/home-layout';

/** What the 3D view can colour the home by. */
export const LENSES = [
  'off',
  'temperature',
  'humidity',
  'energy',
  'security',
  'signal',
  'presence',
] as const;
export type Lens = (typeof LENSES)[number];

export const LENS_COLORS = {
  cold: '#3b82f6',
  comfort: '#22c55e',
  hot: '#ef4444',
  dry: '#f59e0b',
  humid: '#3b82f6',
  low: '#22c55e',
  medium: '#f59e0b',
  high: '#ef4444',
  alert: '#ef4444',
  occupied: '#0ea5e9',
  excellent: '#22c55e',
  good: '#84cc16',
  fair: '#f59e0b',
  poor: '#ef4444',
} as const;

export type LensReason =
  | 'open'
  | 'unlocked'
  | 'leak'
  | 'smoke'
  | 'gas'
  | 'occupied'
  | 'excellent'
  | 'good'
  | 'fair'
  | 'poor';

export type LensUnit = '°C' | '%' | 'W' | 'LQI';

/** How a room or a device shows under a lens. */
export interface LensMark {
  color: string;
  value?: number;
  unit?: LensUnit;
  reason?: LensReason;
}

export type LensLegend =
  | { kind: 'scale'; unit: LensUnit; stops: { value: number; color: string }[] }
  | { kind: 'reasons'; items: { reason: LensReason; color: string }[] };

export interface LensView {
  rooms: Map<string, LensMark>;
  devices: Map<string, LensMark>;
  legend: LensLegend | null;
}

type DevicesData = Record<
  string,
  { data: Record<string, unknown> } | undefined
>;

type Stops = readonly { value: number; color: string }[];

const SCALES: Record<'temperature' | 'humidity' | 'energy', Stops> = {
  temperature: [
    { value: 16, color: LENS_COLORS.cold },
    { value: 21, color: LENS_COLORS.comfort },
    { value: 28, color: LENS_COLORS.hot },
  ],
  humidity: [
    { value: 30, color: LENS_COLORS.dry },
    { value: 50, color: LENS_COLORS.comfort },
    { value: 70, color: LENS_COLORS.humid },
  ],
  energy: [
    { value: 0, color: LENS_COLORS.low },
    { value: 1000, color: LENS_COLORS.medium },
    { value: 2000, color: LENS_COLORS.high },
  ],
};

const UNITS = { temperature: '°C', humidity: '%', energy: 'W' } as const;

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c: number[]) =>
  `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** The colour of a value on a scale, clamped to its ends. */
export function scaleColor(value: number, stops: Stops): string {
  if (value <= stops[0].value) return stops[0].color;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    if (value <= b.value) {
      const t = (value - a.value) / (b.value - a.value);
      const [ca, cb] = [rgb(a.color), rgb(b.color)];
      return t === 0
        ? a.color
        : t === 1
          ? b.color
          : hex(ca.map((v, k) => v + (cb[k] - v) * t));
    }
  }
  return stops[stops.length - 1].color;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** A lock reporting its open state ("UNLOCK", lock_state "unlocked"). */
function unlocked(device: Device, data: Record<string, unknown>): boolean {
  if (data.lock_state === 'unlocked') return true;
  return getDeviceExposes(device).some(
    (e) =>
      e.type === 'lock' &&
      (e.features ?? []).some(
        (f) =>
          f.type === 'binary' &&
          f.value_off !== undefined &&
          String(f.value_off).toUpperCase().startsWith('UNLOCK') &&
          data[f.property] === f.value_off,
      ),
  );
}

/** Why a device matters to the security lens now, if it does. */
function securityReason(
  device: Device,
  data: Record<string, unknown>,
): LensReason | null {
  const active = new Set(
    getKeyReadings(device, data, READING_KEYS.length)
      .filter((r) => r.kind === 'binary' && r.active)
      .map((r) => r.key),
  );
  if (active.has('smoke')) return 'smoke';
  if (active.has('gas')) return 'gas';
  if (active.has('water_leak')) return 'leak';
  if (unlocked(device, data)) return 'unlocked';
  if (active.has('contact')) return 'open';
  return null;
}

function occupied(device: Device, data: Record<string, unknown>): boolean {
  if (data.motion === true) return true;
  return getKeyReadings(device, data, READING_KEYS.length).some(
    (r) =>
      r.kind === 'binary' &&
      r.active &&
      (r.key === 'occupancy' || r.key === 'presence'),
  );
}

/**
 * How the rooms and devices of one level look under a lens, from the live
 * data (or a replayed moment). Rooms with no data for the lens get no
 * colour; so do devices that no longer exist or never reported.
 */
export function lensView(
  lens: Lens,
  doc: HomeLayoutDoc,
  levelId: string,
  devices: Record<string, Device | undefined>,
  devicesData: DevicesData,
): LensView {
  const view: LensView = { rooms: new Map(), devices: new Map(), legend: null };
  if (lens === 'off') return view;
  const roomOf = deviceRooms(doc);
  const placed = doc.devices
    .filter((p) => p.levelId === levelId)
    .flatMap((p) => {
      const device = devices[p.deviceId];
      const data = devicesData[p.deviceId]?.data;
      return device && data
        ? [{ device, data, roomId: roomOf.get(p.deviceId) ?? null }]
        : [];
    });

  if (lens === 'temperature' || lens === 'humidity' || lens === 'energy') {
    const key =
      lens === 'temperature'
        ? 'temperature'
        : lens === 'humidity'
          ? 'humidity'
          : 'power';
    const byRoom = new Map<string, number[]>();
    for (const { device, data, roomId } of placed) {
      if (!roomId) continue;
      for (const r of getKeyReadings(device, data, READING_KEYS.length)) {
        if (r.kind === 'numeric' && r.key === key) {
          byRoom.set(roomId, [...(byRoom.get(roomId) ?? []), r.value]);
        }
      }
    }
    const stops = SCALES[lens];
    for (const [roomId, values] of byRoom) {
      const total = values.reduce((a, b) => a + b, 0);
      const value =
        lens === 'energy' ? Math.round(total) : round1(total / values.length);
      view.rooms.set(roomId, {
        color: scaleColor(value, stops),
        value,
        unit: UNITS[lens],
      });
    }
    view.legend = { kind: 'scale', unit: UNITS[lens], stops: [...stops] };
    return view;
  }

  if (lens === 'security') {
    for (const { device, data, roomId } of placed) {
      const reason = securityReason(device, data);
      if (!reason) continue;
      view.devices.set(device.id, { color: LENS_COLORS.alert, reason });
      if (roomId) view.rooms.set(roomId, { color: LENS_COLORS.alert, reason });
    }
    view.legend = {
      kind: 'reasons',
      items: (['open', 'unlocked', 'leak', 'smoke', 'gas'] as const).map(
        (reason) => ({ reason, color: LENS_COLORS.alert }),
      ),
    };
    return view;
  }

  if (lens === 'signal') {
    for (const { device, data } of placed) {
      const lqi = data.linkquality;
      if (typeof lqi !== 'number' || !Number.isFinite(lqi)) continue;
      const level = lqiToSignal(lqi).level as
        'excellent' | 'good' | 'fair' | 'poor';
      view.devices.set(device.id, {
        color: LENS_COLORS[level],
        value: lqi,
        unit: 'LQI',
        reason: level,
      });
    }
    view.legend = {
      kind: 'reasons',
      items: (['excellent', 'good', 'fair', 'poor'] as const).map((reason) => ({
        reason,
        color: LENS_COLORS[reason],
      })),
    };
    return view;
  }

  // Presence: rooms where someone is now.
  for (const { device, data, roomId } of placed) {
    if (roomId && occupied(device, data)) {
      view.rooms.set(roomId, {
        color: LENS_COLORS.occupied,
        reason: 'occupied',
      });
    }
  }
  view.legend = {
    kind: 'reasons',
    items: [{ reason: 'occupied', color: LENS_COLORS.occupied }],
  };
  return view;
}

/** "21.5 °C", "350 W", "LQI 120", or the reason ("Open"). */
export function lensText(t: TFunction, mark: LensMark): string | null {
  if (mark.value !== undefined && mark.unit) {
    return mark.unit === 'LQI'
      ? `LQI ${mark.value}`
      : `${mark.value.toLocaleString()} ${mark.unit}`;
  }
  return mark.reason ? t(`home3d.lens.reasons.${mark.reason}`) : null;
}
