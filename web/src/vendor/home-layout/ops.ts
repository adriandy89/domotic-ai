import type {
  DevicePlacement,
  HomeLayoutDoc,
  Item,
  Level,
  Opening,
  Room,
  Wall,
} from './types';
import { validateLayout } from './validate';
import { uncoveredEdges } from './walls';

/**
 * The one language every edit speaks: the manual editor, the templates and
 * the design assistant all produce LayoutOps, applied by `applyOps`. The full
 * union is typed now; F1 implements the subset templates need and refuses the
 * rest (UNSUPPORTED_OP) until F2.
 */
export type LayoutOp =
  | { op: 'level.add'; level: Level }
  | { op: 'level.remove'; id: string }
  | { op: 'room.add'; room: Room; withWalls?: boolean }
  | {
      op: 'room.update';
      id: string;
      patch: Partial<Pick<Room, 'name' | 'kind' | 'floor' | 'polygon'>>;
    }
  | { op: 'room.remove'; id: string; withWalls?: boolean }
  | { op: 'wall.add'; wall: Wall }
  | {
      op: 'wall.update';
      id: string;
      patch: Partial<Pick<Wall, 'a' | 'b' | 'thickness' | 'height' | 'color'>>;
    }
  | { op: 'wall.remove'; id: string }
  | { op: 'opening.add'; wallId: string; opening: Opening }
  | { op: 'opening.remove'; wallId: string; id: string }
  | { op: 'item.add'; item: Item }
  | {
      op: 'item.update';
      id: string;
      patch: Partial<
        Pick<Item, 'position' | 'rotation' | 'color' | 'catalogId'>
      >;
    }
  | { op: 'item.remove'; id: string }
  | { op: 'device.place'; placement: DevicePlacement }
  | { op: 'device.unplace'; deviceId: string };

export type OpResult =
  | { ok: true; id: string; created?: string[] }
  | { ok: false; code: string; message: string; hint?: string };

/** Fields each implemented op may carry; anything else is INVALID_OP. */
const IMPLEMENTED: Record<string, readonly string[]> = {
  'level.add': ['op', 'level'],
  'room.add': ['op', 'room', 'withWalls'],
  'wall.add': ['op', 'wall'],
  'opening.add': ['op', 'wallId', 'opening'],
  'item.add': ['op', 'item'],
  'device.place': ['op', 'placement'],
  'device.unplace': ['op', 'deviceId'],
};

/** Default wall thickness of `room.add` with walls (an outer wall). */
const NEW_WALL_THICKNESS = 0.25;

type Applied =
  | { ok: true; doc: HomeLayoutDoc; id: string; created?: string[] }
  | { ok: false; code: string; message: string; hint?: string };

const refuse = (code: string, message: string, hint?: string): Applied => ({
  ok: false,
  code,
  message,
  ...(hint ? { hint } : {}),
});

/** Every vertex a pair of finite numbers: only then can edges be walked. */
function isPointList(value: unknown): value is [number, number][] {
  return (
    Array.isArray(value) &&
    value.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((n) => typeof n === 'number' && Number.isFinite(n)),
    )
  );
}

/** A copy of untrusted payload: plain data only. */
function copy<T>(v: T): T | null {
  try {
    return structuredClone(v);
  } catch {
    return null;
  }
}

/** The first `${prefix}N` not taken. */
function nextId(taken: Set<string>, prefix: string): string {
  let k = taken.size + 1;
  while (taken.has(`${prefix}${k}`)) k++;
  taken.add(`${prefix}${k}`);
  return `${prefix}${k}`;
}

function applyOne(doc: HomeLayoutDoc, raw: unknown): Applied {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return refuse('UNSUPPORTED_OP', 'An operation is an object with an "op"');
  }
  const op = raw as Record<string, unknown>;
  const name = typeof op.op === 'string' ? op.op : '';
  // Own keys only: "toString" or "__proto__" are not operations.
  const allowed = Object.hasOwn(IMPLEMENTED, name)
    ? IMPLEMENTED[name]
    : undefined;
  if (!allowed) {
    return refuse(
      'UNSUPPORTED_OP',
      `Unsupported operation "${String(op.op)}"`,
      `Available: ${Object.keys(IMPLEMENTED).join(', ')}`,
    );
  }
  const extra = Object.keys(op).filter((k) => !allowed.includes(k));
  if (extra.length > 0) {
    return refuse('INVALID_OP', `Unknown fields: ${extra.join(', ')}`);
  }

  const o = raw as LayoutOp;
  switch (o.op) {
    case 'level.add': {
      const level = copy(o.level);
      if (!level) return refuse('INVALID_OP', 'The level is not plain data');
      return {
        ok: true,
        doc: { ...doc, levels: [...doc.levels, level] },
        id: level.id,
      };
    }
    case 'room.add': {
      if (o.withWalls !== undefined && typeof o.withWalls !== 'boolean') {
        return refuse('INVALID_OP', '"withWalls" is true or false');
      }
      const room = copy(o.room);
      if (!room) return refuse('INVALID_OP', 'The room is not plain data');
      let walls = doc.walls;
      const created: string[] = [];
      // Walls are only built for a room whose outline is usable; otherwise
      // validation below refuses the room itself.
      if (o.withWalls && isPointList(room.polygon)) {
        const taken = new Set(doc.walls.map((w) => w.id));
        const fresh = uncoveredEdges(room, doc.walls).map(([a, b]): Wall => {
          const id = nextId(taken, 'w');
          created.push(id);
          return {
            id,
            levelId: room.levelId,
            a,
            b,
            thickness: NEW_WALL_THICKNESS,
            openings: [],
          };
        });
        walls = [...doc.walls, ...fresh];
      }
      return {
        ok: true,
        doc: { ...doc, rooms: [...doc.rooms, room], walls },
        id: room.id,
        ...(created.length ? { created } : {}),
      };
    }
    case 'wall.add': {
      const wall = copy(o.wall);
      if (!wall) return refuse('INVALID_OP', 'The wall is not plain data');
      return {
        ok: true,
        doc: { ...doc, walls: [...doc.walls, wall] },
        id: wall.id,
      };
    }
    case 'opening.add': {
      const index = doc.walls.findIndex((w) => w.id === o.wallId);
      if (index < 0) {
        return refuse('NOT_FOUND', `No wall "${String(o.wallId)}"`);
      }
      const opening = copy(o.opening);
      if (!opening)
        return refuse('INVALID_OP', 'The opening is not plain data');
      const wall = doc.walls[index];
      const walls = [...doc.walls];
      walls[index] = { ...wall, openings: [...wall.openings, opening] };
      return { ok: true, doc: { ...doc, walls }, id: opening.id };
    }
    case 'item.add': {
      const item = copy(o.item);
      if (!item) return refuse('INVALID_OP', 'The item is not plain data');
      return {
        ok: true,
        doc: { ...doc, items: [...doc.items, item] },
        id: item.id,
      };
    }
    case 'device.place': {
      const placement = copy(o.placement);
      if (!placement)
        return refuse('INVALID_OP', 'The placement is not plain data');
      const others = doc.devices.filter(
        (d) => d.deviceId !== placement.deviceId,
      );
      return {
        ok: true,
        doc: { ...doc, devices: [...others, placement] },
        id: placement.deviceId,
      };
    }
    case 'device.unplace': {
      const others = doc.devices.filter((d) => d.deviceId !== o.deviceId);
      if (others.length === doc.devices.length) {
        return refuse('NOT_FOUND', 'That device is not placed');
      }
      return { ok: true, doc: { ...doc, devices: others }, id: o.deviceId };
    }
    default:
      return refuse('UNSUPPORTED_OP', 'Unsupported operation');
  }
}

/**
 * Applies operations one by one to a VALID document, never mutating it. Each
 * op is checked against the document it produces: a refused op leaves the
 * document as it was and the next ops still run, so the caller decides what
 * to do with a partial batch. Every op gets a result, in order.
 */
export function applyOps(
  doc: HomeLayoutDoc,
  ops: readonly LayoutOp[],
): { doc: HomeLayoutDoc; results: OpResult[] } {
  let current = doc;
  const results: OpResult[] = [];
  for (const raw of ops) {
    const applied = applyOne(current, raw);
    if (!applied.ok) {
      results.push(applied);
      continue;
    }
    const check = validateLayout(applied.doc, { warnings: false });
    if (!check.ok) {
      const first = check.errors[0];
      results.push({
        ok: false,
        code: first.code,
        message: `${first.path}: ${first.message}`,
      });
      continue;
    }
    current = applied.doc;
    results.push({
      ok: true,
      id: applied.id,
      ...(applied.created ? { created: applied.created } : {}),
    });
  }
  return { doc: current, results };
}
