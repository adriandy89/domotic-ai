/* eslint-disable @typescript-eslint/require-await -- Mastra wants a Promise from
   execute; the layout engine these tools call is synchronous. */
import {
  CATALOG,
  CATALOG_IDS,
  FLOOR_MATERIALS,
  ROOM_KINDS,
  SIDES,
  addLevelOp,
  applyOps,
  autoPlaceDevices,
  checkCoverage,
  defaultFloor,
  freshId,
  isCatalogId,
  itemCollisions,
  openingBetween,
  openingOutside,
  packProgram,
  parseAnchor,
  placeAgainst,
  placeDeviceIn,
  polygonArea,
  polygonBounds,
  polygonsOverlap,
  removeOps,
  roomAt,
  summarize,
  validateLayout,
  wallsAlongRoom,
  type CatalogId,
  type EntityRef,
  type HomeLayoutDoc,
  type LayoutOp,
  type Room,
  type RoomKind,
  type Vec2,
} from '@app/home-layout';
import { createTool } from '@mastra/core/tools';
import z from 'zod';
import { layoutAccess, stepReply } from './turn';

/**
 * The design assistant's tools. They say what to change in words (rooms,
 * sides, anchors) and the pure engine works out the metres; every change is
 * one step on the turn's draft, streamed to the editor as ghosts. Nothing
 * is ever saved from here.
 */

const ID = z.string().regex(/^[a-z0-9_-]{1,40}$/, 'an id like r1, w3 or i12');
const UUID = z.string().uuid();
const HEX = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour like #a1b2c3');
const NAME = z.string().trim().min(1).max(64);

const r2 = (v: number) => Math.round(v * 100) / 100;
const snap = (v: number) => Math.round(v / 0.05) * 0.05;
const clean = (v: number) => Math.round(v * 1000) / 1000 + 0;

const OPENING_DEFAULTS = {
  door: { width: 0.9, height: 2.1, sill: 0 },
  window: { width: 1.2, height: 1.2, sill: 0.9 },
  gap: { width: 0.9, height: 2.1, sill: 0 },
} as const;

const roomOf = (doc: HomeLayoutDoc, id: string): Room | undefined =>
  doc.rooms.find((r) => r.id === id);
const notFound = (what: string, id: string) => ({
  success: false,
  error: `No ${what} "${id}". Read layout_summary for the ids.`,
});

/** Rooms on the level that `polygon` would sit on top of. */
function overlapReply(
  doc: HomeLayoutDoc,
  levelId: string,
  polygon: Vec2[],
  ignoreId?: string,
) {
  const under = doc.rooms.filter(
    (r) =>
      r.levelId === levelId &&
      r.id !== ignoreId &&
      polygonsOverlap(r.polygon, polygon),
  );
  if (!under.length) return null;
  return {
    success: false,
    error: `It would overlap ${under
      .map((r) => `"${r.name}" (${r.id})`)
      .join(', ')}: place it next to a room (nextTo + side) or elsewhere`,
  };
}

// ── Read ────────────────────────────────────────────────────────────────

export const layoutSummaryTool = createTool({
  id: 'layout_summary',
  description:
    'Read this FIRST, and again after big changes: the home being designed. Levels; rooms with id, name, kind, m², size [width, depth], bounds, neighbours (and whether a door joins them), longest free wall per side for furniture (n/e/s/w), openings, furniture and placed devices; and the home devices not placed yet. Metres; north is -z, east is +x.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    return { success: true, ...summarize(a.turn.doc, a.turn.devices) };
  },
});

export const inspectEntityTool = createTool({
  id: 'inspect_entity',
  description:
    'Details of one thing by id: a level, room, wall (with its openings), opening, furniture item (with its size and what it collides with) or placed device.',
  inputSchema: z.object({ id: z.string().min(1).max(64) }),
  execute: async ({ id }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    const level = doc.levels.find((l) => l.id === id);
    if (level) return { success: true, kind: 'level', level };
    const room = roomOf(doc, id);
    if (room) {
      return {
        success: true,
        kind: 'room',
        room,
        area: r2(polygonArea(room.polygon)),
        walls: wallsAlongRoom(room, doc.walls),
      };
    }
    const wall = doc.walls.find((w) => w.id === id);
    if (wall) {
      const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
      return { success: true, kind: 'wall', wall, length: r2(length) };
    }
    for (const w of doc.walls) {
      const opening = w.openings.find((o) => o.id === id);
      if (opening)
        return { success: true, kind: 'opening', wallId: w.id, opening };
    }
    const item = doc.items.find((i) => i.id === id);
    if (item) {
      const entry = isCatalogId(item.catalogId)
        ? CATALOG[item.catalogId]
        : null;
      return {
        success: true,
        kind: 'item',
        item,
        size: entry ? { w: entry.w, d: entry.d, h: entry.h } : null,
        room: roomAt(doc, item.levelId, [item.position[0], item.position[2]]),
        collidesWith: itemCollisions(doc, item),
      };
    }
    const placement = doc.devices.find((d) => d.deviceId === id);
    if (placement) {
      const device = a.turn.devices.find((d) => d.id === id);
      return {
        success: true,
        kind: 'device',
        placement,
        name: device?.name ?? null,
      };
    }
    return notFound('entity', id);
  },
});

export const catalogSearchTool = createTool({
  id: 'catalog_search',
  description:
    'The furniture you can place (parametric pieces): id, width w, depth d, height h, front clearance and the room kinds it suits. Filter by room kind, maximum width or a word of the id.',
  inputSchema: z.object({
    roomKind: z.enum(ROOM_KINDS).optional(),
    maxWidth: z.number().positive().max(10).optional(),
    query: z.string().max(40).optional(),
  }),
  execute: async ({ roomKind, maxWidth, query }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const q = query?.trim().toLowerCase();
    const pieces = CATALOG_IDS.filter((id) => {
      const e = CATALOG[id];
      if (roomKind && !e.roomKinds.includes(roomKind)) return false;
      if (maxWidth !== undefined && e.w > maxWidth) return false;
      return !q || id.includes(q);
    }).map((id) => {
      const e = CATALOG[id];
      return {
        id,
        w: e.w,
        d: e.d,
        h: e.h,
        clearanceFront: e.clearanceFront,
        roomKinds: e.roomKinds,
      };
    });
    return { success: true, pieces };
  },
});

export const listHomeDevicesTool = createTool({
  id: 'list_home_devices',
  description:
    "This home's devices (id, name, kind) and where each is placed, if anywhere. Use these ids only; never make one up.",
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    return {
      success: true,
      devices: a.turn.devices.map((d) => {
        const p = doc.devices.find((x) => x.deviceId === d.id);
        return {
          id: d.id,
          name: d.name.slice(0, 40),
          kind: d.kind,
          room: p
            ? roomAt(doc, p.levelId, [p.position[0], p.position[2]])
            : null,
          placed: !!p,
        };
      }),
    };
  },
});

// ── Structure ───────────────────────────────────────────────────────────

const PROGRAM_ROOM = z.object({
  name: NAME,
  kind: z.enum(ROOM_KINDS),
  area: z.number().min(2).max(200),
  adjacentTo: z.array(NAME).max(11).optional(),
});

export const createFromProgramTool = createTool({
  id: 'create_from_program',
  description:
    'Lay out a whole home (or a new part of it) from a list of rooms: name, kind, target m² and the rooms each should open onto. The solver places rectangular rooms with walls, a door to each neighbour asked for (a hall becomes a corridor), an entrance and windows. Use this to create a home from a description.',
  inputSchema: z.object({
    rooms: z.array(PROGRAM_ROOM).min(1).max(12),
    levelId: ID.optional(),
  }),
  execute: async ({ rooms, levelId }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const res = packProgram(a.turn.doc, rooms, { levelId });
    if (!res.ok)
      return { success: false, error: `${res.code}: ${res.message}` };
    const total = res.rooms.reduce((s, r) => s + r.area, 0);
    const step = a.turn.apply(
      `${res.rooms.length} rooms, ${Math.round(total)} m²`,
      res.ops,
    );
    return stepReply(step, { rooms: res.rooms, unmetNeighbours: res.unmet });
  },
});

export const addRoomTool = createTool({
  id: 'add_room',
  description:
    'Add one rectangular room with its walls, next to another room (on its n/e/s/w side, with a door between them unless door=false) or at x,z. Width runs along x (east-west), depth along z.',
  inputSchema: z.object({
    name: NAME,
    kind: z.enum(ROOM_KINDS),
    width: z.number().min(1).max(20),
    depth: z.number().min(1).max(20),
    nextTo: ID.optional(),
    side: z.enum(SIDES).optional(),
    x: z.number().min(-90).max(90).optional(),
    z: z.number().min(-90).max(90).optional(),
    levelId: ID.optional(),
    door: z.boolean().optional(),
  }),
  execute: async (input, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    const { width, depth } = input;
    let levelId = input.levelId ?? doc.levels[0]?.id;
    let x0: number;
    let z0: number;
    const neighbour = input.nextTo ? roomOf(doc, input.nextTo) : undefined;
    if (input.nextTo && !neighbour) return notFound('room', input.nextTo);
    if (neighbour) {
      levelId = neighbour.levelId;
      const b = polygonBounds(neighbour.polygon);
      switch (input.side ?? 'e') {
        case 'e':
          [x0, z0] = [b.maxX, b.minZ];
          break;
        case 'w':
          [x0, z0] = [b.minX - width, b.minZ];
          break;
        case 's':
          [x0, z0] = [b.minX, b.maxZ];
          break;
        default:
          [x0, z0] = [b.minX, b.minZ - depth];
      }
    } else if (input.x !== undefined && input.z !== undefined) {
      [x0, z0] = [input.x, input.z];
    } else {
      const there = doc.rooms
        .filter((r) => r.levelId === levelId)
        .flatMap((r) => r.polygon);
      const b = there.length ? polygonBounds(there) : null;
      [x0, z0] = b ? [Math.ceil(b.maxX + 1), b.minZ] : [0, 0];
    }
    if (!levelId || !doc.levels.some((l) => l.id === levelId)) {
      return notFound('level', String(input.levelId));
    }
    const at = (x: number, z: number): Vec2 => [clean(snap(x)), clean(snap(z))];
    const room: Room = {
      id: freshId(doc, 'r'),
      levelId,
      name: input.name,
      kind: input.kind,
      polygon: [
        at(x0, z0),
        at(x0 + width, z0),
        at(x0 + width, z0 + depth),
        at(x0, z0 + depth),
      ],
      floor: defaultFloor(input.kind),
    };
    const clash = overlapReply(doc, levelId, room.polygon);
    if (clash) return clash;
    const ops: LayoutOp[] = [{ op: 'room.add', room, withWalls: true }];
    let doorAdded = false;
    if (neighbour && input.door !== false) {
      const after = applyOps(doc, ops);
      if (after.results.every((r) => r.ok)) {
        const door = openingBetween(after.doc, room.id, neighbour.id, {
          kind: 'door',
          width: 0.8,
          height: 2.1,
          sill: 0,
        });
        if (door) {
          ops.push(door);
          doorAdded = true;
        }
      }
    }
    const step = a.turn.apply(`${room.name} ${r2(width * depth)} m²`, ops);
    return stepReply(step, { roomId: room.id, door: doorAdded });
  },
});

export const resizeRoomTool = createTool({
  id: 'resize_room',
  description:
    'Change the width (x) and/or depth (z) of a rectangular room, keeping one corner fixed (default nw). Its walls are rebuilt: doors and windows on walls only it used are removed and must be added again; furniture stays where it is.',
  inputSchema: z.object({
    roomId: ID,
    width: z.number().min(1).max(20).optional(),
    depth: z.number().min(1).max(20).optional(),
    keep: z.enum(['nw', 'ne', 'sw', 'se']).optional(),
  }),
  execute: async ({ roomId, width, depth, keep = 'nw' }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const room = roomOf(a.turn.doc, roomId);
    if (!room) return notFound('room', roomId);
    const b = polygonBounds(room.polygon);
    const rectangle =
      room.polygon.length === 4 &&
      room.polygon.every(
        (p) =>
          (p[0] === b.minX || p[0] === b.maxX) &&
          (p[1] === b.minZ || p[1] === b.maxZ),
      );
    if (!rectangle) {
      return { success: false, error: 'Only rectangular rooms can be resized' };
    }
    const w = width ?? b.maxX - b.minX;
    const d = depth ?? b.maxZ - b.minZ;
    const x0 = keep.includes('w') ? b.minX : b.maxX - w;
    const z0 = keep.includes('n') ? b.minZ : b.maxZ - d;
    const at = (x: number, z: number): Vec2 => [clean(snap(x)), clean(snap(z))];
    const resized: Room = {
      ...room,
      polygon: [at(x0, z0), at(x0 + w, z0), at(x0 + w, z0 + d), at(x0, z0 + d)],
    };
    const clash = overlapReply(
      a.turn.doc,
      room.levelId,
      resized.polygon,
      room.id,
    );
    if (clash) return clash;
    const step = a.turn.apply(`${room.name} → ${r2(w)} × ${r2(d)} m`, [
      { op: 'room.remove', id: room.id, withWalls: true },
      { op: 'room.add', room: resized, withWalls: true },
    ]);
    return stepReply(step, { area: r2(w * d) });
  },
});

export const addOpeningTool = createTool({
  id: 'add_opening',
  description:
    'Add a door, window or gap (an opening with no door) to a room: between it and a neighbour (toRoomId), or on its outside walls, on one side if given. Sizes default to a door 0.9 × 2.1 m, a window 1.2 × 1.2 m at 0.9 m.',
  inputSchema: z.object({
    roomId: ID,
    kind: z.enum(['door', 'window', 'gap']),
    toRoomId: ID.optional(),
    side: z.enum(SIDES).optional(),
    width: z.number().min(0.4).max(4).optional(),
  }),
  execute: async ({ roomId, kind, toRoomId, side, width }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    if (!roomOf(doc, roomId)) return notFound('room', roomId);
    if (toRoomId && !roomOf(doc, toRoomId)) return notFound('room', toRoomId);
    const spec = {
      kind,
      ...OPENING_DEFAULTS[kind],
      ...(width ? { width } : {}),
    };
    const op = toRoomId
      ? openingBetween(doc, roomId, toRoomId, spec)
      : openingOutside(doc, roomId, spec, side);
    if (!op) {
      return {
        success: false,
        error: toRoomId
          ? `The rooms share no free stretch of wall ${spec.width} m wide (they may not touch, or a door is already there)`
          : `No free ${spec.width} m of outside wall${side ? ` on side ${side}` : ''}: try another side, a narrower width, or toRoomId for an inner door`,
      };
    }
    return stepReply(a.turn.apply(`${kind} ${spec.width} m`, [op]));
  },
});

export const addLevelTool = createTool({
  id: 'add_level',
  description:
    'Add a floor on top of the highest one (empty: add rooms to it).',
  inputSchema: z.object({ name: NAME }),
  execute: async ({ name }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const op = addLevelOp(a.turn.doc, name);
    if (!op) return { success: false, error: 'The home already has 4 levels' };
    return stepReply(a.turn.apply(name, [op]));
  },
});

export const removeEntityTool = createTool({
  id: 'remove_entity',
  description:
    'Remove a room (withWalls also removes the walls no other room uses), wall, opening, furniture item, placed device or a whole level (with everything on it) by id.',
  inputSchema: z.object({
    id: z.string().min(1).max(64),
    withWalls: z.boolean().optional(),
  }),
  execute: async ({ id, withWalls }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    let ref: EntityRef | null = null;
    if (doc.levels.some((l) => l.id === id)) ref = { kind: 'level', id };
    else if (roomOf(doc, id)) ref = { kind: 'room', id, withWalls };
    else if (doc.walls.some((w) => w.id === id)) ref = { kind: 'wall', id };
    else if (doc.items.some((i) => i.id === id)) ref = { kind: 'item', id };
    else if (doc.devices.some((d) => d.deviceId === id))
      ref = { kind: 'device', id };
    else {
      const wall = doc.walls.find((w) => w.openings.some((o) => o.id === id));
      if (wall) ref = { kind: 'opening', wallId: wall.id, id };
    }
    if (!ref) return notFound('entity', id);
    const ops = removeOps(doc, ref);
    if (!ops.length) {
      return {
        success: false,
        error: 'That cannot be removed (the last level stays)',
      };
    }
    return stepReply(a.turn.apply(`Remove ${id}`, ops));
  },
});

// ── Decor ───────────────────────────────────────────────────────────────

type Want = {
  piece: CatalogId;
  at: 'wall' | 'center' | 'corner' | { facing: number };
};

/** What a room of each kind usually gets, in order of importance. */
const SETS: Record<RoomKind, Want[]> = {
  living: [
    { piece: 'tv-unit', at: 'wall' },
    { piece: 'sofa-3', at: { facing: 0 } },
    { piece: 'coffee-table', at: 'center' },
    { piece: 'armchair', at: 'corner' },
    { piece: 'bookshelf', at: 'wall' },
    { piece: 'rug', at: 'center' },
    { piece: 'plant', at: 'corner' },
    { piece: 'floor-lamp', at: 'corner' },
  ],
  kitchen: [
    { piece: 'kitchen-counter', at: 'wall' },
    { piece: 'fridge', at: 'wall' },
    { piece: 'dishwasher', at: 'wall' },
    { piece: 'dining-set-4', at: 'center' },
  ],
  dining: [
    { piece: 'dining-set-6', at: 'center' },
    { piece: 'sideboard', at: 'wall' },
    { piece: 'plant', at: 'corner' },
  ],
  bedroom: [
    { piece: 'bed-double', at: 'wall' },
    { piece: 'wardrobe', at: 'wall' },
    { piece: 'nightstand', at: 'wall' },
    { piece: 'dresser', at: 'wall' },
    { piece: 'rug', at: 'center' },
    { piece: 'plant', at: 'corner' },
  ],
  bathroom: [
    { piece: 'shower', at: 'corner' },
    { piece: 'toilet', at: 'wall' },
    { piece: 'washbasin', at: 'wall' },
    { piece: 'bathtub', at: 'wall' },
  ],
  toilet: [
    { piece: 'toilet', at: 'wall' },
    { piece: 'washbasin', at: 'wall' },
  ],
  hall: [
    { piece: 'sideboard', at: 'wall' },
    { piece: 'plant', at: 'corner' },
  ],
  office: [
    { piece: 'desk', at: 'wall' },
    { piece: 'chair', at: { facing: 0 } },
    { piece: 'bookshelf', at: 'wall' },
    { piece: 'plant', at: 'corner' },
  ],
  laundry: [
    { piece: 'washing-machine', at: 'wall' },
    { piece: 'storage-rack', at: 'wall' },
  ],
  storage: [{ piece: 'storage-rack', at: 'wall' }],
  garage: [
    { piece: 'workbench', at: 'wall' },
    { piece: 'storage-rack', at: 'wall' },
  ],
  terrace: [
    { piece: 'outdoor-set', at: 'center' },
    { piece: 'plant', at: 'corner' },
  ],
  other: [{ piece: 'plant', at: 'corner' }],
};

const CENTRED = new Set([
  'rug',
  'coffee-table',
  'dining-set-4',
  'dining-set-6',
  'kitchen-island',
  'outdoor-set',
]);
const CORNERED = new Set(['plant', 'floor-lamp', 'armchair', 'shower']);

export const furnishRoomTool = createTool({
  id: 'furnish_room',
  description:
    'Furnish a room in one go: the usual pieces for its kind (style minimal = the essentials, standard, cosy = with rugs, plants and lamps), or the catalog pieces you list. Each piece goes where it fits (against the free walls, in corners, in the middle, a sofa facing the TV); the reply says which did not fit and why.',
  inputSchema: z.object({
    roomId: ID,
    style: z.enum(['minimal', 'standard', 'cosy']).optional(),
    pieces: z.array(z.enum(CATALOG_IDS)).min(1).max(12).optional(),
  }),
  execute: async ({ roomId, style = 'standard', pieces }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const room = roomOf(a.turn.doc, roomId);
    if (!room) return notFound('room', roomId);
    let wants: Want[] = pieces
      ? pieces.map((piece) => ({
          piece,
          at: CENTRED.has(piece)
            ? 'center'
            : CORNERED.has(piece)
              ? 'corner'
              : 'wall',
        }))
      : SETS[room.kind];
    if (!pieces && style === 'minimal') wants = wants.slice(0, 3);
    if (!pieces && style === 'standard') {
      wants = wants.filter((w) => !['rug', 'floor-lamp'].includes(w.piece));
    }
    // Small rooms: no table in the middle of a small kitchen.
    const area = polygonArea(room.polygon);
    if (!pieces && room.kind === 'kitchen' && area < 9) {
      wants = wants.filter((w) => w.piece !== 'dining-set-4');
    }
    if (!pieces && room.kind === 'bathroom' && area < 6) {
      wants = wants.filter((w) => w.piece !== 'bathtub');
    }

    let work = a.turn.doc;
    const ops: LayoutOp[] = [];
    const placed: { id: string; catalogId: string }[] = [];
    const skipped: { catalogId: string; reason: string }[] = [];
    const sides = Object.entries(
      // The free walls, longest first, as the solver sees them now.
      summarize(work, []).rooms.find((r) => r.id === roomId)?.freeWall ?? {},
    )
      .sort((p, q) => q[1] - p[1])
      .map(([s]) => s as (typeof SIDES)[number]);
    for (const want of wants) {
      const tries =
        want.at === 'wall'
          ? sides.map((side) => ({ kind: 'wall' as const, side }))
          : want.at === 'center'
            ? [{ kind: 'center' as const }]
            : want.at === 'corner'
              ? (['ne', 'nw', 'se', 'sw'] as const).map((corner) => ({
                  kind: 'corner' as const,
                  corner,
                }))
              : placed[want.at.facing]
                ? [
                    {
                      kind: 'facing' as const,
                      itemId: placed[want.at.facing].id,
                    },
                  ]
                : sides.map((side) => ({ kind: 'wall' as const, side }));
      let reason = 'no free spot';
      let done = false;
      for (const anchor of tries) {
        const res = placeAgainst(work, roomId, want.piece, anchor);
        if (!res.ok) {
          reason = res.message;
          continue;
        }
        const next = applyOps(work, [{ op: 'item.add', item: res.item }]);
        if (!next.results[0].ok) continue;
        work = next.doc;
        ops.push({ op: 'item.add', item: res.item });
        placed.push({ id: res.item.id, catalogId: want.piece });
        done = true;
        break;
      }
      if (!done) skipped.push({ catalogId: want.piece, reason });
    }
    if (!ops.length) {
      return { success: false, error: 'Nothing fits in that room', skipped };
    }
    const step = a.turn.apply(`${room.name}: ${placed.length} pieces`, ops);
    return stepReply(step, { placed, skipped });
  },
});

const ANCHOR = z
  .string()
  .max(60)
  .describe('wall:n|e|s|w, center, corner:ne|nw|se|sw or facing:<itemId>');

export const placeItemTool = createTool({
  id: 'place_item',
  description:
    'Place one catalog piece in a room by anchor: against a wall side (wall:n), in the middle (center), in a corner (corner:ne) or facing another piece (facing:i3). The solver finds the exact spot clear of doors and furniture, or says how much room there is (NO_SPACE).',
  inputSchema: z.object({
    roomId: ID,
    catalogId: z.enum(CATALOG_IDS),
    anchor: ANCHOR,
    color: HEX.optional(),
  }),
  execute: async ({ roomId, catalogId, anchor, color }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const parsed = parseAnchor(anchor);
    if (!parsed) return { success: false, error: `Unknown anchor "${anchor}"` };
    const res = placeAgainst(a.turn.doc, roomId, catalogId, parsed);
    if (!res.ok) {
      return {
        success: false,
        error: `${res.code}: ${res.message}`,
        ...(res.free !== undefined ? { free: res.free } : {}),
      };
    }
    const item = color ? { ...res.item, color } : res.item;
    return stepReply(a.turn.apply(`${catalogId}`, [{ op: 'item.add', item }]), {
      itemId: item.id,
      position: item.position,
      rotation: item.rotation,
    });
  },
});

export const moveItemTool = createTool({
  id: 'move_item',
  description:
    'Move a furniture item: to an anchor in a room (like place_item; the room defaults to where it is now), or by dx/dz metres.',
  inputSchema: z.object({
    itemId: ID,
    anchor: ANCHOR.optional(),
    roomId: ID.optional(),
    dx: z.number().min(-20).max(20).optional(),
    dz: z.number().min(-20).max(20).optional(),
  }),
  execute: async ({ itemId, anchor, roomId, dx, dz }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    const item = doc.items.find((i) => i.id === itemId);
    if (!item) return notFound('item', itemId);
    if (anchor) {
      const parsed = parseAnchor(anchor);
      if (!parsed)
        return { success: false, error: `Unknown anchor "${anchor}"` };
      const target =
        roomId ??
        roomAt(doc, item.levelId, [item.position[0], item.position[2]]);
      if (!target)
        return { success: false, error: 'Give roomId: the item is in no room' };
      const room = doc.rooms.find((r) => r.id === target);
      if (!room) return notFound('room', target);
      // A piece keeps its level: placing it in another level's room would
      // leave it floating where that room is.
      if (room.levelId !== item.levelId) {
        return {
          success: false,
          error:
            'That room is on another level: remove the piece and place a new one there',
        };
      }
      const without = {
        ...doc,
        items: doc.items.filter((i) => i.id !== itemId),
      };
      const res = placeAgainst(without, target, item.catalogId, parsed);
      if (!res.ok)
        return { success: false, error: `${res.code}: ${res.message}` };
      return stepReply(
        a.turn.apply(`Move ${item.catalogId}`, [
          {
            op: 'item.update',
            id: itemId,
            patch: { position: res.item.position, rotation: res.item.rotation },
          },
        ]),
      );
    }
    if (dx === undefined && dz === undefined) {
      return { success: false, error: 'Give an anchor, or dx/dz' };
    }
    const position: [number, number, number] = [
      clean(item.position[0] + (dx ?? 0)),
      item.position[1],
      clean(item.position[2] + (dz ?? 0)),
    ];
    const step = a.turn.apply(`Move ${item.catalogId}`, [
      { op: 'item.update', id: itemId, patch: { position } },
    ]);
    const moved = a.turn.doc.items.find((i) => i.id === itemId);
    return stepReply(step, {
      collidesWith: step.ok && moved ? itemCollisions(a.turn.doc, moved) : [],
    });
  },
});

export const rotateItemTool = createTool({
  id: 'rotate_item',
  description: 'Turn a furniture item by some degrees (90 = a quarter turn).',
  inputSchema: z.object({ itemId: ID, degrees: z.number().min(-360).max(360) }),
  execute: async ({ itemId, degrees }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const item = a.turn.doc.items.find((i) => i.id === itemId);
    if (!item) return notFound('item', itemId);
    const rotation =
      (((Math.round(item.rotation + degrees) % 360) + 360) % 360) + 0;
    return stepReply(
      a.turn.apply(`Rotate ${item.catalogId}`, [
        { op: 'item.update', id: itemId, patch: { rotation } },
      ]),
    );
  },
});

export const setMaterialTool = createTool({
  id: 'set_material',
  description:
    "Change looks: a room's floor material, the colour of a room's walls (null = default), or a furniture item's colour.",
  inputSchema: z.object({
    roomId: ID.optional(),
    floor: z.enum(FLOOR_MATERIALS).optional(),
    wallColor: HEX.nullable().optional(),
    itemId: ID.optional(),
    color: HEX.nullable().optional(),
  }),
  execute: async ({ roomId, floor, wallColor, itemId, color }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    const ops: LayoutOp[] = [];
    if (roomId) {
      const room = roomOf(doc, roomId);
      if (!room) return notFound('room', roomId);
      if (floor && floor !== room.floor) {
        ops.push({ op: 'room.update', id: roomId, patch: { floor } });
      }
      if (wallColor !== undefined) {
        for (const wallId of wallsAlongRoom(room, doc.walls)) {
          ops.push({
            op: 'wall.update',
            id: wallId,
            patch: { color: wallColor } as never,
          });
        }
      }
    }
    if (itemId) {
      if (!doc.items.some((i) => i.id === itemId))
        return notFound('item', itemId);
      if (color !== undefined) {
        ops.push({ op: 'item.update', id: itemId, patch: { color } as never });
      }
    }
    return stepReply(a.turn.apply('Materials', ops));
  },
});

// ── Devices ─────────────────────────────────────────────────────────────

export const placeDeviceTool = createTool({
  id: 'place_device',
  description:
    "Place one of this home's devices (id from list_home_devices) in a room, where its kind usually goes: lights and smoke detectors on the ceiling, switches on a wall at 1.1 m, sensors high on a wall…",
  inputSchema: z.object({ deviceId: UUID, roomId: ID }),
  execute: async ({ deviceId, roomId }, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const device = a.turn.devices.find((d) => d.id === deviceId);
    if (!device) {
      return {
        success: false,
        error:
          'That is not a device of this home. Use an id from list_home_devices.',
      };
    }
    const placement = placeDeviceIn(a.turn.doc, roomId, deviceId, device.kind);
    if (!placement) return notFound('room', roomId);
    return stepReply(
      a.turn.apply(device.name.slice(0, 40), [
        { op: 'device.place', placement },
      ]),
    );
  },
});

export const autoPlaceDevicesTool = createTool({
  id: 'auto_place_devices',
  description:
    'Place every unplaced device of this home in the room its name points at ("Luz salón" → the living room). Devices whose names point nowhere, or at several rooms, are listed for you to place with place_device or to ask about.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const res = autoPlaceDevices(a.turn.doc, a.turn.devices);
    const names = new Map(
      a.turn.devices.map((d) => [d.id, d.name.slice(0, 40)]),
    );
    const placed = res.placed.map((p) => ({
      ...p,
      name: names.get(p.deviceId),
    }));
    if (!res.ops.length) {
      return { success: true, placed: [], unmatched: res.unmatched };
    }
    return stepReply(a.turn.apply(`${placed.length} devices placed`, res.ops), {
      placed,
      unmatched: res.unmatched,
    });
  },
});

// ── Checks ──────────────────────────────────────────────────────────────

export const validateLayoutTool = createTool({
  id: 'validate_layout',
  description:
    'Check the draft: errors (it could not be saved) and warnings, plus furniture that collides with walls or other pieces.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    const res = validateLayout(doc);
    const collisions = doc.items
      .map((i) => ({
        id: i.id,
        catalogId: i.catalogId,
        with: itemCollisions(doc, i),
      }))
      .filter((c) => c.with.length > 0)
      .slice(0, 30);
    return {
      success: true,
      valid: res.ok,
      errors: res.ok ? [] : res.errors.slice(0, 20),
      warnings: (res.warnings ?? []).slice(0, 20),
      collisions,
    };
  },
});

export const checkCoverageTool = createTool({
  id: 'check_coverage',
  description:
    'Lights, smoke detectors and motion sensors each room usually has and lacks, and how many devices of the home are not placed yet: suggestions for the user.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const a = layoutAccess(context);
    if (!a.ok) return a.denied;
    const doc = a.turn.doc;
    const placed = new Set(doc.devices.map((d) => d.deviceId));
    return {
      success: true,
      gaps: checkCoverage(doc, a.turn.devices),
      unplacedDevices: a.turn.devices.filter((d) => !placed.has(d.id)).length,
    };
  },
});

/** Every tool of the design assistant, by the name the model sees. */
export const layoutTools = {
  layout_summary: layoutSummaryTool,
  inspect_entity: inspectEntityTool,
  catalog_search: catalogSearchTool,
  list_home_devices: listHomeDevicesTool,
  create_from_program: createFromProgramTool,
  add_room: addRoomTool,
  resize_room: resizeRoomTool,
  add_opening: addOpeningTool,
  add_level: addLevelTool,
  remove_entity: removeEntityTool,
  furnish_room: furnishRoomTool,
  place_item: placeItemTool,
  move_item: moveItemTool,
  rotate_item: rotateItemTool,
  set_material: setMaterialTool,
  place_device: placeDeviceTool,
  auto_place_devices: autoPlaceDevicesTool,
  validate_layout: validateLayoutTool,
  check_coverage: checkCoverageTool,
};
