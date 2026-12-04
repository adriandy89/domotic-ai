import { centroid, polygonArea, polygonBounds } from './geometry';
import type { LayoutOp } from './ops';
import { mountFor, roomAt } from './placement';
import {
  freeSpans,
  freeWallLengths,
  roomEdges,
  sharedSpan,
  type Side,
} from './solver';
import { wallsAlongRoom } from './walls';
import type {
  DeviceKind,
  DevicePlacement,
  HomeLayoutDoc,
  Room,
  RoomKind,
  Vec2,
} from './types';

/**
 * What the design assistant reads and checks: a compact digest of the home,
 * the sensors a room usually lacks, and where a device goes by its name.
 * Device names are the users' own text: they are cut short and only ever
 * shown as data.
 */

/** A device of the home, as the assistant knows it. */
export interface DeviceInfo {
  id: string;
  name: string;
  kind: DeviceKind;
}

const NAME_CAP = 40;
const cut = (s: string) =>
  s.length > NAME_CAP ? `${s.slice(0, NAME_CAP - 1)}…` : s;
const m2 = (v: number) => Math.round(v * 10) / 10;
const m = (v: number) => Math.round(v * 100) / 100;
const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;

export interface RoomDigest {
  id: string;
  level: string;
  name: string;
  kind: RoomKind;
  /** m². */
  area: number;
  /** Width (x) and depth (z) of its bounding box, m. */
  size: [number, number];
  /** [minX, minZ, maxX, maxZ]. */
  bounds: [number, number, number, number];
  /** Rooms sharing a wall with it, and whether a door joins them. */
  neighbours: { id: string; door: boolean }[];
  /** Longest free stretch of wall per side for furniture, m. */
  freeWall: Record<Side, number>;
  openings: {
    id: string;
    wall: string;
    kind: string;
    side: Side;
    width: number;
  }[];
  items: { id: string; catalogId: string }[];
  devices: { id: string; name: string; kind: DeviceKind }[];
}

export interface LayoutDigest {
  levels: { id: string; name: string; elevation: number; height: number }[];
  rooms: RoomDigest[];
  /** The home's devices with no place in 3D yet. */
  unplacedDevices: { id: string; name: string; kind: DeviceKind }[];
  totals: { rooms: number; area: number; items: number; placedDevices: number };
}

/** The home in a few lines of JSON: what the assistant reads first. */
export function summarize(
  doc: HomeLayoutDoc,
  devices: readonly DeviceInfo[],
): LayoutDigest {
  const info = new Map(devices.map((d) => [d.id, d]));
  const placed = new Set(doc.devices.map((d) => d.deviceId));
  const rooms = doc.rooms.map((room): RoomDigest => {
    const b = polygonBounds(room.polygon);
    const edges = roomEdges(doc, room);
    const mine = new Set(wallsAlongRoom(room, doc.walls));
    const neighbours = doc.rooms
      .filter((o) => o.id !== room.id && o.levelId === room.levelId)
      .filter((o) =>
        edges.some((e) =>
          roomEdges(doc, o).some((oe) => {
            const span = sharedSpan(e, oe);
            return span !== null && span[1] - span[0] >= 0.3;
          }),
        ),
      )
      .map((o) => {
        const theirs = new Set(wallsAlongRoom(o, doc.walls));
        const door = doc.walls.some(
          (w) =>
            mine.has(w.id) &&
            theirs.has(w.id) &&
            w.openings.some((op) => op.kind !== 'window'),
        );
        return { id: o.id, door };
      });
    const openings = edges.flatMap((e) =>
      e.walls.flatMap((w) =>
        w.openings.map((o) => ({
          id: o.id,
          wall: w.id,
          kind: o.kind,
          side: e.side,
          width: o.width,
        })),
      ),
    );
    const inRoom = <T extends { levelId: string }>(
      list: T[],
      at: (x: T) => Vec2,
    ) =>
      list.filter(
        (x) =>
          x.levelId === room.levelId &&
          roomAt(doc, room.levelId, at(x)) === room.id,
      );
    return {
      id: room.id,
      level: room.levelId,
      name: room.name,
      kind: room.kind,
      area: m2(polygonArea(room.polygon)),
      size: [m(b.maxX - b.minX), m(b.maxZ - b.minZ)],
      bounds: [m(b.minX), m(b.minZ), m(b.maxX), m(b.maxZ)],
      neighbours,
      freeWall: freeWallLengths(doc, room),
      openings: openings.filter(
        (o, i) => openings.findIndex((p) => p.id === o.id) === i,
      ),
      items: inRoom(doc.items, (i) => [i.position[0], i.position[2]]).map(
        (i) => ({ id: i.id, catalogId: i.catalogId }),
      ),
      devices: inRoom(doc.devices, (d) => [d.position[0], d.position[2]]).map(
        (d) => {
          const dev = info.get(d.deviceId);
          return {
            id: d.deviceId,
            name: cut(dev?.name ?? '?'),
            kind: dev?.kind ?? 'other',
          };
        },
      ),
    };
  });
  return {
    levels: doc.levels.map((l) => ({
      id: l.id,
      name: l.name,
      elevation: l.elevation,
      height: l.height,
    })),
    rooms,
    unplacedDevices: devices
      .filter((d) => !placed.has(d.id))
      .map((d) => ({ id: d.id, name: cut(d.name), kind: d.kind })),
    totals: {
      rooms: rooms.length,
      area: m2(rooms.reduce((s, r) => s + r.area, 0)),
      items: doc.items.length,
      placedDevices: doc.devices.length,
    },
  };
}

/** What each kind of room usually has. */
const NEEDS: Record<RoomKind, readonly DeviceKind[]> = {
  living: ['light', 'smoke', 'motion'],
  kitchen: ['light', 'smoke'],
  dining: ['light'],
  bedroom: ['light', 'smoke'],
  bathroom: ['light'],
  toilet: ['light'],
  hall: ['light', 'smoke', 'motion'],
  office: ['light'],
  laundry: ['light'],
  storage: [],
  garage: ['light'],
  terrace: [],
  other: ['light'],
};

export interface CoverageGap {
  roomId: string;
  roomName: string;
  need: DeviceKind;
}

/**
 * Lights, smoke and motion sensors a room usually has and this one lacks
 * (placed devices of that kind inside it), as suggestions.
 */
export function checkCoverage(
  doc: HomeLayoutDoc,
  devices: readonly DeviceInfo[],
): CoverageGap[] {
  const kindOf = new Map(devices.map((d) => [d.id, d.kind]));
  const gaps: CoverageGap[] = [];
  for (const room of doc.rooms) {
    const have = new Set(
      doc.devices
        .filter(
          (d) =>
            d.levelId === room.levelId &&
            roomAt(doc, room.levelId, [d.position[0], d.position[2]]) ===
              room.id,
        )
        .map((d) => kindOf.get(d.deviceId))
        .filter((k): k is DeviceKind => k !== undefined),
    );
    for (const need of NEEDS[room.kind] ?? []) {
      if (!have.has(need)) {
        gaps.push({ roomId: room.id, roomName: room.name, need });
      }
    }
  }
  return gaps;
}

/** Lowercase, no accents, words separated by single spaces. */
export function foldName(text: string): string {
  return ` ${text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

/** Words that name a kind of room, in Spanish, English and French. */
const KIND_WORDS: Record<RoomKind, readonly string[]> = {
  living: ['salon', 'sala', 'living', 'lounge', 'sejour'],
  kitchen: ['cocina', 'kitchen', 'cuisine'],
  dining: ['comedor', 'dining', 'salle a manger'],
  bedroom: [
    'dormitorio',
    'habitacion',
    'cuarto',
    'bedroom',
    'chambre',
    'recamara',
  ],
  bathroom: ['bano', 'bathroom', 'bath', 'salle de bain', 'salle de bains'],
  toilet: ['aseo', 'wc', 'toilet', 'toilettes'],
  hall: [
    'pasillo',
    'entrada',
    'recibidor',
    'hall',
    'hallway',
    'entry',
    'couloir',
    'entree',
  ],
  office: ['despacho', 'oficina', 'estudio', 'office', 'study', 'bureau'],
  laundry: ['lavadero', 'laundry', 'buanderie'],
  storage: ['trastero', 'despensa', 'storage', 'pantry', 'cellier'],
  garage: ['garaje', 'garage', 'cochera'],
  terrace: [
    'terraza',
    'balcon',
    'patio',
    'jardin',
    'terrace',
    'balcony',
    'garden',
    'terrasse',
  ],
  other: [],
};

/**
 * The rooms a name may point at: those whose own name it holds (the
 * longest such names: "Luz Dormitorio 2" → "Dormitorio 2"), else those of
 * a kind it names ("lampe chambre" → every bedroom).
 */
export function roomCandidates(doc: HomeLayoutDoc, name: string): Room[] {
  const folded = foldName(name);
  let best: Room[] = [];
  let bestLength = 0;
  for (const room of doc.rooms) {
    const own = foldName(room.name);
    if (own.trim() === '' || !folded.includes(own)) continue;
    if (own.length > bestLength) {
      best = [room];
      bestLength = own.length;
    } else if (own.length === bestLength) {
      best.push(room);
    }
  }
  if (best.length > 0) return best;
  const kinds = (Object.keys(KIND_WORDS) as RoomKind[]).filter((k) =>
    KIND_WORDS[k].some((w) => folded.includes(` ${w} `)),
  );
  return doc.rooms.filter((r) => kinds.includes(r.kind));
}

/** The room a device's name points at, or why there is none. */
export function roomForName(
  doc: HomeLayoutDoc,
  name: string,
): { roomId: string } | { reason: 'NO_MATCH' | 'AMBIGUOUS' } {
  const rooms = roomCandidates(doc, name);
  if (rooms.length === 1) return { roomId: rooms[0].id };
  return { reason: rooms.length > 1 ? 'AMBIGUOUS' : 'NO_MATCH' };
}

/** Between a wall's face and what hangs on it, in meters. */
const WALL_GAP = 0.03;

/**
 * Where a device of `kind` goes in a room: the usual mount and height
 * (`mountFor`); on the ceiling or a surface near the middle, on a wall at
 * the middle of the longest free stretch, facing into the room. `slot`
 * spreads several devices of one room apart.
 */
export function placeDeviceIn(
  doc: HomeLayoutDoc,
  roomId: string,
  deviceId: string,
  kind: DeviceKind,
  slot = 0,
): DevicePlacement | null {
  const room = doc.rooms.find((r) => r.id === roomId);
  const level = room && doc.levels.find((l) => l.id === room.levelId);
  if (!room || !level) return null;
  const { mount, height } = mountFor(kind, level.height);
  const step = 0.3 * slot;
  if (mount === 'wall') {
    let best: { p: Vec2; rotation: number; length: number } | null = null;
    for (const edge of roomEdges(doc, room)) {
      if (!edge.walls.length) continue;
      const inset = Math.max(...edge.walls.map((w) => w.thickness / 2));
      for (const [from, to] of freeSpans(doc, room, edge, {
        depth: 0.1,
        height: Math.min(height + 0.1, level.height),
        clearance: 0,
      })) {
        if (best && to - from <= best.length) continue;
        const t = Math.min(to - 0.1, (from + to) / 2 + step);
        const out = inset + WALL_GAP;
        best = {
          p: [
            edge.a[0] + edge.u[0] * t + edge.inward[0] * out,
            edge.a[1] + edge.u[1] * t + edge.inward[1] * out,
          ],
          rotation:
            (Math.round(
              (Math.atan2(edge.inward[0], edge.inward[1]) * 180) / Math.PI,
            ) +
              360) %
            360,
          length: to - from,
        };
      }
    }
    if (best) {
      return {
        deviceId,
        levelId: level.id,
        position: [mm(best.p[0]), height, mm(best.p[1])],
        mount,
        rotation: best.rotation,
      };
    }
  }
  const c = centroid(room.polygon);
  const b = polygonBounds(room.polygon);
  const x = Math.min(b.maxX - 0.2, c[0] + step);
  return {
    deviceId,
    levelId: level.id,
    position: [mm(x), height, mm(c[1])],
    mount: mount === 'wall' ? 'surface' : mount,
    rotation: 0,
  };
}

export interface AutoPlacement {
  ops: LayoutOp[];
  placed: { deviceId: string; roomId: string }[];
  unmatched: {
    deviceId: string;
    name: string;
    reason: 'NO_MATCH' | 'AMBIGUOUS';
  }[];
}

/**
 * Places the home's unplaced devices in the room their name points at
 * ("Luz salón" → the living room). Devices whose name points nowhere, or at
 * several rooms, stay unplaced and are listed with the reason.
 */
export function autoPlaceDevices(
  doc: HomeLayoutDoc,
  devices: readonly DeviceInfo[],
): AutoPlacement {
  const placed = new Set(doc.devices.map((d) => d.deviceId));
  const perRoom = new Map<string, number>();
  const out: AutoPlacement = { ops: [], placed: [], unmatched: [] };
  for (const device of devices) {
    if (placed.has(device.id)) continue;
    const match = roomForName(doc, device.name);
    if ('reason' in match) {
      out.unmatched.push({
        deviceId: device.id,
        name: cut(device.name),
        reason: match.reason,
      });
      continue;
    }
    const slot = perRoom.get(match.roomId) ?? 0;
    const placement = placeDeviceIn(
      doc,
      match.roomId,
      device.id,
      device.kind,
      slot,
    );
    if (!placement) continue;
    perRoom.set(match.roomId, slot + 1);
    out.ops.push({ op: 'device.place', placement });
    out.placed.push({ deviceId: device.id, roomId: match.roomId });
  }
  return out;
}
