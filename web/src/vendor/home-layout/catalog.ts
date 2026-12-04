import type { RoomKind } from './types';

/**
 * Parametric furniture: every piece is a handful of boxes with real sizes, so
 * it can be drawn without assets (the stylized low-poly look) and placed by
 * the solver from its footprint and clearance.
 *
 * Local frame of a piece: origin at the centre of its footprint on the floor,
 * x across its width, y up, z across its depth. The BACK is -z (the side that
 * goes against a wall) and the FRONT is +z. A part is a box given by its
 * centre (x, y, z) and size (w, h, d).
 */

export const PART_ROLES = [
  'body',
  'fabric',
  'wood',
  'metal',
  'stone',
  'ceramic',
  'glass',
  'screen',
  'leaf',
  'accent',
] as const;
export type PartRole = (typeof PART_ROLES)[number];

export interface Part {
  role: PartRole;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
}

export interface CatalogEntry {
  /** Footprint width (x), depth (z) and height (y), in meters. */
  w: number;
  d: number;
  h: number;
  /** Free space needed in front of the piece to use it, in meters. */
  clearanceFront: number;
  /** Where the piece usually goes (a hint for the assistant). */
  roomKinds: readonly RoomKind[];
  parts: readonly Part[];
}

/** A box from its bottom (y0) instead of its centre: easier to author. */
const part = (
  role: PartRole,
  x: number,
  z: number,
  w: number,
  d: number,
  y0: number,
  h: number,
): Part => ({ role, x, y: y0 + h / 2, z, w, h, d });

/** Four legs at (±x, ±z). */
const legs = (
  role: PartRole,
  x: number,
  z: number,
  size: number,
  h: number,
): Part[] =>
  [
    [x, z],
    [-x, z],
    [x, -z],
    [-x, -z],
  ].map(([lx, lz]) => part(role, lx, lz, size, size, 0, h));

export const CATALOG_IDS = [
  'sofa-3',
  'armchair',
  'coffee-table',
  'tv-unit',
  'dining-set-4',
  'bed-double',
  'bed-single',
  'nightstand',
  'wardrobe',
  'desk',
  'chair',
  'kitchen-counter',
  'fridge',
  'toilet',
  'shower',
  'washbasin',
  'bathtub',
  'washing-machine',
  'bookshelf',
  'plant',
  'rug',
  'sofa-2',
  'sideboard',
  'dresser',
  'kitchen-island',
  'dishwasher',
  'dining-set-6',
  'floor-lamp',
  'outdoor-set',
  'workbench',
  'storage-rack',
] as const;
export type CatalogId = (typeof CATALOG_IDS)[number];

const bed = (w: number): Part[] => [
  part('wood', 0, -0.985, w, 0.08, 0, 0.95),
  part('wood', 0, 0.04, w, 1.97, 0, 0.3),
  part('fabric', 0, 0.04, w - 0.08, 1.9, 0.3, 0.2),
  part('accent', 0, 0.32, w - 0.06, 1.3, 0.5, 0.04),
  ...(w > 1.2
    ? [
        part('fabric', 0.38, -0.72, 0.6, 0.35, 0.5, 0.1),
        part('fabric', -0.38, -0.72, 0.6, 0.35, 0.5, 0.1),
      ]
    : [part('fabric', 0, -0.72, 0.6, 0.35, 0.5, 0.1)]),
];

const diningChair = (x: number, side: 1 | -1): Part[] => [
  part('body', x, 0.62 * side, 0.36, 0.36, 0, 0.42),
  part('wood', x, 0.62 * side, 0.42, 0.42, 0.42, 0.05),
  part('wood', x, 0.81 * side, 0.42, 0.04, 0.47, 0.43),
];

export const CATALOG: Readonly<Record<CatalogId, CatalogEntry>> = {
  'sofa-3': {
    w: 2.1,
    d: 0.9,
    h: 0.85,
    clearanceFront: 0.6,
    roomKinds: ['living'],
    parts: [
      part('fabric', 0, 0, 1.7, 0.9, 0, 0.42),
      part('fabric', 0.95, 0, 0.2, 0.9, 0, 0.62),
      part('fabric', -0.95, 0, 0.2, 0.9, 0, 0.62),
      part('fabric', 0, -0.3, 1.7, 0.3, 0.42, 0.43),
      part('accent', 0.43, 0.1, 0.82, 0.6, 0.42, 0.08),
      part('accent', -0.43, 0.1, 0.82, 0.6, 0.42, 0.08),
    ],
  },
  armchair: {
    w: 0.85,
    d: 0.85,
    h: 0.85,
    clearanceFront: 0.5,
    roomKinds: ['living', 'bedroom', 'office'],
    parts: [
      part('fabric', 0, 0, 0.49, 0.85, 0, 0.42),
      part('fabric', 0.335, 0, 0.18, 0.85, 0, 0.6),
      part('fabric', -0.335, 0, 0.18, 0.85, 0, 0.6),
      part('fabric', 0, -0.29, 0.49, 0.27, 0.42, 0.43),
    ],
  },
  'coffee-table': {
    w: 1.1,
    d: 0.6,
    h: 0.42,
    clearanceFront: 0.4,
    roomKinds: ['living'],
    parts: [
      part('wood', 0, 0, 1.1, 0.6, 0.36, 0.06),
      ...legs('metal', 0.5, 0.25, 0.05, 0.36),
    ],
  },
  'tv-unit': {
    w: 1.8,
    d: 0.45,
    h: 1.35,
    clearanceFront: 0.5,
    roomKinds: ['living', 'bedroom'],
    parts: [
      part('wood', 0, 0, 1.8, 0.45, 0, 0.5),
      part('body', 0, -0.1, 1.25, 0.06, 0.58, 0.74),
      part('screen', 0, -0.065, 1.19, 0.01, 0.61, 0.68),
    ],
  },
  'dining-set-4': {
    w: 1.4,
    d: 1.9,
    h: 0.9,
    clearanceFront: 0.3,
    roomKinds: ['dining', 'kitchen', 'living'],
    parts: [
      part('wood', 0, 0, 1.4, 0.8, 0.72, 0.04),
      ...legs('metal', 0.64, 0.34, 0.06, 0.72),
      ...diningChair(0.35, 1),
      ...diningChair(-0.35, 1),
      ...diningChair(0.35, -1),
      ...diningChair(-0.35, -1),
    ],
  },
  'bed-double': {
    w: 1.6,
    d: 2.05,
    h: 0.95,
    clearanceFront: 0.6,
    roomKinds: ['bedroom'],
    parts: bed(1.6),
  },
  'bed-single': {
    w: 0.95,
    d: 2.05,
    h: 0.95,
    clearanceFront: 0.6,
    roomKinds: ['bedroom'],
    parts: bed(0.95),
  },
  nightstand: {
    w: 0.45,
    d: 0.4,
    h: 0.5,
    clearanceFront: 0.3,
    roomKinds: ['bedroom'],
    parts: [
      part('wood', 0, 0, 0.45, 0.4, 0, 0.5),
      part('accent', 0, 0.195, 0.35, 0.01, 0.3, 0.12),
    ],
  },
  wardrobe: {
    w: 1.2,
    d: 0.6,
    h: 2.1,
    clearanceFront: 0.7,
    roomKinds: ['bedroom', 'hall', 'storage'],
    parts: [
      part('wood', 0, 0, 1.2, 0.6, 0, 2.1),
      part('accent', 0.3, 0.295, 0.58, 0.01, 0.05, 2.0),
      part('accent', -0.3, 0.295, 0.58, 0.01, 0.05, 2.0),
    ],
  },
  desk: {
    w: 1.2,
    d: 0.6,
    h: 0.75,
    clearanceFront: 0.6,
    roomKinds: ['office', 'bedroom'],
    parts: [
      part('wood', 0, 0, 1.2, 0.6, 0.72, 0.03),
      ...legs('metal', 0.56, 0.26, 0.04, 0.72),
    ],
  },
  chair: {
    w: 0.55,
    d: 0.55,
    h: 0.95,
    clearanceFront: 0.3,
    roomKinds: ['office', 'bedroom'],
    parts: [
      part('metal', 0, 0, 0.5, 0.5, 0, 0.05),
      part('metal', 0, 0, 0.06, 0.06, 0.05, 0.38),
      part('fabric', 0, 0, 0.48, 0.46, 0.43, 0.07),
      part('fabric', 0, -0.235, 0.45, 0.06, 0.5, 0.45),
    ],
  },
  'kitchen-counter': {
    w: 2.4,
    d: 0.62,
    h: 0.92,
    clearanceFront: 0.9,
    roomKinds: ['kitchen'],
    parts: [
      part('body', 0, -0.05, 2.4, 0.52, 0, 0.1),
      part('wood', 0, -0.02, 2.4, 0.58, 0.1, 0.78),
      part('stone', 0, 0, 2.4, 0.62, 0.88, 0.04),
      part('metal', 0.6, 0, 0.5, 0.4, 0.915, 0.005),
      part('screen', -0.6, 0, 0.6, 0.5, 0.915, 0.005),
    ],
  },
  fridge: {
    w: 0.6,
    d: 0.65,
    h: 1.85,
    clearanceFront: 0.8,
    roomKinds: ['kitchen'],
    parts: [
      part('body', 0, 0, 0.6, 0.65, 0, 1.85),
      part('metal', 0.25, 0.32, 0.03, 0.01, 0.9, 0.6),
    ],
  },
  toilet: {
    w: 0.4,
    d: 0.65,
    h: 0.8,
    clearanceFront: 0.5,
    roomKinds: ['bathroom', 'toilet'],
    parts: [
      part('ceramic', 0, -0.25, 0.4, 0.15, 0.4, 0.4),
      part('ceramic', 0, 0.05, 0.36, 0.45, 0, 0.4),
    ],
  },
  shower: {
    w: 0.9,
    d: 0.9,
    h: 2.0,
    clearanceFront: 0.6,
    roomKinds: ['bathroom'],
    parts: [
      part('ceramic', 0, 0, 0.9, 0.9, 0, 0.05),
      part('glass', 0, 0.44, 0.9, 0.02, 0.05, 1.95),
      part('glass', 0.44, 0, 0.02, 0.9, 0.05, 1.95),
      part('metal', 0, -0.4, 0.15, 0.1, 1.9, 0.02),
    ],
  },
  washbasin: {
    w: 0.6,
    d: 0.46,
    h: 1.75,
    clearanceFront: 0.6,
    roomKinds: ['bathroom', 'toilet'],
    parts: [
      part('wood', 0, 0, 0.6, 0.46, 0, 0.8),
      part('ceramic', 0, 0, 0.5, 0.38, 0.8, 0.05),
      part('glass', 0, -0.22, 0.5, 0.02, 1.0, 0.7),
    ],
  },
  bathtub: {
    w: 0.75,
    d: 1.7,
    h: 0.58,
    clearanceFront: 0.6,
    roomKinds: ['bathroom'],
    parts: [
      part('ceramic', 0, 0, 0.75, 1.7, 0, 0.55),
      part('accent', 0, 0, 0.6, 1.55, 0.5, 0.06),
    ],
  },
  'washing-machine': {
    w: 0.6,
    d: 0.6,
    h: 0.85,
    clearanceFront: 0.7,
    roomKinds: ['laundry', 'kitchen', 'bathroom'],
    parts: [
      part('body', 0, 0, 0.6, 0.6, 0, 0.85),
      part('glass', 0, 0.295, 0.34, 0.01, 0.35, 0.34),
    ],
  },
  bookshelf: {
    w: 0.9,
    d: 0.32,
    h: 1.9,
    clearanceFront: 0.5,
    roomKinds: ['living', 'office', 'bedroom', 'hall'],
    parts: [
      part('wood', 0, 0, 0.9, 0.32, 0, 1.9),
      ...[0, 1, 2, 3].map((i) =>
        part('accent', 0, 0.02, 0.8, 0.26, 0.1 + i * 0.45, 0.28),
      ),
    ],
  },
  plant: {
    w: 0.45,
    d: 0.45,
    h: 1.1,
    clearanceFront: 0,
    roomKinds: ['living', 'hall', 'office', 'terrace', 'dining', 'bedroom'],
    parts: [
      part('body', 0, 0, 0.32, 0.32, 0, 0.35),
      part('leaf', 0, 0, 0.45, 0.45, 0.35, 0.75),
    ],
  },
  rug: {
    w: 2.0,
    d: 1.4,
    h: 0.02,
    clearanceFront: 0,
    roomKinds: ['living', 'bedroom', 'office', 'dining'],
    parts: [part('fabric', 0, 0, 2.0, 1.4, 0, 0.02)],
  },
  'sofa-2': {
    w: 1.6,
    d: 0.9,
    h: 0.85,
    clearanceFront: 0.6,
    roomKinds: ['living', 'office'],
    parts: [
      part('fabric', 0, 0, 1.2, 0.9, 0, 0.42),
      part('fabric', 0.7, 0, 0.2, 0.9, 0, 0.62),
      part('fabric', -0.7, 0, 0.2, 0.9, 0, 0.62),
      part('fabric', 0, -0.3, 1.2, 0.3, 0.42, 0.43),
      part('accent', 0, 0.1, 1.16, 0.6, 0.42, 0.08),
    ],
  },
  sideboard: {
    w: 1.6,
    d: 0.45,
    h: 0.8,
    clearanceFront: 0.5,
    roomKinds: ['living', 'dining', 'hall'],
    parts: [
      part('wood', 0, 0, 1.6, 0.45, 0.1, 0.7),
      ...legs('metal', 0.74, 0.17, 0.04, 0.1),
      part('accent', 0.4, 0.22, 0.75, 0.01, 0.15, 0.6),
      part('accent', -0.4, 0.22, 0.75, 0.01, 0.15, 0.6),
    ],
  },
  dresser: {
    w: 1.0,
    d: 0.5,
    h: 0.9,
    clearanceFront: 0.6,
    roomKinds: ['bedroom'],
    parts: [
      part('wood', 0, 0, 1.0, 0.5, 0, 0.9),
      ...[0, 1, 2].map((i) =>
        part('accent', 0, 0.245, 0.9, 0.01, 0.08 + i * 0.27, 0.24),
      ),
    ],
  },
  'kitchen-island': {
    w: 1.8,
    d: 0.9,
    h: 0.92,
    clearanceFront: 0.9,
    roomKinds: ['kitchen'],
    parts: [
      part('body', 0, 0, 1.7, 0.8, 0, 0.88),
      part('stone', 0, 0, 1.8, 0.9, 0.88, 0.04),
    ],
  },
  dishwasher: {
    w: 0.6,
    d: 0.6,
    h: 0.85,
    clearanceFront: 0.7,
    roomKinds: ['kitchen'],
    parts: [
      part('body', 0, 0, 0.6, 0.6, 0, 0.85),
      part('metal', 0, 0.295, 0.4, 0.01, 0.75, 0.03),
    ],
  },
  'dining-set-6': {
    w: 1.8,
    d: 1.9,
    h: 0.9,
    clearanceFront: 0.3,
    roomKinds: ['dining', 'kitchen', 'living'],
    parts: [
      part('wood', 0, 0, 1.8, 0.9, 0.72, 0.04),
      ...legs('metal', 0.84, 0.39, 0.06, 0.72),
      ...[-0.55, 0, 0.55].flatMap((x) => [
        ...diningChair(x, 1),
        ...diningChair(x, -1),
      ]),
    ],
  },
  'floor-lamp': {
    w: 0.4,
    d: 0.4,
    h: 1.7,
    clearanceFront: 0,
    roomKinds: ['living', 'bedroom', 'office'],
    parts: [
      part('metal', 0, 0, 0.3, 0.3, 0, 0.03),
      part('metal', 0, 0, 0.03, 0.03, 0.03, 1.42),
      part('accent', 0, 0, 0.4, 0.4, 1.45, 0.25),
    ],
  },
  'outdoor-set': {
    w: 0.9,
    d: 1.7,
    h: 0.9,
    clearanceFront: 0.3,
    roomKinds: ['terrace'],
    parts: [
      part('metal', 0, 0, 0.8, 0.8, 0.72, 0.03),
      part('metal', 0, 0, 0.08, 0.08, 0, 0.72),
      ...diningChair(0, 1),
      ...diningChair(0, -1),
    ],
  },
  workbench: {
    w: 1.6,
    d: 0.7,
    h: 0.95,
    clearanceFront: 0.8,
    roomKinds: ['garage', 'storage'],
    parts: [
      part('wood', 0, 0, 1.6, 0.7, 0.88, 0.07),
      ...legs('metal', 0.74, 0.3, 0.06, 0.88),
      part('wood', 0, 0, 1.5, 0.6, 0.15, 0.03),
    ],
  },
  'storage-rack': {
    w: 1.2,
    d: 0.45,
    h: 1.8,
    clearanceFront: 0.6,
    roomKinds: ['garage', 'storage', 'laundry'],
    parts: [
      ...legs('metal', 0.58, 0.2, 0.04, 1.8),
      ...[0, 1, 2, 3].map((i) =>
        part('metal', 0, 0, 1.2, 0.45, 0.1 + i * 0.55, 0.03),
      ),
    ],
  },
};

/** One of the catalog's ids; anything else (or any non-string) is not. */
export function isCatalogId(value: unknown): value is CatalogId {
  return (
    typeof value === 'string' &&
    (CATALOG_IDS as readonly string[]).includes(value)
  );
}
