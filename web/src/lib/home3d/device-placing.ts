import { mountFor, nearestWall, segmentLength } from '../../vendor/home-layout';
import type {
  DevicePlacement,
  HomeLayoutDoc,
  Level,
  Vec2,
} from '../../vendor/home-layout';

/** A wall device dropped this close to a wall goes onto it. */
const WALL_REACH = 0.5;
/** Between a wall's face and what hangs on it, in meters. */
const WALL_GAP = 0.03;

// `+ 0` turns −0 into 0: the same placement always serializes the same.
const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;

/**
 * Where a device dropped at a floor point goes: the mount and height its
 * kind usually has (`mountFor`); a wall device near a wall onto that wall's
 * face, its front (+z) looking away from the wall. Anything else stays at
 * the point with the rotation it had in hand.
 */
export function placementAt(
  doc: HomeLayoutDoc,
  level: Level,
  deviceId: string,
  kind: unknown,
  point: Vec2,
  rotation: number,
): DevicePlacement {
  const { mount, height } = mountFor(kind, level.height);
  let [x, z] = point;
  let turn = rotation;
  const near =
    mount === 'wall' ? nearestWall(doc, level.id, point, WALL_REACH) : null;
  if (near) {
    const { wall, offset } = near;
    const len = segmentLength(wall.a, wall.b);
    const ux = (wall.b[0] - wall.a[0]) / len;
    const uz = (wall.b[1] - wall.a[1]) / len;
    const qx = wall.a[0] + ux * offset;
    const qz = wall.a[1] + uz * offset;
    // The face on the side the device was dropped.
    let nx = -uz;
    let nz = ux;
    if ((point[0] - qx) * nx + (point[1] - qz) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const out = wall.thickness / 2 + WALL_GAP;
    x = qx + nx * out;
    z = qz + nz * out;
    turn = (Math.round((Math.atan2(nx, nz) * 180) / Math.PI) + 360) % 360;
  }
  return {
    deviceId,
    levelId: level.id,
    position: [mm(x), height, mm(z)],
    mount,
    rotation: turn,
  };
}

/**
 * The home's devices that are placed in 3D and those that are not, in the
 * order given. Only `homeDeviceIds` are listed: a placement of a device of
 * another home is never offered.
 */
export function deviceLists(
  homeDeviceIds: readonly string[],
  doc: HomeLayoutDoc,
): { placed: string[]; unplaced: string[] } {
  const placedIds = new Set(doc.devices.map((d) => d.deviceId));
  const placed: string[] = [];
  const unplaced: string[] = [];
  for (const id of homeDeviceIds)
    (placedIds.has(id) ? placed : unplaced).push(id);
  return { placed, unplaced };
}
