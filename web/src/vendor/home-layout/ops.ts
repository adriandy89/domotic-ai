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
import { ownWalls } from './edit';
import { uncoveredEdges } from './walls';

/**
 * The one language every edit speaks: the manual editor, the templates and
 * the design assistant all produce LayoutOps, applied by `applyOps`.
 * In a patch, `null` clears an optional field (a wall's height or colour, an
 * item's colour, a door's hinge); it never clears a required one.
 */
export type LayoutOp =
  | { op: 'level.add'; level: Level }
  | {
      op: 'level.update';
      id: string;
      patch: Partial<Pick<Level, 'name' | 'height'>>;
    }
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
  | {
      op: 'opening.update';
      wallId: string;
      id: string;
      patch: Partial<
        Pick<Opening, 'kind' | 'offset' | 'width' | 'height' | 'sill' | 'hinge'>
      >;
    }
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
  | { ok: true; id: string; created?: string[]; removed?: string[] }
  | { ok: false; code: string; message: string; hint?: string };

/** Fields each op may carry; anything else is INVALID_OP. */
const IMPLEMENTED: Record<string, readonly string[]> = {
  'level.add': ['op', 'level'],
  'level.update': ['op', 'id', 'patch'],
  'level.remove': ['op', 'id'],
  'room.add': ['op', 'room', 'withWalls'],
  'room.update': ['op', 'id', 'patch'],
  'room.remove': ['op', 'id', 'withWalls'],
  'wall.add': ['op', 'wall'],
  'wall.update': ['op', 'id', 'patch'],
  'wall.remove': ['op', 'id'],
  'opening.add': ['op', 'wallId', 'opening'],
  'opening.update': ['op', 'wallId', 'id', 'patch'],
  'opening.remove': ['op', 'wallId', 'id'],
  'item.add': ['op', 'item'],
  'item.update': ['op', 'id', 'patch'],
  'item.remove': ['op', 'id'],
  'device.place': ['op', 'placement'],
  'device.unplace': ['op', 'deviceId'],
};

/** What a patch may change, and which of those `null` may clear. */
const PATCHABLE = {
  level: { keys: ['name', 'height'], optional: [] },
  room: { keys: ['name', 'kind', 'floor', 'polygon'], optional: [] },
  wall: {
    keys: ['a', 'b', 'thickness', 'height', 'color'],
    optional: ['height', 'color'],
  },
  opening: {
    keys: ['kind', 'offset', 'width', 'height', 'sill', 'hinge'],
    optional: ['hinge'],
  },
  item: {
    keys: ['position', 'rotation', 'color', 'catalogId'],
    optional: ['color'],
  },
} as const;

/** Default wall thickness of `room.add` with walls (an outer wall). */
const NEW_WALL_THICKNESS = 0.25;

type Applied =
  | {
      ok: true;
      doc: HomeLayoutDoc;
      id: string;
      created?: string[];
      removed?: string[];
    }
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

/**
 * `target` with `raw` applied, or why not: a patch is a non-empty object of
 * changeable fields; `null` clears an optional one, never a required one.
 * What the values are worth is left to validation.
 */
function patched<T extends object>(
  target: T,
  raw: unknown,
  rule: { keys: readonly string[]; optional: readonly string[] },
): T | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return 'The patch is an object';
  }
  const patch = copy(raw) as Record<string, unknown> | null;
  if (!patch) return 'The patch is not plain data';
  const fields = Object.keys(patch);
  if (fields.length === 0) return 'The patch is empty';
  const fixed = fields.filter((k) => !rule.keys.includes(k));
  if (fixed.length > 0) return `Fields that cannot change: ${fixed.join(', ')}`;
  const out = { ...target } as Record<string, unknown>;
  for (const k of fields) {
    const value = patch[k];
    if (value === undefined) return `"${k}" has no value`;
    if (value === null) {
      if (!rule.optional.includes(k)) return `"${k}" cannot be cleared`;
      delete out[k];
    } else {
      out[k] = value;
    }
  }
  return out as T;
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
    case 'level.update': {
      const index = doc.levels.findIndex((l) => l.id === o.id);
      if (index < 0) return refuse('NOT_FOUND', `No level "${String(o.id)}"`);
      const level = patched(doc.levels[index], o.patch, PATCHABLE.level);
      if (typeof level === 'string') return refuse('INVALID_OP', level);
      const levels = [...doc.levels];
      levels[index] = level;
      return { ok: true, doc: { ...doc, levels }, id: o.id };
    }
    case 'level.remove': {
      if (!doc.levels.some((l) => l.id === o.id)) {
        return refuse('NOT_FOUND', `No level "${String(o.id)}"`);
      }
      const used =
        doc.rooms.some((r) => r.levelId === o.id) ||
        doc.walls.some((w) => w.levelId === o.id) ||
        doc.items.some((i) => i.levelId === o.id) ||
        doc.devices.some((d) => d.levelId === o.id);
      if (used) {
        return refuse(
          'NOT_EMPTY',
          'The level still has rooms, walls, furniture or devices',
          'Remove them first',
        );
      }
      return {
        ok: true,
        doc: { ...doc, levels: doc.levels.filter((l) => l.id !== o.id) },
        id: o.id,
      };
    }
    case 'room.update': {
      const index = doc.rooms.findIndex((r) => r.id === o.id);
      if (index < 0) return refuse('NOT_FOUND', `No room "${String(o.id)}"`);
      const room = patched(doc.rooms[index], o.patch, PATCHABLE.room);
      if (typeof room === 'string') return refuse('INVALID_OP', room);
      const rooms = [...doc.rooms];
      rooms[index] = room;
      return { ok: true, doc: { ...doc, rooms }, id: o.id };
    }
    case 'room.remove': {
      if (o.withWalls !== undefined && typeof o.withWalls !== 'boolean') {
        return refuse('INVALID_OP', '"withWalls" is true or false');
      }
      const room = doc.rooms.find((r) => r.id === o.id);
      if (!room) return refuse('NOT_FOUND', `No room "${String(o.id)}"`);
      const rooms = doc.rooms.filter((r) => r.id !== o.id);
      let walls = doc.walls;
      const removed: string[] = [];
      if (o.withWalls) {
        // Its own walls go; a wall it shares with a neighbour stays.
        removed.push(...ownWalls(doc, room));
        const gone = new Set(removed);
        walls = doc.walls.filter((w) => !gone.has(w.id));
      }
      return {
        ok: true,
        doc: { ...doc, rooms, walls },
        id: room.id,
        ...(removed.length ? { removed } : {}),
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
    case 'wall.update': {
      const index = doc.walls.findIndex((w) => w.id === o.id);
      if (index < 0) return refuse('NOT_FOUND', `No wall "${String(o.id)}"`);
      const wall = patched(doc.walls[index], o.patch, PATCHABLE.wall);
      if (typeof wall === 'string') return refuse('INVALID_OP', wall);
      const walls = [...doc.walls];
      walls[index] = wall;
      return { ok: true, doc: { ...doc, walls }, id: o.id };
    }
    case 'wall.remove': {
      const walls = doc.walls.filter((w) => w.id !== o.id);
      if (walls.length === doc.walls.length) {
        return refuse('NOT_FOUND', `No wall "${String(o.id)}"`);
      }
      return { ok: true, doc: { ...doc, walls }, id: o.id };
    }
    case 'opening.update':
    case 'opening.remove': {
      const index = doc.walls.findIndex((w) => w.id === o.wallId);
      if (index < 0) {
        return refuse('NOT_FOUND', `No wall "${String(o.wallId)}"`);
      }
      const wall = doc.walls[index];
      const at = wall.openings.findIndex((x) => x.id === o.id);
      if (at < 0) {
        return refuse('NOT_FOUND', `No opening "${String(o.id)}" on that wall`);
      }
      const openings = [...wall.openings];
      if (o.op === 'opening.remove') {
        openings.splice(at, 1);
      } else {
        const opening = patched(openings[at], o.patch, PATCHABLE.opening);
        if (typeof opening === 'string') return refuse('INVALID_OP', opening);
        openings[at] = opening;
      }
      const walls = [...doc.walls];
      walls[index] = { ...wall, openings };
      return { ok: true, doc: { ...doc, walls }, id: o.id };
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
    case 'item.update': {
      const index = doc.items.findIndex((i) => i.id === o.id);
      if (index < 0) return refuse('NOT_FOUND', `No item "${String(o.id)}"`);
      const item = patched(doc.items[index], o.patch, PATCHABLE.item);
      if (typeof item === 'string') return refuse('INVALID_OP', item);
      const items = [...doc.items];
      items[index] = item;
      return { ok: true, doc: { ...doc, items }, id: o.id };
    }
    case 'item.remove': {
      const items = doc.items.filter((i) => i.id !== o.id);
      if (items.length === doc.items.length) {
        return refuse('NOT_FOUND', `No item "${String(o.id)}"`);
      }
      return { ok: true, doc: { ...doc, items }, id: o.id };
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
      ...(applied.removed ? { removed: applied.removed } : {}),
    });
  }
  return { doc: current, results };
}
