import type { CatalogId } from './catalog';
import { EPS } from './geometry';
import { applyOps } from './ops';
import type { LayoutOp } from './ops';
import type {
  FloorMaterial,
  HomeLayoutDoc,
  Level,
  OpeningKind,
  RoomKind,
  Vec2,
} from './types';
import { mergeRoomWalls } from './walls';

/**
 * Ready-made homes to start from. They are written in world coordinates and
 * built ONLY through `applyOps` (walls from `mergeRoomWalls`, each door or
 * window on the wall that holds its centre), so they also exercise the engine.
 */

export const TEMPLATE_IDS = ['studio', 'flat-2br', 'house-3br'] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/** How rooms and levels are named (the web passes translated labels). */
export interface TemplateLabels {
  /** `n` counts rooms of that kind: 1 for the first bedroom, 2 for the next… */
  room: (kind: RoomKind, n: number) => string;
  level: (index: number) => string;
}

const ROOM_NAMES_EN: Record<RoomKind, string> = {
  living: 'Living room',
  kitchen: 'Kitchen',
  dining: 'Dining room',
  bedroom: 'Bedroom',
  bathroom: 'Bathroom',
  toilet: 'Toilet',
  hall: 'Hall',
  office: 'Office',
  laundry: 'Laundry',
  storage: 'Storage',
  garage: 'Garage',
  terrace: 'Terrace',
  other: 'Room',
};
const LEVEL_NAMES_EN = [
  'Ground floor',
  'First floor',
  'Second floor',
  'Third floor',
];

const ENGLISH: TemplateLabels = {
  room: (kind, n) => `${ROOM_NAMES_EN[kind]}${n > 1 ? ` ${n}` : ''}`,
  level: (i) => LEVEL_NAMES_EN[i] ?? `Level ${i}`,
};

const INTERIOR = 0.1;
const EXTERIOR = 0.25;

interface RoomSpec {
  id: string;
  level: string;
  kind: RoomKind;
  floor: FloorMaterial;
  /** [x0, z0, x1, z1] */
  rect: [number, number, number, number];
}

interface OpeningSpec {
  level: string;
  kind: OpeningKind;
  /** Centre of the opening, on a wall. */
  at: Vec2;
  width: number;
  height?: number;
  sill?: number;
}

interface ItemSpec {
  level: string;
  catalogId: CatalogId;
  at: Vec2;
  rotation: number;
}

interface TemplateSpec {
  levels: { id: string; elevation: number; height: number }[];
  rooms: RoomSpec[];
  openings: OpeningSpec[];
  items: ItemSpec[];
}

const door = (level: string, at: Vec2, width = 0.9): OpeningSpec => ({
  level,
  kind: 'door',
  at,
  width,
});
const gap = (level: string, at: Vec2, width: number): OpeningSpec => ({
  level,
  kind: 'gap',
  at,
  width,
});
const win = (
  level: string,
  at: Vec2,
  width: number,
  sill = 0.9,
  height = 1.2,
): OpeningSpec => ({ level, kind: 'window', at, width, sill, height });
const item = (
  level: string,
  catalogId: CatalogId,
  x: number,
  z: number,
  rotation = 0,
): ItemSpec => ({ level, catalogId, at: [x, z], rotation });

const SPECS: Record<TemplateId, TemplateSpec> = {
  // 8 × 5 m: an open studio, a bathroom and an entrance hall (40 m²).
  studio: {
    levels: [{ id: 'l0', elevation: 0, height: 2.6 }],
    rooms: [
      {
        id: 'living',
        level: 'l0',
        kind: 'living',
        floor: 'wood',
        rect: [0, 0, 5.5, 5],
      },
      {
        id: 'bathroom',
        level: 'l0',
        kind: 'bathroom',
        floor: 'tile',
        rect: [5.5, 0, 8, 2.2],
      },
      {
        id: 'hall',
        level: 'l0',
        kind: 'hall',
        floor: 'tile',
        rect: [5.5, 2.2, 8, 5],
      },
    ],
    openings: [
      door('l0', [6.75, 5]),
      door('l0', [5.5, 3.4], 0.8),
      door('l0', [6.65, 2.2], 0.7),
      win('l0', [1.5, 0], 1.0, 1.1, 1.0),
      win('l0', [4.1, 0], 1.4),
      win('l0', [0, 1.4], 1.2),
      win('l0', [8, 0.9], 0.6, 1.4, 0.6),
    ],
    items: [
      item('l0', 'kitchen-counter', 1.4, 0.435),
      item('l0', 'fridge', 2.95, 0.45),
      item('l0', 'bed-double', 1.15, 3.6, 90),
      item('l0', 'nightstand', 0.325, 2.5, 90),
      item('l0', 'sofa-3', 5.0, 1.6, 270),
      item('l0', 'coffee-table', 3.9, 1.6, 90),
      item('l0', 'rug', 3.9, 1.6, 90),
      item('l0', 'plant', 5.1, 4.6),
      item('l0', 'toilet', 6.0, 0.45),
      item('l0', 'shower', 7.425, 0.575),
      item('l0', 'washbasin', 7.5, 1.92, 180),
      item('l0', 'wardrobe', 7.575, 4.2, 270),
    ],
  },

  // 10 × 7.5 m: living room, kitchen, hall, two bedrooms, bathroom (75 m²).
  'flat-2br': {
    levels: [{ id: 'l0', elevation: 0, height: 2.6 }],
    rooms: [
      {
        id: 'living',
        level: 'l0',
        kind: 'living',
        floor: 'wood',
        rect: [0, 0, 6, 4.5],
      },
      {
        id: 'kitchen',
        level: 'l0',
        kind: 'kitchen',
        floor: 'tile',
        rect: [0, 4.5, 3, 7.5],
      },
      {
        id: 'hall',
        level: 'l0',
        kind: 'hall',
        floor: 'wood',
        rect: [3, 4.5, 6, 7.5],
      },
      {
        id: 'bedroom-1',
        level: 'l0',
        kind: 'bedroom',
        floor: 'wood',
        rect: [6, 0, 10, 3.75],
      },
      {
        id: 'bedroom-2',
        level: 'l0',
        kind: 'bedroom',
        floor: 'wood',
        rect: [6, 3.75, 8, 7.5],
      },
      {
        id: 'bathroom',
        level: 'l0',
        kind: 'bathroom',
        floor: 'tile',
        rect: [8, 3.75, 10, 7.5],
      },
    ],
    openings: [
      door('l0', [4.5, 7.5], 1.0),
      door('l0', [4.45, 4.5]),
      gap('l0', [1.5, 4.5], 1.4),
      door('l0', [6, 1.95]),
      door('l0', [6, 6.2], 0.8),
      door('l0', [9.0, 3.75], 0.8),
      win('l0', [1.8, 0], 1.6),
      win('l0', [4.4, 0], 1.6),
      win('l0', [8.1, 0], 1.4),
      win('l0', [0, 1.1], 1.2),
      win('l0', [0, 5.9], 1.0, 1.1, 1.0),
      win('l0', [10, 5.5], 0.6, 1.4, 0.6),
      win('l0', [7.0, 7.5], 1.0),
    ],
    items: [
      item('l0', 'tv-unit', 0.35, 2.6, 90),
      item('l0', 'sofa-3', 3.6, 2.6, 270),
      item('l0', 'coffee-table', 2.3, 2.6, 90),
      item('l0', 'rug', 2.3, 2.6, 90),
      item('l0', 'armchair', 2.3, 0.9),
      item('l0', 'dining-set-4', 4.9, 1.2),
      item('l0', 'bookshelf', 5.79, 3.4, 270),
      item('l0', 'plant', 0.5, 4.0),
      item('l0', 'kitchen-counter', 0.435, 6.15, 90),
      item('l0', 'fridge', 2.5, 7.05, 180),
      item('l0', 'washing-machine', 1.5, 7.075, 180),
      item('l0', 'plant', 3.5, 5.0),
      item('l0', 'bed-double', 8.85, 1.875, 270),
      item('l0', 'nightstand', 9.675, 0.75, 270),
      item('l0', 'nightstand', 9.675, 3.0, 270),
      item('l0', 'wardrobe', 6.8, 0.425),
      item('l0', 'bed-single', 7.4, 4.825),
      item('l0', 'desk', 7.2, 7.075, 180),
      item('l0', 'chair', 7.2, 6.4),
      item('l0', 'bathtub', 9.025, 7.0, 90),
      item('l0', 'toilet', 9.55, 5.2, 270),
      item('l0', 'washbasin', 8.28, 5.2, 90),
    ],
  },

  // Two floors of 9 m wide: living room, kitchen, hall and toilet downstairs;
  // three bedrooms, landing and bathroom upstairs (112.5 m²).
  'house-3br': {
    levels: [
      { id: 'l0', elevation: 0, height: 2.6 },
      { id: 'l1', elevation: 2.8, height: 2.5 },
    ],
    rooms: [
      {
        id: 'living',
        level: 'l0',
        kind: 'living',
        floor: 'wood',
        rect: [0, 0, 5.5, 6.5],
      },
      {
        id: 'kitchen',
        level: 'l0',
        kind: 'kitchen',
        floor: 'tile',
        rect: [5.5, 0, 9, 4],
      },
      {
        id: 'hall',
        level: 'l0',
        kind: 'hall',
        floor: 'stone',
        rect: [5.5, 4, 7.5, 6.5],
      },
      {
        id: 'toilet',
        level: 'l0',
        kind: 'toilet',
        floor: 'tile',
        rect: [7.5, 4, 9, 6.5],
      },
      {
        id: 'bedroom-1',
        level: 'l1',
        kind: 'bedroom',
        floor: 'wood',
        rect: [0, 0, 4.5, 3.5],
      },
      {
        id: 'bedroom-2',
        level: 'l1',
        kind: 'bedroom',
        floor: 'wood',
        rect: [4.5, 0, 9, 3.5],
      },
      {
        id: 'bedroom-3',
        level: 'l1',
        kind: 'bedroom',
        floor: 'carpet',
        rect: [0, 3.5, 3, 6],
      },
      {
        id: 'landing',
        level: 'l1',
        kind: 'hall',
        floor: 'wood',
        rect: [3, 3.5, 6, 6],
      },
      {
        id: 'bathroom',
        level: 'l1',
        kind: 'bathroom',
        floor: 'tile',
        rect: [6, 3.5, 9, 6],
      },
    ],
    openings: [
      door('l0', [6.5, 6.5], 1.0),
      gap('l0', [5.5, 1.8], 1.2),
      door('l0', [5.5, 5.05]),
      door('l0', [7.5, 5.15], 0.7),
      door('l0', [6.5, 4], 0.8),
      win('l0', [1.9, 0], 1.8),
      win('l0', [4.0, 0], 1.4),
      win('l0', [7.1, 0], 1.2, 1.1, 1.0),
      win('l0', [0, 1.2], 1.2),
      win('l0', [9, 2.8], 1.2),
      win('l0', [9, 5.15], 0.5, 1.5, 0.5),
      win('l0', [2.4, 6.5], 1.8),
      door('l1', [3.9, 3.5], 0.8),
      door('l1', [5.3, 3.5], 0.8),
      door('l1', [3, 4.8], 0.8),
      door('l1', [6, 4.8], 0.8),
      win('l1', [2.1, 0], 1.4),
      win('l1', [6.7, 0], 1.4),
      win('l1', [0, 4.7], 1.0),
      win('l1', [9, 4.7], 0.6, 1.4, 0.6),
      win('l1', [4.5, 6], 1.0),
    ],
    items: [
      item('l0', 'tv-unit', 0.35, 3.25, 90),
      item('l0', 'sofa-3', 3.4, 3.25, 270),
      item('l0', 'coffee-table', 2.0, 3.25, 90),
      item('l0', 'rug', 2.0, 3.25, 90),
      item('l0', 'dining-set-4', 4.4, 1.2),
      item('l0', 'armchair', 2.0, 5.2, 180),
      item('l0', 'bookshelf', 4.3, 6.215, 180),
      item('l0', 'plant', 0.5, 6.0),
      item('l0', 'kitchen-counter', 7.3, 0.435),
      item('l0', 'fridge', 8.55, 1.4, 270),
      item('l0', 'toilet', 8.55, 5.6, 270),
      item('l0', 'washbasin', 8.2, 6.145, 180),
      item('l1', 'bed-double', 1.15, 1.75, 90),
      item('l1', 'nightstand', 0.325, 0.65, 90),
      item('l1', 'nightstand', 0.325, 2.85, 90),
      item('l1', 'wardrobe', 4.15, 1.6, 270),
      item('l1', 'bed-double', 7.85, 1.75, 270),
      item('l1', 'nightstand', 8.675, 0.65, 270),
      item('l1', 'nightstand', 8.675, 2.85, 270),
      item('l1', 'desk', 4.85, 1.4, 90),
      item('l1', 'chair', 5.45, 1.4, 270),
      item('l1', 'bed-single', 0.6, 4.575),
      item('l1', 'wardrobe', 2.2, 5.575, 180),
      item('l1', 'bathtub', 7.9, 3.925, 90),
      item('l1', 'toilet', 8.55, 5.2, 270),
      item('l1', 'washbasin', 7.0, 5.645, 180),
    ],
  },
};

const r6 = (v: number): number => {
  const r = Math.round(v * 1e6) / 1e6;
  return r === 0 ? 0 : r;
};

/** The wall of a level whose segment holds `p`, and how far along it is. */
function wallAt(
  doc: HomeLayoutDoc,
  level: string,
  p: Vec2,
): { id: string; along: number } | null {
  for (const w of doc.walls) {
    if (w.levelId !== level) continue;
    const dx = w.b[0] - w.a[0];
    const dz = w.b[1] - w.a[1];
    const len = Math.hypot(dx, dz);
    const t = ((p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dz) / len;
    const cross = Math.abs((p[0] - w.a[0]) * dz - (p[1] - w.a[1]) * dx) / len;
    if (cross < 1e-4 && t > EPS && t < len - EPS) return { id: w.id, along: t };
  }
  return null;
}

/**
 * A home from a template, named with the given labels (English otherwise).
 * Throws on an unknown id or if the template does not build cleanly — that
 * is a bug in the template, never something to hide.
 */
export function buildTemplate(
  id: TemplateId,
  labels: TemplateLabels = ENGLISH,
): HomeLayoutDoc {
  const spec = (SPECS as Record<string, TemplateSpec | undefined>)[id];
  if (!spec || !(TEMPLATE_IDS as readonly string[]).includes(id)) {
    throw new Error(`Unknown template "${String(id)}"`);
  }
  let doc: HomeLayoutDoc = {
    schemaVersion: 1,
    levels: [],
    rooms: [],
    walls: [],
    items: [],
    devices: [],
  };
  const run = (step: string, ops: LayoutOp[]) => {
    const { doc: next, results } = applyOps(doc, ops);
    const bad = results.findIndex((r) => !r.ok);
    if (bad >= 0) {
      throw new Error(
        `Template "${id}" (${step} #${bad}) failed: ${JSON.stringify(results[bad])}`,
      );
    }
    doc = next;
  };

  run(
    'levels',
    spec.levels.map((l, i): LayoutOp => {
      const level: Level = { ...l, name: labels.level(i) };
      return { op: 'level.add', level };
    }),
  );

  const seen = new Map<RoomKind, number>();
  run(
    'rooms',
    spec.rooms.map((r): LayoutOp => {
      const n = (seen.get(r.kind) ?? 0) + 1;
      seen.set(r.kind, n);
      const [x0, z0, x1, z1] = r.rect;
      return {
        op: 'room.add',
        room: {
          id: r.id,
          levelId: r.level,
          name: labels.room(r.kind, n),
          kind: r.kind,
          floor: r.floor,
          polygon: [
            [x0, z0],
            [x1, z0],
            [x1, z1],
            [x0, z1],
          ],
        },
      };
    }),
  );

  run(
    'walls',
    mergeRoomWalls(doc.rooms, { interior: INTERIOR, exterior: EXTERIOR }).map(
      (wall): LayoutOp => ({ op: 'wall.add', wall }),
    ),
  );

  run(
    'openings',
    spec.openings.map((o, i): LayoutOp => {
      const hit = wallAt(doc, o.level, o.at);
      if (!hit) {
        throw new Error(`Template "${id}": opening #${i} is on no wall`);
      }
      const isWindow = o.kind === 'window';
      return {
        op: 'opening.add',
        wallId: hit.id,
        opening: {
          id: `o${i + 1}`,
          kind: o.kind,
          offset: r6(hit.along - o.width / 2),
          width: o.width,
          height: o.height ?? (isWindow ? 1.2 : 2.1),
          sill: o.sill ?? (isWindow ? 0.9 : 0),
        },
      };
    }),
  );

  run(
    'items',
    spec.items.map((it, i): LayoutOp => ({
      op: 'item.add',
      item: {
        id: `i${i + 1}`,
        levelId: it.level,
        catalogId: it.catalogId,
        position: [it.at[0], 0, it.at[1]],
        rotation: it.rotation,
      },
    })),
  );

  return doc;
}
