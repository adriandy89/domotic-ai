import type { Device } from '../../store/useDevicesStore';
import type { DevicePlacement } from '../../vendor/home-layout';
import { getPrimaryToggle } from '../device-primary';
import { deviceKind } from './device-kind';

/** A warm white, for lights that report no colour. */
export const DEFAULT_LIGHT_COLOR = '#ffd9a0';
/** Zigbee brightness runs 0–254 (HA's 255 rounds to full). */
const MAX_BRIGHTNESS = 254;
/** Colour temperature range of most bulbs, in mireds (cool → warm). */
const MIRED_COOL = 153;
const MIRED_WARM = 500;
const COOL: [number, number, number] = [0xdb, 0xe9, 0xff];
const WARM: [number, number, number] = [0xff, 0xb4, 0x6b];

export interface LightState {
  on: boolean;
  /** 0–1. */
  intensity: number;
  /** `#rrggbb`. */
  color: string;
}

export interface LitLight extends LightState {
  deviceId: string;
  placement: DevicePlacement;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const byte = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.round(Math.min(255, Math.max(0, v)))
    : null;

const hex = (rgb: number[]) =>
  `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;

function lightColor(data: Record<string, unknown>): string {
  const color = data.color;
  if (isRecord(color)) {
    if (typeof color.hex === 'string' && /^#[0-9a-f]{6}$/i.test(color.hex))
      return color.hex.toLowerCase();
    const rgb = [byte(color.r), byte(color.g), byte(color.b)];
    if (rgb.every((c) => c !== null)) return hex(rgb as number[]);
  }
  const mired = data.color_temp;
  if (typeof mired === 'number' && Number.isFinite(mired)) {
    const t = Math.min(
      1,
      Math.max(0, (mired - MIRED_COOL) / (MIRED_WARM - MIRED_COOL)),
    );
    return hex(COOL.map((c, i) => Math.round(c + (WARM[i] - c) * t)));
  }
  return DEFAULT_LIGHT_COLOR;
}

/**
 * On/off, intensity and colour of a light, or null for any other device.
 * A state not reported yet counts as off; junk brightness as full.
 */
export function lightState(
  device: Device,
  data: Record<string, unknown>,
): LightState | null {
  if (deviceKind(device) !== 'light') return null;
  const on = getPrimaryToggle(device, data)?.isOn === true;
  const b = data.brightness;
  const intensity =
    typeof b === 'number' && Number.isFinite(b) && b >= 0
      ? Math.min(1, Math.round((b / MAX_BRIGHTNESS) * 100) / 100)
      : 1;
  return { on, intensity, color: lightColor(data) };
}

/**
 * The lit lights that get a real point light, brightest first (ties by
 * device id, so the choice does not flicker). Only `max` of them: each
 * point light costs on every frame.
 */
export function brightestLights(
  placements: DevicePlacement[],
  devices: Record<string, Device | undefined>,
  devicesData: Record<string, { data: Record<string, unknown> } | undefined>,
  max = 8,
): LitLight[] {
  const lit: LitLight[] = [];
  for (const placement of placements) {
    const device = devices[placement.deviceId];
    const data = devicesData[placement.deviceId]?.data;
    if (!device || !data) continue;
    const state = lightState(device, data);
    if (state?.on) lit.push({ ...state, deviceId: device.id, placement });
  }
  lit.sort(
    (a, b) =>
      b.intensity - a.intensity ||
      (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0),
  );
  return lit.slice(0, max);
}
