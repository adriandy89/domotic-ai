import { fitOpening, freshId } from './edit';
import { EPS, polygonBounds } from './geometry';
import { applyOps, type LayoutOp } from './ops';
import { roomEdges, sharedSpan, type RoomEdge, type Side } from './solver';
import { LIMITS, ROOM_KINDS } from './types';
import type {
  FloorMaterial,
  HomeLayoutDoc,
  Opening,
  Room,
  RoomKind,
  Vec2,
  Wall,
} from './types';

/**
 * From a programme ("a 24 m² living room next to the kitchen, two
 * bedrooms off the hall…") to rooms, walls, doors and windows: the design
 * assistant describes the home, this lays it out. Deterministic rectangular
 * packing in rows; adjacency is best effort and reported when not met.
 */

export interface ProgramRoom {
  name: string;
  kind: RoomKind;
  /** Target floor area, m². */
  area: number;
  /** Names of rooms of the programme it should open onto. */
  adjacentTo?: string[];
}

export type PackResult =
  | {
      ok: true;
      ops: LayoutOp[];
      rooms: { id: string; name: string; kind: RoomKind; area: number }[];
      /** Requested neighbours that could not share a wall. */
      unmet: [string, string][];
    }
  | { ok: false; code: string; message: string };

export const PROGRAM_LIMITS = { rooms: 12, minArea: 2, maxArea: 200 } as const;

/** Floor a new room of that kind gets. */
export function defaultFloor(kind: RoomKind): FloorMaterial {
  switch (kind) {
    case 'bathroom':
    case 'toilet':
    case 'kitchen':
    case 'laundry':
      return 'tile';
    case 'garage':
    case 'storage':
      return 'concrete';
    case 'terrace':
      return 'stone';
    default:
      return 'wood';
  }
}

const STEP = 0.05;
const snap = (v: number): number =>
  Math.round(Math.round(v / STEP) * STEP * 1000) / 1000 + 0;
const area2 = (v: number): number => Math.round(v * 100) / 100;

/** A room narrower than this in its row is stacked with the next one. */
const NARROW = 1.6;
const DOOR = { width: 0.8, height: 2.1 };
const ENTRY = { width: 0.9, height: 2.1 };
/** Rooms that get a window on their longest outside wall. */
const WINDOWED: readonly RoomKind[] = [
  'living',
  'kitchen',
  'dining',
  'bedroom',
  'office',
  'bathroom',
];

const refuse = (code: string, message: string): PackResult => ({
  ok: false,
  code,
  message,
});

function check(
  doc: HomeLayoutDoc,
  program: readonly ProgramRoom[],
): string | null {
  // Checked through `unknown`: Array.isArray would make the list `any[]`.
  const list: unknown = program;
  if (!Array.isArray(list) || list.length === 0) {
    return 'The programme has no rooms';
  }
  if (program.length > PROGRAM_LIMITS.rooms) {
    return `At most ${PROGRAM_LIMITS.rooms} rooms at a time`;
  }
  if (doc.rooms.length + program.length > LIMITS.rooms) {
    return `A home has at most ${LIMITS.rooms} rooms`;
  }
  const names = new Set<string>();
  for (const r of program) {
    const name = typeof r?.name === 'string' ? r.name.trim() : '';
    if (!name || name.length > LIMITS.nameLength) {
      return `Every room needs a name of 1-${LIMITS.nameLength} characters`;
    }
    if (names.has(name)) return `Two rooms are called "${name}"`;
    names.add(name);
    if (!(ROOM_KINDS as readonly string[]).includes(r.kind)) {
      return `Unknown room kind "${String(r.kind)}"`;
    }
    if (
      typeof r.area !== 'number' ||
      !Number.isFinite(r.area) ||
      r.area < PROGRAM_LIMITS.minArea ||
      r.area > PROGRAM_LIMITS.maxArea
    ) {
      return `"${name}": the area must be ${PROGRAM_LIMITS.minArea}-${PROGRAM_LIMITS.maxArea} m²`;
    }
  }
  for (const r of program) {
    for (const other of r.adjacentTo ?? []) {
      if (typeof other !== 'string' || !names.has(other.trim())) {
        return `"${r.name.trim()}" is next to "${String(other)}", which is not in the programme`;
      }
    }
  }
  return null;
}

/** Who should open onto whom, both ways, by programme index. */
function linksOf(program: readonly ProgramRoom[]): Set<number>[] {
  const index = new Map(program.map((r, i) => [r.name.trim(), i]));
  const links: Set<number>[] = program.map(() => new Set<number>());
  program.forEach((r, i) => {
    for (const other of r.adjacentTo ?? []) {
      const j = index.get(other.trim());
      if (j === undefined || j === i) continue;
      links[i].add(j);
      links[j].add(i);
    }
  });
  return links;
}

/** The order rooms are laid out in: neighbours stay close in the rows. */
function layoutOrder(program: readonly ProgramRoom[]): number[] {
  const links = linksOf(program);
  const rank = (i: number) =>
    links[i].size * 10 +
    (program[i].kind === 'hall' ? 2 : program[i].kind === 'living' ? 1 : 0);
  const order: number[] = [];
  const seen = new Set<number>();
  const starts = program
    .map((_, i) => i)
    .sort((a, b) => rank(b) - rank(a) || a - b);
  for (const start of starts) {
    if (seen.has(start)) continue;
    const queue = [start];
    seen.add(start);
    while (queue.length) {
      const i = queue.shift() as number;
      order.push(i);
      for (const j of [...links[i]].sort((a, b) => a - b)) {
        if (!seen.has(j)) {
          seen.add(j);
          queue.push(j);
        }
      }
    }
  }
  return order;
}

interface Rect {
  index: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/**
 * Rooms in rows inside a `width` × `depth` box at (x, z), in the given
 * order: rows of about the same area, every other one running back so
 * the sequence stays adjacent; a narrow room shares a column with the next.
 */
function rowsInto(
  program: readonly ProgramRoom[],
  order: number[],
  box: { x: number; z: number; width: number; depth: number },
): Rect[] {
  const total = order.reduce((sum, i) => sum + program[i].area, 0);
  const rows = Math.max(
    1,
    Math.min(3, order.length, Math.round(box.depth / 4)),
  );
  const lines: number[][] = [];
  let line: number[] = [];
  let sum = 0;
  const target = total / rows;
  order.forEach((i, k) => {
    const left = order.length - k;
    const rowsLeft = rows - lines.length;
    const a = program[i].area;
    if (
      line.length > 0 &&
      lines.length < rows - 1 &&
      (sum + a / 2 > target || left < rowsLeft)
    ) {
      lines.push(line);
      line = [];
      sum = 0;
    }
    line.push(i);
    sum += a;
  });
  lines.push(line);

  const rects: Rect[] = [];
  let z = box.z;
  const zEndAll = snap(box.z + box.depth);
  const xEndAll = snap(box.x + box.width);
  lines.forEach((row, r) => {
    const cells = r % 2 === 1 ? [...row].reverse() : row;
    const rowArea = cells.reduce((s, i) => s + program[i].area, 0);
    const depth = rowArea / box.width;
    const z0 = snap(z);
    const z1 = r === lines.length - 1 ? zEndAll : snap(z + depth);
    const columns: number[][] = [];
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      const next = cells[k + 1];
      if (
        next !== undefined &&
        program[i].area / depth < NARROW &&
        program[next].area / depth < NARROW * 1.5
      ) {
        columns.push([i, next]);
        k++;
      } else {
        columns.push([i]);
      }
    }
    let x = box.x;
    columns.forEach((col, c) => {
      const colArea = col.reduce((s, i) => s + program[i].area, 0);
      const x0 = snap(x);
      x += colArea / depth;
      const x1 = c === columns.length - 1 ? xEndAll : snap(x);
      let zc = z0;
      col.forEach((i, k) => {
        const zEnd =
          k === col.length - 1
            ? z1
            : snap(zc + program[i].area / Math.max(x1 - x0, EPS));
        rects.push({ index: i, x0, z0: zc, x1, z1: zEnd });
        zc = zEnd;
      });
    });
    z = z1;
  });
  return rects;
}

/** Rows across a footprint about 1.5 times wider than deep. */
function pack(program: readonly ProgramRoom[], order: number[]): Rect[] {
  const total = order.reduce((sum, i) => sum + program[i].area, 0);
  const width = Math.sqrt(total * 1.5);
  return rowsInto(program, order, { x: 0, z: 0, width, depth: total / width });
}

/** Rooms stacked from `z` down, each across the whole column. */
function stack(
  program: readonly ProgramRoom[],
  rooms: number[],
  x0: number,
  x1: number,
  z: number,
  zEnd: number,
): Rect[] {
  const rects: Rect[] = [];
  let zc = z;
  rooms.forEach((i, k) => {
    const z1 =
      k === rooms.length - 1
        ? zEnd
        : snap(zc + program[i].area / Math.max(x1 - x0, EPS));
    rects.push({ index: i, x0, z0: snap(zc), x1, z1 });
    zc = z1;
  });
  return rects;
}

/**
 * A flat around its hall: the hall is a corridor with rooms on both sides
 * opening onto it, and at its end the main room (living or dining), with
 * the rooms that do not open onto the hall stacked or in rows beyond it.
 */
function packCorridor(
  program: readonly ProgramRoom[],
  order: number[],
  hall: number,
  links: Set<number>[],
): Rect[] {
  const area = (rooms: number[]) =>
    rooms.reduce((sum, i) => sum + program[i].area, 0);
  const neighbours = order.filter((i) => links[hall].has(i));
  // The room at the end of the corridor: the biggest living or dining room
  // off the hall, if any.
  const front =
    neighbours
      .filter((i) => ['living', 'dining'].includes(program[i].kind))
      .sort((a, b) => program[b].area - program[a].area || a - b)[0] ?? null;
  const sides = neighbours.filter((i) => i !== front);
  const rest = order.filter(
    (i) => i !== hall && i !== front && !sides.includes(i),
  );

  // Two sides of about the same area; rooms that also open onto the front
  // room go last, next to it.
  const north: number[] = [];
  const south: number[] = [];
  for (const i of [...sides].sort(
    (a, b) => program[b].area - program[a].area || a - b,
  )) {
    (area(north) <= area(south) ? north : south).push(i);
  }
  const byFront = (list: number[]) =>
    list
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))
      .sort(
        (a, b) =>
          Number(front !== null && links[a].has(front)) -
          Number(front !== null && links[b].has(front)),
      );
  byFront(north);
  byFront(south);

  const hallArea = program[hall].area;
  const widest = Math.max(area(north), area(south));
  const wanted = widest > 0 ? widest / 3.5 : hallArea / 1.2;
  const corridor = Math.min(1.8, Math.max(1.1, hallArea / wanted));
  const length = hallArea / corridor;
  const dn = area(north) / length;
  const ds = area(south) / length;
  const zHall = snap(dn);
  const zSouth = snap(dn + corridor);
  const depth = snap(dn + corridor + ds);
  const xEnd = snap(length);

  const rects: Rect[] = [
    { index: hall, x0: 0, z0: zHall, x1: xEnd, z1: zSouth },
  ];
  const side = (rooms: number[], z0: number, z1: number) => {
    let x = 0;
    rooms.forEach((i, k) => {
      const x0 = snap(x);
      x += program[i].area / Math.max(z1 - z0, EPS);
      const x1 = k === rooms.length - 1 ? xEnd : snap(x);
      rects.push({ index: i, x0, z0, x1, z1 });
    });
  };
  if (north.length) side(north, 0, zHall);
  if (south.length) side(south, zSouth, depth);

  if (front === null) {
    if (rest.length) {
      rects.push(
        ...rowsInto(program, rest, {
          x: xEnd,
          z: 0,
          width: area(rest) / depth,
          depth,
        }),
      );
    }
    return rects;
  }
  // Stacked under the front room, when that keeps it against the corridor
  // and the block not too wide; else the front room takes the full depth.
  const blockWidth = (program[front].area + area(rest)) / depth;
  const frontDepth = program[front].area / blockWidth;
  const stacked =
    rest.length === 0 ||
    (frontDepth >= zSouth + 0.2 &&
      blockWidth <= 7 &&
      rest.every((i) => program[i].area / blockWidth >= 1.8));
  if (stacked) {
    rects.push(
      ...stack(
        program,
        [front, ...rest],
        xEnd,
        snap(xEnd + blockWidth),
        0,
        depth,
      ),
    );
    return rects;
  }
  const frontEnd = snap(xEnd + program[front].area / depth);
  rects.push({ index: front, x0: xEnd, z0: 0, x1: frontEnd, z1: depth });
  rects.push(
    ...rowsInto(program, rest, {
      x: frontEnd,
      z: 0,
      width: area(rest) / depth,
      depth,
    }),
  );
  return rects;
}

/** The parts of an edge no other room of the level lies against. */
function outsideSpans(doc: HomeLayoutDoc, room: Room, edge: RoomEdge) {
  const covered: [number, number][] = [];
  for (const other of doc.rooms) {
    if (other.id === room.id || other.levelId !== room.levelId) continue;
    for (const e of roomEdges(doc, other)) {
      const span = sharedSpan(edge, e);
      if (span) covered.push(span);
    }
  }
  covered.sort((p, q) => p[0] - q[0]);
  const free: [number, number][] = [];
  let cursor = 0;
  for (const [lo, hi] of covered) {
    if (lo > cursor + EPS) free.push([cursor, lo]);
    cursor = Math.max(cursor, hi);
  }
  if (edge.length > cursor + EPS) free.push([cursor, edge.length]);
  return free;
}

/**
 * An opening of `width` centred at `t` along `edge`, on the wall there,
 * kept inside [lo, hi]; null when it does not fit.
 */
function openingOn(
  edge: RoomEdge,
  lo: number,
  hi: number,
  width: number,
): { wall: Wall; offset: number } | null {
  const point = (t: number): Vec2 => [
    edge.a[0] + edge.u[0] * t,
    edge.a[1] + edge.u[1] * t,
  ];
  for (const w of edge.walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (len < EPS) continue;
    const wu: Vec2 = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
    const along = (p: Vec2) =>
      (p[0] - w.a[0]) * wu[0] + (p[1] - w.a[1]) * wu[1];
    // The stretch [lo, hi] in this wall's own terms, inside the wall.
    const p = along(point(lo));
    const q = along(point(hi));
    const from = Math.max(0, Math.min(p, q)) + 0.1;
    const to = Math.min(len, Math.max(p, q)) - 0.1;
    if (to - from + EPS < width) continue;
    const fit = fitOpening(w, (from + to) / 2, width);
    if ('error' in fit) continue;
    if (fit.offset < from - EPS || fit.offset + width > to + EPS) continue;
    return { wall: w, offset: fit.offset };
  }
  return null;
}

export type OpeningSpec = Omit<Opening, 'id' | 'offset'>;

/**
 * An opening (a door, usually) in the wall two rooms share, centred on the
 * longest stretch they share; null when they share too little wall.
 */
export function openingBetween(
  doc: HomeLayoutDoc,
  roomA: string,
  roomB: string,
  spec: OpeningSpec,
): LayoutOp | null {
  const ra = doc.rooms.find((r) => r.id === roomA);
  const rb = doc.rooms.find((r) => r.id === roomB);
  if (!ra || !rb || ra.levelId !== rb.levelId || ra.id === rb.id) return null;
  const spans = roomEdges(doc, ra)
    .flatMap((edge) =>
      roomEdges(doc, rb).map((other) => ({
        edge,
        span: sharedSpan(edge, other),
      })),
    )
    .filter(
      (x): x is { edge: RoomEdge; span: [number, number] } => x.span !== null,
    )
    .sort((p, q) => q.span[1] - q.span[0] - (p.span[1] - p.span[0]));
  for (const { edge, span } of spans) {
    const spot = openingOn(edge, span[0], span[1], spec.width);
    if (spot) {
      return {
        op: 'opening.add',
        wallId: spot.wall.id,
        opening: { id: freshId(doc, 'o'), offset: spot.offset, ...spec },
      };
    }
  }
  return null;
}

/**
 * An opening on the longest stretch of a room's outside walls (no other
 * room behind), on one compass side if given; null when there is none.
 */
export function openingOutside(
  doc: HomeLayoutDoc,
  roomId: string,
  spec: OpeningSpec,
  side?: Side,
): LayoutOp | null {
  const room = doc.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const outside = roomEdges(doc, room)
    .filter((edge) => !side || edge.side === side)
    .flatMap((edge) =>
      outsideSpans(doc, room, edge).map((span) => ({ edge, span })),
    )
    .sort((p, q) => q.span[1] - q.span[0] - (p.span[1] - p.span[0]));
  for (const { edge, span } of outside) {
    const spot = openingOn(edge, span[0], span[1], spec.width);
    if (spot) {
      return {
        op: 'opening.add',
        wallId: spot.wall.id,
        opening: { id: freshId(doc, 'o'), offset: spot.offset, ...spec },
      };
    }
  }
  return null;
}

/**
 * The rooms, walls and openings of a programme, as ops for `applyOps`
 * (already checked against `doc`: they apply as they are). New rooms go at
 * `origin`, by default at 0,0 on an empty level or east of what is there.
 */
export function packProgram(
  doc: HomeLayoutDoc,
  program: readonly ProgramRoom[],
  options: { levelId?: string; origin?: Vec2 } = {},
): PackResult {
  const problem = check(doc, program);
  if (problem) return refuse('INVALID_PROGRAM', problem);
  const level = options.levelId
    ? doc.levels.find((l) => l.id === options.levelId)
    : doc.levels[0];
  if (!level) {
    return refuse('NOT_FOUND', `No level "${String(options.levelId)}"`);
  }

  let origin: Vec2 = options.origin ?? [0, 0];
  if (!options.origin) {
    const there = doc.rooms
      .filter((r) => r.levelId === level.id)
      .flatMap((r) => r.polygon);
    if (there.length) {
      const b = polygonBounds(there);
      origin = [Math.ceil((b.maxX + 1) / 0.25) * 0.25, b.minZ];
    }
  }

  const order = layoutOrder(program);
  const links = linksOf(program);
  // A hall that rooms open onto becomes a corridor; otherwise rows.
  const hall = order.find(
    (i) => program[i].kind === 'hall' && links[i].size >= 2,
  );
  const rects = (
    hall !== undefined
      ? packCorridor(program, order, hall, links)
      : pack(program, order)
  ).sort((p, q) => p.z0 - q.z0 || p.x0 - q.x0);

  let work = doc;
  const ops: LayoutOp[] = [];
  const apply = (op: LayoutOp): string | null => {
    const { doc: next, results } = applyOps(work, [op]);
    const r = results[0];
    if (!r.ok) return `${r.code}: ${r.message}`;
    work = next;
    ops.push(op);
    return null;
  };

  const idOf = new Map<number, string>();
  for (const rect of rects) {
    const spec = program[rect.index];
    const id = freshId(work, 'r');
    const [ox, oz] = origin;
    const at = (x: number, z: number): Vec2 => [snap(ox + x), snap(oz + z)];
    const room: Room = {
      id,
      levelId: level.id,
      name: spec.name.trim(),
      kind: spec.kind,
      polygon: [
        at(rect.x0, rect.z0),
        at(rect.x1, rect.z0),
        at(rect.x1, rect.z1),
        at(rect.x0, rect.z1),
      ],
      floor: defaultFloor(spec.kind),
    };
    const failed = apply({ op: 'room.add', room, withWalls: true });
    if (failed) return refuse('PACK_FAILED', failed);
    idOf.set(rect.index, id);
  }

  const roomById = (id: string) => work.rooms.find((r) => r.id === id) as Room;
  const doorHeight = (h: number) => Math.min(h, level.height - 0.1);
  /** Applies an opening op if there is one; whether it landed. */
  const put = (op: LayoutOp | null): boolean => !!op && apply(op) === null;
  const doorBetween = (a: string, b: string): boolean =>
    put(
      openingBetween(work, a, b, {
        kind: 'door',
        width: DOOR.width,
        height: doorHeight(DOOR.height),
        sill: 0,
      }),
    );

  // 1. The doors asked for.
  const names = new Map(program.map((r, i) => [r.name.trim(), i]));
  const linked = new Set<string>();
  const unmet: [string, string][] = [];
  const joined = new Map<number, number>(); // union-find over room indexes
  const root = (i: number): number => {
    let r = i;
    while (joined.has(r) && joined.get(r) !== r) r = joined.get(r) as number;
    return r;
  };
  const join = (i: number, j: number) => joined.set(root(i), root(j));
  program.forEach((r, i) => {
    for (const other of r.adjacentTo ?? []) {
      const j = names.get(other.trim()) as number;
      if (i === j) continue;
      const key = [Math.min(i, j), Math.max(i, j)].join('|');
      if (linked.has(key)) continue;
      linked.add(key);
      if (doorBetween(idOf.get(i) as string, idOf.get(j) as string)) {
        join(i, j);
      } else {
        unmet.push([r.name.trim(), program[j].name.trim()]);
      }
    }
  });

  // 2. Every room reachable: a door to a neighbour already connected to the
  // hub (the first room laid out), preferring halls and living rooms.
  const hub = order[0];
  const preference = (i: number) =>
    program[i].kind === 'hall' ? 0 : program[i].kind === 'living' ? 1 : 2;
  for (let pass = 0; pass < program.length; pass++) {
    let progress = false;
    for (const i of order) {
      if (root(i) === root(hub)) continue;
      const candidates = order
        .filter((j) => root(j) === root(hub))
        .sort((p, q) => preference(p) - preference(q));
      for (const j of candidates) {
        if (doorBetween(idOf.get(i) as string, idOf.get(j) as string)) {
          join(i, j);
          progress = true;
          break;
        }
      }
    }
    if (!progress) break;
  }

  // 3. The entrance: on an outside wall of the hall, the living room or the
  // first room that has one.
  const entryOrder = [...order].sort((p, q) => preference(p) - preference(q));
  for (const i of entryOrder) {
    const placed = put(
      openingOutside(work, idOf.get(i) as string, {
        kind: 'door',
        width: ENTRY.width,
        height: doorHeight(ENTRY.height),
        sill: 0,
        hinge: 'left',
      }),
    );
    if (placed) break;
  }

  // 4. Windows on the longest outside stretch of the rooms that want one.
  for (const i of order) {
    const kind = program[i].kind;
    if (!WINDOWED.includes(kind)) continue;
    const small = kind === 'bathroom';
    const sill = small ? 1.4 : 0.9;
    const height = Math.min(small ? 0.6 : 1.2, level.height - sill - 0.2);
    if (height < 0.3) continue;
    put(
      openingOutside(work, idOf.get(i) as string, {
        kind: 'window',
        width: small ? 0.6 : 1.2,
        height,
        sill,
      }),
    );
  }

  return {
    ok: true,
    ops,
    rooms: rects.map((rect) => {
      const id = idOf.get(rect.index) as string;
      const room = roomById(id);
      const b = polygonBounds(room.polygon);
      return {
        id,
        name: room.name,
        kind: room.kind,
        area: area2((b.maxX - b.minX) * (b.maxZ - b.minZ)),
      };
    }),
    unmet,
  };
}
