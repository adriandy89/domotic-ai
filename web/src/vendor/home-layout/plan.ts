import {
  centroid,
  pointInPolygon,
  polygonArea,
  polygonBounds,
} from './geometry';
import type { HomeLayoutDoc, OpeningKind, RoomKind, Vec2 } from './types';

/**
 * The top view of a level as plain shapes in meters: what the web's derived
 * plan and the home display draw (moved from web/src/lib/home3d/plan-shapes.ts).
 */

/** Space (m) around the home in the derived plan. */
export const PLAN_MARGIN = 0.6;
/** The plan is never taller than wide, nor more than this much wider. */
const MIN_ASPECT = 1;
const MAX_ASPECT = 2.5;
/** What an empty level shows (8 × 8 m). */
const EMPTY = { minX: -4, maxX: 4, minZ: -4, maxZ: 4 };
/** Steps of the search for a label point inside an odd-shaped room. */
const LABEL_GRID = 12;

export interface PlanRoom {
  id: string;
  name: string;
  kind: RoomKind;
  points: Vec2[];
  /** m² */
  area: number;
  /** Where its name goes: inside the room, near its middle. */
  label: Vec2;
}

export interface PlanWall {
  id: string;
  /** The solid stretches between its openings, as quads. */
  pieces: Vec2[][];
}

export interface PlanOpening {
  id: string;
  wallId: string;
  kind: OpeningKind;
  /** Its edges on the wall's centre line. */
  a: Vec2;
  b: Vec2;
  thickness: number;
  /**
   * A door's quarter circle: the leaf turns on `hinge` from `closed` (in the
   * wall) to `open`, a `radius` (its width) long; `sweep` is the SVG arc
   * flag from closed to open.
   */
  swing?: {
    hinge: Vec2;
    closed: Vec2;
    open: Vec2;
    radius: number;
    sweep: 0 | 1;
  };
}

export interface PlanShapes {
  viewBox: { x: number; y: number; width: number; height: number };
  rooms: PlanRoom[];
  walls: PlanWall[];
  openings: PlanOpening[];
  devices: { deviceId: string; at: Vec2 }[];
}

/** A point inside the polygon near its centroid (for L or U shapes). */
function labelPoint(poly: Vec2[]): Vec2 {
  const c = centroid(poly);
  if (pointInPolygon(c, poly)) return c;
  const b = polygonBounds(poly);
  let best: Vec2 | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i <= LABEL_GRID; i++) {
    for (let j = 0; j <= LABEL_GRID; j++) {
      const p: Vec2 = [
        b.minX + ((b.maxX - b.minX) * (i + 0.5)) / (LABEL_GRID + 1),
        b.minZ + ((b.maxZ - b.minZ) * (j + 0.5)) / (LABEL_GRID + 1),
      ];
      const d = Math.hypot(p[0] - c[0], p[1] - c[1]);
      if (d < bestDistance && pointInPolygon(p, poly)) {
        best = p;
        bestDistance = d;
      }
    }
  }
  return best ?? poly[0];
}

/** The stretches of [0, length] that no opening takes. */
function solidSpans(
  length: number,
  openings: readonly { offset: number; width: number }[],
): [number, number][] {
  const spans: [number, number][] = [];
  let cursor = 0;
  for (const o of [...openings].sort((p, q) => p.offset - q.offset)) {
    const from = Math.max(0, Math.min(o.offset, length));
    if (from > cursor + 1e-6) spans.push([cursor, from]);
    cursor = Math.max(cursor, Math.min(o.offset + o.width, length));
  }
  if (cursor < length - 1e-6) spans.push([cursor, length]);
  return spans;
}

/**
 * The top view of one level of a layout, in meters (x right, z down, like
 * the SVG): its frame, the rooms with their labels, the walls cut at their
 * doors and windows, the door swings and the devices placed on it.
 */
export function planShapes(doc: HomeLayoutDoc, levelId: string): PlanShapes {
  const rooms = doc.rooms
    .filter((r) => r.levelId === levelId)
    .map((r): PlanRoom => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      points: r.polygon,
      area: polygonArea(r.polygon),
      label: labelPoint(r.polygon),
    }));

  const walls: PlanWall[] = [];
  const openings: PlanOpening[] = [];
  const extent: Vec2[] = rooms.flatMap((r) => r.points);
  for (const wall of doc.walls) {
    if (wall.levelId !== levelId) continue;
    const dx = wall.b[0] - wall.a[0];
    const dz = wall.b[1] - wall.a[1];
    const length = Math.hypot(dx, dz);
    if (length === 0) continue;
    const [ux, uz] = [dx / length, dz / length];
    // The side a door swings to (the 3D view's open doors do the same).
    const [nx, nz] = [-uz, ux];
    const half = wall.thickness / 2;
    const at = (along: number, side = 0): Vec2 => [
      wall.a[0] + ux * along + nx * side,
      wall.a[1] + uz * along + nz * side,
    ];
    const pieces = solidSpans(length, wall.openings).map(([from, to]) => {
      // A wall's own ends reach out half its thickness, filling the corner
      // where it meets the next wall; an opening's edges stay where they are.
      const start = from <= 1e-6 ? from - half : from;
      const end = to >= length - 1e-6 ? to + half : to;
      return [at(start, -half), at(end, -half), at(end, half), at(start, half)];
    });
    walls.push({ id: wall.id, pieces });
    extent.push(...pieces.flat());

    for (const o of wall.openings) {
      const from = Math.max(0, o.offset);
      const to = Math.min(length, o.offset + o.width);
      if (to <= from) continue;
      const opening: PlanOpening = {
        id: o.id,
        wallId: wall.id,
        kind: o.kind,
        a: at(from),
        b: at(to),
        thickness: wall.thickness,
      };
      if (o.kind === 'door') {
        const right = o.hinge === 'right';
        const hinge = at(right ? to : from);
        const closed = at(right ? from : to);
        const open = at(right ? to : from, to - from);
        // From the closed leaf to the open one: clockwise on screen (z
        // down) when the turn is positive.
        const cross =
          (closed[0] - hinge[0]) * (open[1] - hinge[1]) -
          (closed[1] - hinge[1]) * (open[0] - hinge[0]);
        opening.swing = {
          hinge,
          closed,
          open,
          radius: to - from,
          sweep: cross > 0 ? 1 : 0,
        };
        extent.push(open);
      }
      openings.push(opening);
    }
  }

  const b = extent.length ? polygonBounds(extent) : EMPTY;
  let x = b.minX - PLAN_MARGIN;
  let y = b.minZ - PLAN_MARGIN;
  let width = b.maxX - b.minX + 2 * PLAN_MARGIN;
  let height = b.maxZ - b.minZ + 2 * PLAN_MARGIN;
  // Widen (or heighten) evenly so the plan keeps a usable shape.
  if (width / height < MIN_ASPECT) {
    x -= (height * MIN_ASPECT - width) / 2;
    width = height * MIN_ASPECT;
  } else if (width / height > MAX_ASPECT) {
    y -= (width / MAX_ASPECT - height) / 2;
    height = width / MAX_ASPECT;
  }

  return {
    viewBox: { x, y, width, height },
    rooms,
    walls,
    openings,
    devices: doc.devices
      .filter((p) => p.levelId === levelId)
      .map((p) => ({
        deviceId: p.deviceId,
        at: [p.position[0], p.position[2]],
      })),
  };
}
