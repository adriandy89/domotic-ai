import { CATALOG, isCatalogId } from './catalog';
import type { CatalogEntry } from './catalog';
import { freshId, itemCollisions, itemFootprint } from './edit';
import { EPS, centroid, pointInPolygon, polygonBounds } from './geometry';
import type { HomeLayoutDoc, Item, Room, Vec2, Wall } from './types';

/**
 * The furniture solver: where a piece goes in a room ("against the west
 * wall", "in the north-east corner", "facing the TV"), honouring doors and
 * their swing, windows, other furniture and the piece's front clearance.
 * The design assistant says what it wants; this works out the metres, or
 * says why it cannot (NO_SPACE with the free length).
 *
 * Compass: north is −z, south +z, east +x, west −x.
 */

export const SIDES = ['n', 'e', 's', 'w'] as const;
export type Side = (typeof SIDES)[number];
export const isSide = (v: unknown): v is Side =>
  typeof v === 'string' && (SIDES as readonly string[]).includes(v);

export const SIDE_NAMES: Record<Side, string> = {
  n: 'north',
  e: 'east',
  s: 'south',
  w: 'west',
};

/** Overlap thinner than this is touching, not colliding. */
const TOUCH = 0.01;
/** A flat piece (rug) never blocks anything. */
const FLAT = 0.05;

const clean = (v: number): number => Math.round(v * 1000) / 1000 + 0;
const metres = (v: number): number => Math.round(v * 100) / 100 + 0;

/** One straight side of a room's outline, seen from inside the room. */
export interface RoomEdge {
  a: Vec2;
  b: Vec2;
  length: number;
  /** Unit vector from `a` to `b`. */
  u: Vec2;
  /** Unit normal pointing into the room. */
  inward: Vec2;
  /** The compass side the edge faces outwards. */
  side: Side;
  /** Walls of the level lying along the edge. */
  walls: Wall[];
}

const sub = (p: Vec2, q: Vec2): Vec2 => [p[0] - q[0], p[1] - q[1]];
const dot = (p: Vec2, q: Vec2): number => p[0] * q[0] + p[1] * q[1];

/** How long `wall` runs along the line of an edge (0 when off it). */
function overlapAlong(wall: Wall, a: Vec2, u: Vec2, length: number): number {
  const n: Vec2 = [-u[1], u[0]];
  if (Math.abs(dot(sub(wall.a, a), n)) > 1e-3) return 0;
  if (Math.abs(dot(sub(wall.b, a), n)) > 1e-3) return 0;
  const ta = dot(sub(wall.a, a), u);
  const tb = dot(sub(wall.b, a), u);
  return Math.min(length, Math.max(ta, tb)) - Math.max(0, Math.min(ta, tb));
}

/** The sides of a room, each with the walls along it. */
export function roomEdges(doc: HomeLayoutDoc, room: Room): RoomEdge[] {
  const out: RoomEdge[] = [];
  const poly = room.polygon;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < EPS) continue;
    const u: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let inward: Vec2 = [-u[1], u[0]];
    const probe: Vec2 = [mid[0] + inward[0] * 0.05, mid[1] + inward[1] * 0.05];
    if (!pointInPolygon(probe, poly)) inward = [u[1], -u[0]];
    const [ox, oz] = [-inward[0], -inward[1]];
    const side: Side =
      Math.abs(ox) >= Math.abs(oz) ? (ox > 0 ? 'e' : 'w') : oz > 0 ? 's' : 'n';
    const walls = doc.walls.filter(
      (w) => w.levelId === room.levelId && overlapAlong(w, a, u, length) > EPS,
    );
    out.push({ a, b, length, u, inward, side, walls });
  }
  return out;
}

/** Where along `edge` (from its `a`) another room's edge lies against it. */
export function sharedSpan(
  edge: RoomEdge,
  other: RoomEdge,
): [number, number] | null {
  // Opposite sides on the same line.
  if (Math.abs(edge.u[0] + other.u[0]) > 1e-6) return null;
  if (Math.abs(edge.u[1] + other.u[1]) > 1e-6) return null;
  const n: Vec2 = [-edge.u[1], edge.u[0]];
  const off = (p: Vec2) =>
    (p[0] - edge.a[0]) * n[0] + (p[1] - edge.a[1]) * n[1];
  if (Math.abs(off(other.a)) > 1e-3 || Math.abs(off(other.b)) > 1e-3) {
    return null;
  }
  const t = (p: Vec2) =>
    (p[0] - edge.a[0]) * edge.u[0] + (p[1] - edge.a[1]) * edge.u[1];
  const lo = Math.max(0, Math.min(t(other.a), t(other.b)));
  const hi = Math.min(edge.length, Math.max(t(other.a), t(other.b)));
  return hi - lo > EPS ? [lo, hi] : null;
}

/** Half the thickest wall along an edge: where its inner face is. */
const insetOf = (edge: RoomEdge): number =>
  Math.max(0, ...edge.walls.map((w) => w.thickness / 2));

/** The four corners of a wall as a thin box. */
function wallBox(w: Wall): Vec2[] {
  const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
  const nx = (-(w.b[1] - w.a[1]) / len) * (w.thickness / 2);
  const nz = ((w.b[0] - w.a[0]) / len) * (w.thickness / 2);
  return [
    [w.a[0] + nx, w.a[1] + nz],
    [w.b[0] + nx, w.b[1] + nz],
    [w.b[0] - nx, w.b[1] - nz],
    [w.a[0] - nx, w.a[1] - nz],
  ];
}

/** Where along a wall an opening is, as the points of its two ends. */
function openingEnds(w: Wall, offset: number, width: number): [Vec2, Vec2] {
  const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
  const ux = (w.b[0] - w.a[0]) / len;
  const uz = (w.b[1] - w.a[1]) / len;
  return [
    [w.a[0] + ux * offset, w.a[1] + uz * offset],
    [w.a[0] + ux * (offset + width), w.a[1] + uz * (offset + width)],
  ];
}

/**
 * The floor a door of the room needs free to open and walk through: a
 * square as wide as the door, on the room's side of it.
 */
export function doorZones(doc: HomeLayoutDoc, room: Room): Vec2[][] {
  const zones: Vec2[][] = [];
  for (const edge of roomEdges(doc, room)) {
    for (const w of edge.walls) {
      for (const o of w.openings) {
        if (o.kind === 'window') continue;
        const [p, q] = openingEnds(w, o.offset, o.width);
        const reach = o.width + w.thickness / 2;
        const [ix, iz] = edge.inward;
        zones.push([
          p,
          q,
          [q[0] + ix * reach, q[1] + iz * reach],
          [p[0] + ix * reach, p[1] + iz * reach],
        ]);
      }
    }
  }
  return zones;
}

/** What a piece of furniture against an edge must keep clear of. */
interface Strip {
  depth: number;
  height: number;
  clearance: number;
  ignoreItemId?: string;
}

/**
 * The stretches of an edge (as [from, to] metres from its `a` end) where a
 * piece `depth` deep (plus its front clearance) can stand with its back to
 * the wall: clear of doors and their swing, of windows lower than the
 * piece, of other furniture and of walls meeting the edge.
 */
export function freeSpans(
  doc: HomeLayoutDoc,
  room: Room,
  edge: RoomEdge,
  strip: Strip,
): [number, number][] {
  const inset = insetOf(edge);
  const s0 = inset + TOUCH;
  const s1 = inset + strip.depth + strip.clearance - TOUCH;
  const blocked: [number, number][] = [];
  const local = (p: Vec2): Vec2 => [
    dot(sub(p, edge.a), edge.u),
    dot(sub(p, edge.a), edge.inward),
  ];
  const block = (corners: Vec2[]) => {
    const pts = corners.map(local);
    const smin = Math.min(...pts.map((p) => p[1]));
    const smax = Math.max(...pts.map((p) => p[1]));
    if (smax <= s0 || smin >= s1) return;
    blocked.push([
      Math.min(...pts.map((p) => p[0])),
      Math.max(...pts.map((p) => p[0])),
    ]);
  };

  // Openings in the edge itself.
  for (const w of edge.walls) {
    for (const o of w.openings) {
      if (o.kind === 'window' && strip.height <= o.sill + TOUCH) continue;
      const [p, q] = openingEnds(w, o.offset, o.width);
      const tp = local(p)[0];
      const tq = local(q)[0];
      blocked.push([Math.min(tp, tq), Math.max(tp, tq)]);
    }
  }
  for (const zone of doorZones(doc, room)) block(zone);
  for (const item of doc.items) {
    if (item.levelId !== room.levelId || item.id === strip.ignoreItemId) {
      continue;
    }
    if (!isCatalogId(item.catalogId) || CATALOG[item.catalogId].h <= FLAT) {
      continue;
    }
    const corners = itemFootprint(item);
    if (corners) block(corners);
  }
  const own = new Set(edge.walls.map((w) => w.id));
  for (const w of doc.walls) {
    if (w.levelId === room.levelId && !own.has(w.id)) block(wallBox(w));
  }

  blocked.sort((p, q) => p[0] - q[0]);
  const free: [number, number][] = [];
  let cursor = 0;
  for (const [from, to] of blocked) {
    if (from > cursor + EPS) free.push([cursor, Math.min(from, edge.length)]);
    cursor = Math.max(cursor, to);
    if (cursor >= edge.length) break;
  }
  if (edge.length > cursor + EPS) free.push([cursor, edge.length]);
  return free
    .map(([p, q]): [number, number] => [clean(p), clean(q)])
    .filter(([p, q]) => q - p > EPS);
}

/** The longest free stretch of each compass side for a typical piece. */
export function freeWallLengths(
  doc: HomeLayoutDoc,
  room: Room,
): Record<Side, number> {
  const out: Record<Side, number> = { n: 0, e: 0, s: 0, w: 0 };
  for (const edge of roomEdges(doc, room)) {
    for (const [p, q] of freeSpans(doc, room, edge, {
      depth: 0.6,
      height: 1,
      clearance: 0,
    })) {
      out[edge.side] = Math.max(out[edge.side], metres(q - p));
    }
  }
  return out;
}

export type Anchor =
  | { kind: 'wall'; side: Side }
  | { kind: 'center' }
  | { kind: 'corner'; corner: 'ne' | 'nw' | 'se' | 'sw' }
  | { kind: 'facing'; itemId: string };

/** `wall:w`, `center`, `corner:ne`, `facing:i3` → an anchor; else null. */
export function parseAnchor(text: string): Anchor | null {
  const [head, arg] = text.trim().split(':');
  if (head === 'center' && arg === undefined) return { kind: 'center' };
  if (head === 'wall' && isSide(arg)) return { kind: 'wall', side: arg };
  if (head === 'corner' && ['ne', 'nw', 'se', 'sw'].includes(arg ?? '')) {
    return { kind: 'corner', corner: arg as 'ne' | 'nw' | 'se' | 'sw' };
  }
  if (head === 'facing' && arg && /^[a-z0-9_-]{1,40}$/.test(arg)) {
    return { kind: 'facing', itemId: arg };
  }
  return null;
}

export type PlaceResult =
  | { ok: true; item: Item }
  | { ok: false; code: string; message: string; free?: number };

/** The rotation that turns a piece's front (+z) towards `dir`. */
const facing = (dir: Vec2): number =>
  (Math.round((Math.atan2(dir[0], dir[1]) * 180) / Math.PI) + 360) % 360;

const aabbOverlap = (p: Vec2[], q: Vec2[]): boolean => {
  const bp = polygonBounds(p);
  const bq = polygonBounds(q);
  return (
    bp.minX < bq.maxX - TOUCH &&
    bq.minX < bp.maxX - TOUCH &&
    bp.minZ < bq.maxZ - TOUCH &&
    bq.minZ < bp.maxZ - TOUCH
  );
};

/**
 * Whether a piece may stand there: inside the room, touching no wall and
 * no other piece, and (unless flat) out of the doors' way.
 */
function fits(
  doc: HomeLayoutDoc,
  room: Room,
  item: Item,
  entry: CatalogEntry,
): boolean {
  const corners = itemFootprint(item);
  if (!corners) return false;
  if (!corners.every((c) => pointInPolygon(c, room.polygon))) return false;
  if (itemCollisions(doc, item).length > 0) return false;
  if (entry.h > FLAT) {
    for (const zone of doorZones(doc, room)) {
      if (aabbOverlap(corners, zone)) return false;
    }
  }
  return true;
}

/**
 * Where a new piece of the catalog goes in a room, by anchor. The piece
 * gets a fresh id and never collides; when there is no room for it the
 * answer says how much space there is.
 */
export function placeAgainst(
  doc: HomeLayoutDoc,
  roomId: string,
  catalogId: string,
  anchor: Anchor,
): PlaceResult {
  const room = doc.rooms.find((r) => r.id === roomId);
  if (!room) {
    return { ok: false, code: 'NOT_FOUND', message: `No room "${roomId}"` };
  }
  if (!isCatalogId(catalogId)) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: `No catalog piece "${catalogId}"`,
    };
  }
  const entry = CATALOG[catalogId];
  const id = freshId(doc, 'i');
  const make = (p: Vec2, rotation: number): Item => ({
    id,
    levelId: room.levelId,
    catalogId,
    position: [clean(p[0]), 0, clean(p[1])],
    rotation,
  });
  const tryAt = (p: Vec2, rotation: number): Item | null => {
    const item = make(p, rotation);
    return fits(doc, room, item, entry) ? item : null;
  };
  const noSpace = (message: string, free?: number): PlaceResult => ({
    ok: false,
    code: 'NO_SPACE',
    message,
    ...(free !== undefined ? { free } : {}),
  });

  switch (anchor.kind) {
    case 'wall': {
      let widest = 0;
      const edges = roomEdges(doc, room)
        .filter((e) => e.side === anchor.side)
        .sort((p, q) => q.length - p.length);
      for (const edge of edges) {
        const spans = freeSpans(doc, room, edge, {
          depth: entry.d,
          height: entry.h,
          clearance: entry.clearanceFront,
        }).sort((p, q) => q[1] - q[0] - (p[1] - p[0]));
        for (const [from, to] of spans) {
          widest = Math.max(widest, to - from);
          if (to - from + EPS < entry.w) continue;
          const t = [(from + to) / 2, from + entry.w / 2, to - entry.w / 2];
          const out = insetOf(edge) + entry.d / 2;
          for (const at of t) {
            const p: Vec2 = [
              edge.a[0] + edge.u[0] * at + edge.inward[0] * out,
              edge.a[1] + edge.u[1] * at + edge.inward[1] * out,
            ];
            const item = tryAt(p, facing(edge.inward));
            if (item) return { ok: true, item };
          }
        }
      }
      if (!edges.length) {
        return noSpace(
          `"${room.name}" has no ${SIDE_NAMES[anchor.side]} wall`,
          0,
        );
      }
      return noSpace(
        `${metres(widest)} m free on the ${SIDE_NAMES[anchor.side]} wall of "${room.name}", ${catalogId} needs ${entry.w} m`,
        metres(widest),
      );
    }
    case 'corner': {
      const [ns, ew] = anchor.corner.split('') as [Side, Side];
      const bounds = polygonBounds(room.polygon);
      const corner: Vec2 = [
        ew === 'e' ? bounds.maxX : bounds.minX,
        ns === 'n' ? bounds.minZ : bounds.maxZ,
      ];
      for (const side of [ns, ew]) {
        for (const edge of roomEdges(doc, room).filter(
          (e) => e.side === side,
        )) {
          const spans = freeSpans(doc, room, edge, {
            depth: entry.d,
            height: entry.h,
            clearance: entry.clearanceFront,
          });
          // The end of a free stretch nearest the corner.
          const ends = spans
            .flatMap(([from, to]) =>
              to - from + EPS < entry.w
                ? []
                : [from + entry.w / 2, to - entry.w / 2],
            )
            .map((t) => {
              const p: Vec2 = [
                edge.a[0] + edge.u[0] * t,
                edge.a[1] + edge.u[1] * t,
              ];
              return { t, d: Math.hypot(p[0] - corner[0], p[1] - corner[1]) };
            })
            .sort((p, q) => p.d - q.d);
          const out = insetOf(edge) + entry.d / 2;
          for (const { t } of ends) {
            const p: Vec2 = [
              edge.a[0] + edge.u[0] * t + edge.inward[0] * out,
              edge.a[1] + edge.u[1] * t + edge.inward[1] * out,
            ];
            const item = tryAt(p, facing(edge.inward));
            if (item) return { ok: true, item };
          }
        }
      }
      return noSpace(
        `No room for ${catalogId} (${entry.w} × ${entry.d} m) in the ${anchor.corner} corner of "${room.name}"`,
      );
    }
    case 'center': {
      const c = centroid(room.polygon);
      const step = 0.25;
      for (let ring = 0; ring <= 12; ring++) {
        for (let i = -ring; i <= ring; i++) {
          for (let j = -ring; j <= ring; j++) {
            if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
            const p: Vec2 = [c[0] + i * step, c[1] + j * step];
            const item = tryAt(p, 0) ?? tryAt(p, 90);
            if (item) return { ok: true, item };
          }
        }
      }
      return noSpace(
        `No free ${entry.w} × ${entry.d} m spot near the middle of "${room.name}"`,
      );
    }
    case 'facing': {
      const target = doc.items.find((i) => i.id === anchor.itemId);
      if (!target || target.levelId !== room.levelId) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          message: `No item "${anchor.itemId}" on this level`,
        };
      }
      const t = isCatalogId(target.catalogId)
        ? CATALOG[target.catalogId]
        : null;
      const rad = (target.rotation * Math.PI) / 180;
      const front: Vec2 = [Math.sin(rad), Math.cos(rad)];
      // A comfortable 1.5 m between the two fronts (a sofa and its TV),
      // closer in a small room, never under 0.8 m or the pieces' clearance.
      const least = Math.max(0.8, t?.clearanceFront ?? 0, entry.clearanceFront);
      const base = (t?.d ?? 0) / 2 + entry.d / 2;
      const gaps = [1.5, 1.75, 2, 1.25, 1, 2.5, least].filter(
        (g) => g >= least,
      );
      for (const gap of gaps) {
        const dist = base + gap;
        const p: Vec2 = [
          target.position[0] + front[0] * dist,
          target.position[2] + front[1] * dist,
        ];
        const item = tryAt(p, (target.rotation + 180) % 360);
        if (item) return { ok: true, item };
      }
      return noSpace(
        `No room for ${catalogId} in front of ${target.catalogId} "${target.id}"`,
      );
    }
    default:
      return { ok: false, code: 'INVALID_ANCHOR', message: 'Unknown anchor' };
  }
}
