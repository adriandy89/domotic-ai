import { CATALOG, isCatalogId } from './catalog';
import {
  EPS,
  pointInPolygon,
  segmentLength,
  segmentsIntersect,
} from './geometry';
import type { LayoutOp } from './ops';
import type { HomeLayoutDoc, Item, Room, Vec2, Wall } from './types';
import { LIMITS, SCHEMA_VERSION } from './types';
import { footprint } from './validate';
import { wallsAlongRoom } from './walls';

/**
 * Pure helpers of the editors (the manual one and the design assistant):
 * snapping, picking and the op batches of the usual edits. Nothing here
 * changes a document; they build ops for `applyOps`, which validates.
 */

/** The editor's grid, in meters. */
export const GRID = 0.25;
/** Default wall height of a new level, in meters. */
export const DEFAULT_LEVEL_HEIGHT = 2.6;
/** A room drawn by hand is at least this long on each side. */
const MIN_ROOM_SIDE = 0.5;
/** Overlap deeper than this counts as a collision (touching is fine). */
const TOUCH = 0.01;

/** Rounds away float noise (1e-6) and never returns -0. */
const clean = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;

/** A home with one empty level: where drawing from scratch starts. */
export function emptyLayout(levelName: string): HomeLayoutDoc {
  return {
    schemaVersion: SCHEMA_VERSION,
    levels: [
      { id: 'l0', name: levelName, elevation: 0, height: DEFAULT_LEVEL_HEIGHT },
    ],
    rooms: [],
    walls: [],
    items: [],
    devices: [],
  };
}

/** `${prefix}N` with the smallest N no entity of the document uses. */
export function freshId(doc: HomeLayoutDoc, prefix: string): string {
  const taken = new Set<string>([
    ...doc.levels.map((l) => l.id),
    ...doc.rooms.map((r) => r.id),
    ...doc.walls.map((w) => w.id),
    ...doc.walls.flatMap((w) => w.openings.map((o) => o.id)),
    ...doc.items.map((i) => i.id),
  ]);
  let k = 1;
  while (taken.has(`${prefix}${k}`)) k++;
  return `${prefix}${k}`;
}

export function snapToGrid(v: number, step = GRID): number {
  return clean(Math.round(v / step) * step);
}

/** To the nearest `step` degrees, in [0, 360). */
export function snapAngle(deg: number, step = 15): number {
  const snapped = Math.round(deg / step) * step;
  return clean(((snapped % 360) + 360) % 360);
}

/**
 * Where a pointer at `p` lands: on a wall end or room corner of the level
 * within `radius`, else on the grid. Corners win so rooms and walls meet.
 */
export function snapPoint(
  doc: HomeLayoutDoc,
  levelId: string,
  p: Vec2,
  radius = 0.2,
): Vec2 {
  const corners: Vec2[] = [
    ...doc.walls
      .filter((w) => w.levelId === levelId)
      .flatMap((w) => [w.a, w.b]),
    ...doc.rooms.filter((r) => r.levelId === levelId).flatMap((r) => r.polygon),
  ];
  let best: Vec2 | null = null;
  let bestDistance = radius;
  for (const c of corners) {
    const d = segmentLength(c, p);
    if (d <= bestDistance) {
      best = c;
      bestDistance = d;
    }
  }
  return best ? [best[0], best[1]] : [snapToGrid(p[0]), snapToGrid(p[1])];
}

/**
 * The rectangle a drag from `a` to `b` draws, as a room outline, or null when
 * it is too small for a room (under 1 m², or a side under 0.5 m).
 */
export function rectPolygon(a: Vec2, b: Vec2): Vec2[] | null {
  if (![...a, ...b].every(Number.isFinite)) return null;
  const x0 = Math.min(a[0], b[0]);
  const x1 = Math.max(a[0], b[0]);
  const z0 = Math.min(a[1], b[1]);
  const z1 = Math.max(a[1], b[1]);
  const w = x1 - x0;
  const d = z1 - z0;
  if (w < MIN_ROOM_SIDE || d < MIN_ROOM_SIDE) return null;
  if (w * d < LIMITS.roomMinArea) return null;
  return [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ];
}

/** The level's wall nearest to `p` within `maxDistance`, and where along it. */
export function nearestWall(
  doc: HomeLayoutDoc,
  levelId: string,
  p: Vec2,
  maxDistance: number,
): { wall: Wall; offset: number; distance: number } | null {
  let best: { wall: Wall; offset: number; distance: number } | null = null;
  for (const wall of doc.walls) {
    if (wall.levelId !== levelId) continue;
    const len = segmentLength(wall.a, wall.b);
    if (len < EPS) continue;
    const dx = (wall.b[0] - wall.a[0]) / len;
    const dz = (wall.b[1] - wall.a[1]) / len;
    const t = Math.min(
      len,
      Math.max(0, (p[0] - wall.a[0]) * dx + (p[1] - wall.a[1]) * dz),
    );
    const distance = segmentLength([wall.a[0] + dx * t, wall.a[1] + dz * t], p);
    if (distance <= maxDistance && (!best || distance < best.distance)) {
      best = { wall, offset: clean(t), distance: clean(distance) };
    }
  }
  return best;
}

/**
 * Where an opening of `width` centred at `centre` (meters from the wall's
 * `a` end) fits: inside the wall and clear of its other openings (`ignoreId`
 * is the one being moved), as close to the pointer as possible. Otherwise
 * NO_SPACE with the widest free stretch.
 */
export function fitOpening(
  wall: Wall,
  centre: number,
  width: number,
  ignoreId?: string,
): { offset: number } | { error: 'NO_SPACE'; free: number } {
  const len = segmentLength(wall.a, wall.b);
  const taken = wall.openings
    .filter((o) => o.id !== ignoreId)
    .map((o) => [o.offset, o.offset + o.width] as const)
    .sort((p, q) => p[0] - q[0]);
  const free: [number, number][] = [];
  let cursor = 0;
  for (const [from, to] of taken) {
    if (from > cursor) free.push([cursor, from]);
    cursor = Math.max(cursor, to);
  }
  if (len > cursor) free.push([cursor, len]);

  const wanted = centre - width / 2;
  let best: number | null = null;
  for (const [from, to] of free) {
    if (to - from + EPS < width) continue;
    const offset = Math.min(to - width, Math.max(from, wanted));
    if (best === null || Math.abs(offset - wanted) < Math.abs(best - wanted)) {
      best = offset;
    }
  }
  if (best === null) {
    const widest = Math.max(0, ...free.map(([from, to]) => to - from));
    return { error: 'NO_SPACE', free: Math.round(widest * 100) / 100 };
  }
  return { offset: clean(Math.max(0, best)) };
}

/** The corners of an item's footprint on the floor, or null if unknown. */
export function itemFootprint(item: Item): Vec2[] | null {
  if (!isCatalogId(item.catalogId)) return null;
  const { w, d } = CATALOG[item.catalogId];
  const r = (item.rotation * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const [px, , pz] = item.position;
  // Local +x turns to (cos θ, −sin θ), local +z (the front) to (sin θ, cos θ).
  return (
    [
      [-w / 2, -d / 2],
      [w / 2, -d / 2],
      [w / 2, d / 2],
      [-w / 2, d / 2],
    ] as Vec2[]
  ).map(([lx, lz]) => [
    clean(px + lx * c + lz * s),
    clean(pz - lx * s + lz * c),
  ]);
}

/**
 * What `item` would collide with on its level: other items whose footprints
 * overlap it (as validation warns: bounding boxes, flat rugs excepted) and
 * walls crossing it. Collisions are shown, never forbidden.
 */
export function itemCollisions(doc: HomeLayoutDoc, item: Item): string[] {
  if (!isCatalogId(item.catalogId)) return [];
  const entry = CATALOG[item.catalogId];
  const box = footprint(
    item.position[0],
    item.position[2],
    entry.w,
    entry.d,
    item.rotation,
  );
  const inner = {
    minX: box.minX + TOUCH,
    maxX: box.maxX - TOUCH,
    minZ: box.minZ + TOUCH,
    maxZ: box.maxZ - TOUCH,
  };
  const out: string[] = [];
  if (entry.h > 0.05) {
    for (const other of doc.items) {
      if (other.id === item.id || other.levelId !== item.levelId) continue;
      if (!isCatalogId(other.catalogId)) continue;
      const e = CATALOG[other.catalogId];
      if (e.h <= 0.05) continue;
      const b = footprint(
        other.position[0],
        other.position[2],
        e.w,
        e.d,
        other.rotation,
      );
      if (
        inner.minX < b.maxX &&
        b.minX < inner.maxX &&
        inner.minZ < b.maxZ &&
        b.minZ < inner.maxZ
      ) {
        out.push(other.id);
      }
    }
  }
  const corners: Vec2[] = [
    [inner.minX, inner.minZ],
    [inner.maxX, inner.minZ],
    [inner.maxX, inner.maxZ],
    [inner.minX, inner.maxZ],
  ];
  for (const wall of doc.walls) {
    if (wall.levelId !== item.levelId) continue;
    const len = segmentLength(wall.a, wall.b);
    if (len < EPS) continue;
    // The wall's two faces and its centre line.
    const nx = (-(wall.b[1] - wall.a[1]) / len) * (wall.thickness / 2);
    const nz = ((wall.b[0] - wall.a[0]) / len) * (wall.thickness / 2);
    const lines: [Vec2, Vec2][] = [-1, 0, 1].map((k) => [
      [wall.a[0] + nx * k, wall.a[1] + nz * k],
      [wall.b[0] + nx * k, wall.b[1] + nz * k],
    ]);
    const hit = lines.some(
      ([a, b]) =>
        pointInPolygon(a, corners) ||
        pointInPolygon(b, corners) ||
        corners.some((c, i) =>
          segmentsIntersect(a, b, c, corners[(i + 1) % corners.length]),
        ),
    );
    if (hit) out.push(wall.id);
  }
  return out;
}

/** Something the editor can select and delete. */
export type EntityRef =
  | { kind: 'level'; id: string }
  | { kind: 'room'; id: string; withWalls?: boolean }
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; wallId: string; id: string }
  | { kind: 'item'; id: string }
  | { kind: 'device'; id: string };

/**
 * The ops that delete `ref`: one op, or for a level everything on it first
 * (devices, furniture, rooms, walls), then the level. [] when there is
 * nothing to delete, including the home's last level.
 */
export function removeOps(doc: HomeLayoutDoc, ref: EntityRef): LayoutOp[] {
  switch (ref.kind) {
    case 'item':
      return doc.items.some((i) => i.id === ref.id)
        ? [{ op: 'item.remove', id: ref.id }]
        : [];
    case 'device':
      return doc.devices.some((d) => d.deviceId === ref.id)
        ? [{ op: 'device.unplace', deviceId: ref.id }]
        : [];
    case 'wall':
      return doc.walls.some((w) => w.id === ref.id)
        ? [{ op: 'wall.remove', id: ref.id }]
        : [];
    case 'opening':
      return doc.walls.some(
        (w) => w.id === ref.wallId && w.openings.some((o) => o.id === ref.id),
      )
        ? [{ op: 'opening.remove', wallId: ref.wallId, id: ref.id }]
        : [];
    case 'room':
      return doc.rooms.some((r) => r.id === ref.id)
        ? [
            {
              op: 'room.remove',
              id: ref.id,
              ...(ref.withWalls ? { withWalls: true } : {}),
            },
          ]
        : [];
    case 'level': {
      if (doc.levels.length <= 1 || !doc.levels.some((l) => l.id === ref.id)) {
        return [];
      }
      const on = <T extends { levelId: string }>(list: T[]) =>
        list.filter((x) => x.levelId === ref.id);
      return [
        ...on(doc.devices).map((d): LayoutOp => ({
          op: 'device.unplace',
          deviceId: d.deviceId,
        })),
        ...on(doc.items).map((i): LayoutOp => ({
          op: 'item.remove',
          id: i.id,
        })),
        ...on(doc.rooms).map((r): LayoutOp => ({
          op: 'room.remove',
          id: r.id,
        })),
        ...on(doc.walls).map((w): LayoutOp => ({
          op: 'wall.remove',
          id: w.id,
        })),
        { op: 'level.remove', id: ref.id },
      ];
    }
    default:
      return [];
  }
}

/** A copy of an item half a metre aside, with a fresh id; null if unknown. */
export function duplicateItemOp(
  doc: HomeLayoutDoc,
  itemId: string,
): LayoutOp | null {
  const item = doc.items.find((i) => i.id === itemId);
  if (!item) return null;
  const [x, y, z] = item.position;
  return {
    op: 'item.add',
    item: {
      ...item,
      id: freshId(doc, 'i'),
      position: [snapToGrid(x + 0.5), y, snapToGrid(z + 0.5)],
    },
  };
}

/** A new level on top of the highest one; null once at the limit. */
export function addLevelOp(doc: HomeLayoutDoc, name: string): LayoutOp | null {
  if (doc.levels.length >= LIMITS.levels) return null;
  const top = doc.levels.reduce(
    (a, b) => (b.elevation > a.elevation ? b : a),
    doc.levels[0],
  );
  const height = top?.height ?? DEFAULT_LEVEL_HEIGHT;
  return {
    op: 'level.add',
    level: {
      id: freshId(doc, 'l'),
      name,
      elevation: clean((top?.elevation ?? 0) + height),
      height,
    },
  };
}

/** The walls a room would take with it (its own, not shared ones). */
export function ownWalls(doc: HomeLayoutDoc, room: Room): string[] {
  const level = doc.walls.filter((w) => w.levelId === room.levelId);
  const shared = new Set(
    doc.rooms
      .filter((r) => r.id !== room.id && r.levelId === room.levelId)
      .flatMap((r) => wallsAlongRoom(r, level)),
  );
  return wallsAlongRoom(room, level).filter((id) => !shared.has(id));
}
