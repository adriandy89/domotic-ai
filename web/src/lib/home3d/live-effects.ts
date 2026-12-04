import type { Device } from '../../store/useDevicesStore';
import { roomAt } from '../../vendor/home-layout';
import type { HomeLayoutDoc } from '../../vendor/home-layout';
import { READING_KEYS, getKeyReadings } from '../device-primary';
import { markerState } from '../map-markers';
import { deviceKind } from './device-kind';

/** A contact sensor further than this (m) from any door opens none. */
const DOOR_REACH = 1.2;

export interface LiveEffects {
  /** Doors drawn open: an open contact sensor sits on them. */
  openDoors: Set<string>;
  /** Rooms tinted red: smoke, gas or a leak in them. */
  alertRooms: Set<string>;
  /** Rooms where a motion/presence sensor reads active. */
  motionRooms: Set<string>;
}

type DevicesData = Record<
  string,
  { data: Record<string, unknown> } | undefined
>;

/** The door of a level nearest to a floor point, within DOOR_REACH. */
function nearestDoor(
  doc: HomeLayoutDoc,
  levelId: string,
  x: number,
  z: number,
): string | null {
  let best: { id: string; d: number } | null = null;
  for (const wall of doc.walls) {
    if (wall.levelId !== levelId) continue;
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    if (len === 0) continue;
    const ux = (wall.b[0] - wall.a[0]) / len;
    const uz = (wall.b[1] - wall.a[1]) / len;
    for (const o of wall.openings) {
      if (o.kind !== 'door') continue;
      const mid = o.offset + o.width / 2;
      const d = Math.hypot(wall.a[0] + ux * mid - x, wall.a[1] + uz * mid - z);
      if (d <= DOOR_REACH && (!best || d < best.d)) best = { id: o.id, d };
    }
  }
  return best?.id ?? null;
}

/**
 * What the live state of a level's devices changes in the scene. Devices
 * that no longer exist or have not reported anything change nothing.
 */
export function liveEffects(
  doc: HomeLayoutDoc,
  levelId: string,
  devices: Record<string, Device | undefined>,
  devicesData: DevicesData,
): LiveEffects {
  const fx: LiveEffects = {
    openDoors: new Set(),
    alertRooms: new Set(),
    motionRooms: new Set(),
  };
  for (const p of doc.devices) {
    if (p.levelId !== levelId) continue;
    const device = devices[p.deviceId];
    const data = devicesData[p.deviceId]?.data;
    if (!device || !data) continue;
    const [x, , z] = p.position;
    const state = markerState(device, data);
    const kind = deviceKind(device);
    const room = () => roomAt(doc, levelId, [x, z]);
    if (state.alert === 'danger') {
      const id = room();
      if (id) fx.alertRooms.add(id);
    }
    if (kind === 'contact' && state.alert === 'warning') {
      const door = nearestDoor(doc, levelId, x, z);
      if (door) fx.openDoors.add(door);
    }
    if (kind === 'motion') {
      const moving = getKeyReadings(device, data, READING_KEYS.length).some(
        (r) =>
          r.kind === 'binary' &&
          r.active &&
          (r.key === 'occupancy' || r.key === 'presence'),
      );
      const id = moving ? room() : null;
      if (id) fx.motionRooms.add(id);
    }
  }
  return fx;
}
