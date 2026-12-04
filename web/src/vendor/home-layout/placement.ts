import { pointInPolygon, polygonBounds } from './geometry';
import type { Bounds } from './geometry';
import { DEVICE_KINDS } from './types';
import type { DeviceKind, HomeLayoutDoc, Mount, Vec2 } from './types';

/** Gap between a ceiling device and the ceiling, in meters. */
const CEILING_GAP = 0.05;

/** Where each kind of device usually sits (height above the floor). */
const MOUNTS: Record<DeviceKind, { mount: Mount; height: number | 'ceiling' }> =
  {
    light: { mount: 'ceiling', height: 'ceiling' },
    smoke: { mount: 'ceiling', height: 'ceiling' },
    switch: { mount: 'wall', height: 1.1 },
    contact: { mount: 'wall', height: 2.0 },
    motion: { mount: 'wall', height: 2.2 },
    thermostat: { mount: 'wall', height: 1.5 },
    ac: { mount: 'wall', height: 2.2 },
    plug: { mount: 'wall', height: 0.3 },
    media: { mount: 'surface', height: 0.5 },
    other: { mount: 'surface', height: 0.8 },
  };

const isDeviceKind = (v: unknown): v is DeviceKind =>
  typeof v === 'string' && (DEVICE_KINDS as readonly string[]).includes(v);

/**
 * The default mount and height of a kind of device on a level of the given
 * height. Unknown kinds sit on a surface; nothing goes above the ceiling.
 */
export function mountFor(
  kind: unknown,
  levelHeight: number,
): { mount: Mount; height: number } {
  const m = MOUNTS[isDeviceKind(kind) ? kind : 'other'];
  const top = levelHeight - CEILING_GAP;
  const height = m.height === 'ceiling' ? top : Math.min(m.height, top);
  return { mount: m.mount, height: Math.round(height * 1000) / 1000 };
}

/** The footprint of a level's rooms, or null when it has none. */
export function layoutBounds(
  doc: HomeLayoutDoc,
  levelId: string,
): Bounds | null {
  const points = doc.rooms
    .filter((r) => r.levelId === levelId)
    .flatMap((r) => r.polygon);
  return points.length ? polygonBounds(points) : null;
}

/**
 * Where a device placed on the 2D plan (x/y in % of the plan, 0-100) goes on
 * a footprint. Out-of-range percentages are clamped; non-numbers give null.
 */
export function projectPlanPlacement(
  plan: { x: unknown; y: unknown },
  bounds: Bounds,
): Vec2 | null {
  const { x, y } = plan;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const fx = Math.min(100, Math.max(0, x)) / 100;
  const fy = Math.min(100, Math.max(0, y)) / 100;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return [
    r(bounds.minX + fx * (bounds.maxX - bounds.minX)),
    r(bounds.minZ + fy * (bounds.maxZ - bounds.minZ)),
  ];
}

/**
 * The room of a level a point lies in (borders included), or null. A point
 * on a wall two rooms share belongs to the one with the smaller id, so the
 * answer never depends on the order of the rooms.
 */
export function roomAt(
  doc: HomeLayoutDoc,
  levelId: string,
  point: Vec2,
): string | null {
  const hits = doc.rooms
    .filter((r) => r.levelId === levelId && pointInPolygon(point, r.polygon))
    .map((r) => r.id)
    .sort();
  return hits[0] ?? null;
}

/**
 * The room of every placed device: the one its position falls in, on its
 * own level (`roomAt`), or null outside every room.
 */
export function deviceRooms(doc: HomeLayoutDoc): Map<string, string | null> {
  return new Map(
    doc.devices.map((p) => [
      p.deviceId,
      roomAt(doc, p.levelId, [p.position[0], p.position[2]]),
    ]),
  );
}
