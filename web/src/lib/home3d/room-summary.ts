import type { Device } from '../../store/useDevicesStore';
import { polygonArea, roomAt } from '../../vendor/home-layout';
import type { DevicePlacement, HomeLayoutDoc } from '../../vendor/home-layout';
import {
  READING_KEYS,
  getKeyReadings,
  getPrimaryToggle,
} from '../device-primary';
import { deviceKind } from './device-kind';

export interface RoomToggle {
  deviceId: string;
  property: string;
  valueOff: unknown;
  /** null when the device has not reported its state yet. */
  isOn: boolean | null;
}

export interface RoomSummary {
  /** m², two decimals. */
  area: number;
  /** Devices placed in the room that still exist, in layout order. */
  deviceIds: string[];
  /** Means of the room's readings, one decimal; null without any. */
  avgTemp: number | null;
  avgHumidity: number | null;
  /**
   * The room's lights, for "turn off the lights". Lights only: a relay or
   * plug can drive a maglock, a gate, a valve or the fridge, and its name
   * does not always say so (fail closed).
   */
  toggles: RoomToggle[];
}

type DevicesData = Record<
  string,
  { data: Record<string, unknown> } | undefined
>;

/** Placements inside a room (same level, borders by `roomAt`'s rule). */
export function devicesInRoom(
  doc: HomeLayoutDoc,
  roomId: string,
): DevicePlacement[] {
  const room = doc.rooms.find((r) => r.id === roomId);
  if (!room) return [];
  return doc.devices.filter(
    (p) =>
      p.levelId === room.levelId &&
      roomAt(doc, p.levelId, [p.position[0], p.position[2]]) === room.id,
  );
}

const mean = (values: number[]): number | null =>
  values.length
    ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10
    : null;

/** What the room card shows, or null for a room the layout lacks. */
export function roomSummary(
  doc: HomeLayoutDoc,
  roomId: string,
  devices: Record<string, Device | undefined>,
  devicesData: DevicesData,
): RoomSummary | null {
  const room = doc.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const temps: number[] = [];
  const hums: number[] = [];
  const toggles: RoomToggle[] = [];
  const deviceIds: string[] = [];
  for (const placement of devicesInRoom(doc, roomId)) {
    const device = devices[placement.deviceId];
    if (!device) continue;
    deviceIds.push(device.id);
    const data = devicesData[device.id]?.data ?? {};
    for (const r of getKeyReadings(device, data, READING_KEYS.length)) {
      if (r.kind !== 'numeric') continue;
      if (r.key === 'temperature') temps.push(r.value);
      if (r.key === 'humidity') hums.push(r.value);
    }
    const toggle =
      deviceKind(device) === 'light' ? getPrimaryToggle(device, data) : null;
    if (toggle)
      toggles.push({
        deviceId: device.id,
        property: toggle.property,
        valueOff: toggle.valueOff,
        isOn: toggle.isOn,
      });
  }
  return {
    area: Math.round(polygonArea(room.polygon) * 100) / 100,
    deviceIds,
    avgTemp: mean(temps),
    avgHumidity: mean(hums),
    toggles,
  };
}

/** "Turn off the lights": one command per light known to be on. */
export function allOffCommands(
  toggles: RoomToggle[],
): { deviceId: string; command: Record<string, unknown> }[] {
  return toggles
    .filter((t) => t.isOn === true)
    .map((t) => ({
      deviceId: t.deviceId,
      command: { [t.property]: t.valueOff },
    }));
}

export interface RoomGroup {
  /** null: placed on the level but outside every room. */
  roomId: string | null;
  levelId: string;
  deviceIds: string[];
}

/**
 * The home's devices by room (levels low to high, rooms in layout order),
 * then those not placed in 3D yet. Only the ids given count.
 */
export function groupByRoom(
  doc: HomeLayoutDoc,
  deviceIds: string[],
): { rooms: RoomGroup[]; unplaced: string[] } {
  const wanted = new Set(deviceIds);
  const placed = new Set<string>();
  const groups = new Map<string, RoomGroup>();
  const levels = [...doc.levels].sort((a, b) => a.elevation - b.elevation);
  const order: string[] = [];
  for (const level of levels) {
    for (const room of doc.rooms)
      if (room.levelId === level.id) order.push(`${level.id}/${room.id}`);
    order.push(`${level.id}/`);
  }
  for (const p of doc.devices) {
    if (!wanted.has(p.deviceId) || placed.has(p.deviceId)) continue;
    placed.add(p.deviceId);
    const roomId = roomAt(doc, p.levelId, [p.position[0], p.position[2]]);
    const key = `${p.levelId}/${roomId ?? ''}`;
    const group = groups.get(key);
    if (group) group.deviceIds.push(p.deviceId);
    else
      groups.set(key, { roomId, levelId: p.levelId, deviceIds: [p.deviceId] });
  }
  return {
    rooms: order.flatMap((key) => groups.get(key) ?? []),
    unplaced: deviceIds.filter((id) => !placed.has(id)),
  };
}
