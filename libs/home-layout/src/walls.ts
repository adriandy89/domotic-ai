import { EPS } from './geometry';
import type { Room, Vec2, Wall } from './types';

/**
 * A solid piece of a wall, in the wall's own frame: `from`/`to` are distances
 * along the wall from its `a` end, `bottom`/`top` heights above the floor.
 * The renderer draws one box per piece, so doors and windows need no CSG.
 */
export interface WallPiece {
  from: number;
  to: number;
  bottom: number;
  top: number;
}

const round = (v: number): number => {
  const r = Math.round(v * 1e6) / 1e6;
  return r === 0 ? 0 : r; // no -0
};

/**
 * The solid pieces of a wall of the given height around its openings: the
 * stretches between openings, the lintel above each one and, for windows, the
 * part below the sill. No zero-size pieces.
 */
export function wallSegments(wall: Wall, height: number): WallPiece[] {
  const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
  const openings = [...wall.openings].sort((p, q) => p.offset - q.offset);
  const pieces: WallPiece[] = [];
  let cursor = 0;
  for (const o of openings) {
    const from = Math.max(o.offset, cursor);
    const to = Math.min(o.offset + o.width, length);
    if (from > cursor + EPS) {
      pieces.push({
        from: round(cursor),
        to: round(from),
        bottom: 0,
        top: height,
      });
    }
    if (to > from + EPS) {
      const head = o.sill + o.height;
      if (head < height - EPS) {
        pieces.push({
          from: round(from),
          to: round(to),
          bottom: round(head),
          top: height,
        });
      }
      if (o.sill > EPS) {
        pieces.push({
          from: round(from),
          to: round(to),
          bottom: 0,
          top: round(o.sill),
        });
      }
    }
    cursor = Math.max(cursor, to);
  }
  if (cursor < length - EPS) {
    pieces.push({
      from: round(cursor),
      to: round(length),
      bottom: 0,
      top: height,
    });
  }
  return pieces;
}

/** Cut every piece down to `maxHeight` (cutaway walls); drop what is above. */
export function clipWallPieces(
  pieces: WallPiece[],
  maxHeight: number,
): WallPiece[] {
  return pieces
    .filter((p) => p.bottom < maxHeight - EPS)
    .map((p) => ({ ...p, top: Math.min(p.top, maxHeight) }));
}

export interface WallThickness {
  /** Between two rooms. */
  interior: number;
  /** On the outline of the home. */
  exterior: number;
}

interface Line {
  levelId: string;
  /** Unit direction, canonical sign. */
  d: Vec2;
  /** Unit normal. */
  n: Vec2;
  /** Signed distance of the line from the origin. */
  c: number;
  spans: { from: number; to: number; room: string }[];
}

/** The line an edge lies on, with a canonical direction so twins match. */
function lineOf(a: Vec2, b: Vec2): { d: Vec2; n: Vec2; c: number } | null {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < EPS) return null;
  let dx = (b[0] - a[0]) / len;
  let dz = (b[1] - a[1]) / len;
  if (dx < -EPS || (Math.abs(dx) < EPS && dz < 0)) {
    dx = -dx;
    dz = -dz;
  }
  dx = round(dx);
  dz = round(dz);
  const n: Vec2 = [round(-dz), dx];
  return { d: [dx, dz], n, c: round(n[0] * a[0] + n[1] * a[1]) };
}

const along = (d: Vec2, p: Vec2): number => d[0] * p[0] + d[1] * p[1];

const pointAt = (line: { d: Vec2; n: Vec2; c: number }, t: number): Vec2 => [
  round(line.d[0] * t + line.n[0] * line.c),
  round(line.d[1] * t + line.n[1] * line.c),
];

/**
 * The walls of a set of rooms: one per stretch of room outline. A stretch two
 * rooms share becomes a single interior wall; one on the home's outline an
 * exterior wall; consecutive collinear stretches of the same kind join into
 * one wall. Levels never mix. Openings start empty. Deterministic: the same
 * rooms always give the same walls and ids (`${idPrefix}1`, `…2`…).
 */
export function mergeRoomWalls(
  rooms: Room[],
  thickness: WallThickness,
  idPrefix = 'w',
): Wall[] {
  const lines = new Map<string, Line>();
  for (const r of rooms) {
    const poly = r.polygon;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const line = lineOf(a, b);
      if (!line) continue;
      const key = `${r.levelId}|${line.d[0]},${line.d[1]}|${line.c}`;
      let entry = lines.get(key);
      if (!entry) {
        entry = { levelId: r.levelId, ...line, spans: [] };
        lines.set(key, entry);
      }
      const ta = along(line.d, a);
      const tb = along(line.d, b);
      entry.spans.push({
        from: Math.min(ta, tb),
        to: Math.max(ta, tb),
        room: r.id,
      });
    }
  }

  const walls: Wall[] = [];
  for (const line of lines.values()) {
    // Elementary intervals between every span end, classified by how many
    // distinct rooms cover them.
    const cuts = [
      ...new Set(line.spans.flatMap((s) => [round(s.from), round(s.to)])),
    ].sort((p, q) => p - q);
    let open: { from: number; to: number; shared: boolean } | null = null;
    const flush = () => {
      if (!open) return;
      walls.push({
        id: `${idPrefix}${walls.length + 1}`,
        levelId: line.levelId,
        a: pointAt(line, open.from),
        b: pointAt(line, open.to),
        thickness: open.shared ? thickness.interior : thickness.exterior,
        openings: [],
      });
      open = null;
    };
    for (let k = 0; k + 1 < cuts.length; k++) {
      const from = cuts[k];
      const to = cuts[k + 1];
      if (to - from < EPS) continue;
      const covering = new Set(
        line.spans
          .filter((s) => s.from <= from + EPS && s.to >= to - EPS)
          .map((s) => s.room),
      );
      if (covering.size === 0) {
        flush();
        continue;
      }
      const shared = covering.size > 1;
      if (open && open.shared === shared && Math.abs(open.to - from) < EPS) {
        open.to = to;
      } else {
        flush();
        open = { from, to, shared };
      }
    }
    flush();
  }
  return walls;
}

/**
 * The stretches of a room's outline no wall of its level covers yet, as
 * [a, b] segments: what `room.add` with walls must still build, so a wall
 * between two rooms is never doubled.
 */
export function uncoveredEdges(room: Room, walls: Wall[]): [Vec2, Vec2][] {
  const out: [Vec2, Vec2][] = [];
  const poly = room.polygon;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const line = lineOf(a, b);
    if (!line) continue;
    const covered = walls
      .filter((w) => w.levelId === room.levelId)
      .map((w) => ({ w, l: lineOf(w.a, w.b) }))
      .filter(
        ({ l }) =>
          l !== null &&
          l.d[0] === line.d[0] &&
          l.d[1] === line.d[1] &&
          Math.abs(l.c - line.c) < EPS,
      )
      .map(({ w }) => {
        const ta = along(line.d, w.a);
        const tb = along(line.d, w.b);
        return { from: Math.min(ta, tb), to: Math.max(ta, tb) };
      })
      .sort((p, q) => p.from - q.from);
    const ta = along(line.d, a);
    const tb = along(line.d, b);
    let cursor = Math.min(ta, tb);
    const end = Math.max(ta, tb);
    for (const s of covered) {
      if (s.to <= cursor + EPS) continue;
      if (s.from >= end - EPS) break;
      if (s.from > cursor + EPS) {
        out.push([pointAt(line, cursor), pointAt(line, s.from)]);
      }
      cursor = Math.max(cursor, s.to);
    }
    if (end > cursor + EPS)
      out.push([pointAt(line, cursor), pointAt(line, end)]);
  }
  return out;
}

/**
 * The walls of `walls` that run along an edge of `room` (same level, same
 * line, overlapping it by more than a point): the walls the room "owns",
 * alone or with a neighbour.
 */
export function wallsAlongRoom(room: Room, walls: Wall[]): string[] {
  const out = new Set<string>();
  const poly = room.polygon;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const line = lineOf(a, b);
    if (!line) continue;
    const from = Math.min(along(line.d, a), along(line.d, b));
    const to = Math.max(along(line.d, a), along(line.d, b));
    for (const w of walls) {
      if (w.levelId !== room.levelId || out.has(w.id)) continue;
      const l = lineOf(w.a, w.b);
      if (
        !l ||
        l.d[0] !== line.d[0] ||
        l.d[1] !== line.d[1] ||
        Math.abs(l.c - line.c) >= EPS
      )
        continue;
      const wa = along(line.d, w.a);
      const wb = along(line.d, w.b);
      const overlap =
        Math.min(to, Math.max(wa, wb)) - Math.max(from, Math.min(wa, wb));
      if (overlap > EPS) out.add(w.id);
    }
  }
  return [...out];
}
