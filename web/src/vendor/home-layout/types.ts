/**
 * The layout document of a home: levels, rooms, walls (with doors and
 * windows), furniture and where each device sits, in meters. One document per
 * home, shared by the 3D viewer, the manual editor and the design assistant
 * (spec: docs/superpowers/specs/2026-12-04-home-3d-design.md).
 *
 * Frame: right-handed, Y up. The floor is X/Z; seen from above X grows to the
 * right and Z grows downwards, like the 2D plan. Angles are degrees about Y,
 * as three.js does it: a rotation θ turns an item's front (+z) towards
 * (sin θ, cos θ), so 90° faces +x, 180° faces -z and 270° faces -x.
 *
 * This lib is PURE and dependency-free: it also runs in the browser (vendored
 * into web/src/vendor/home-layout). No enums, no `node:` imports, type-only
 * imports with `import type`.
 */

/** A point on the floor plane: [x, z] in meters. */
export type Vec2 = [number, number];
/** A point in space: [x, y, z] in meters (y = height above the level). */
export type Vec3 = [number, number, number];

export const SCHEMA_VERSION = 1;

export const ROOM_KINDS = [
  'living',
  'kitchen',
  'dining',
  'bedroom',
  'bathroom',
  'toilet',
  'hall',
  'office',
  'laundry',
  'storage',
  'garage',
  'terrace',
  'other',
] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export const FLOOR_MATERIALS = [
  'wood',
  'tile',
  'stone',
  'carpet',
  'concrete',
  'grass',
] as const;
export type FloorMaterial = (typeof FLOOR_MATERIALS)[number];

export const OPENING_KINDS = ['door', 'window', 'gap'] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];

export const HINGES = ['left', 'right'] as const;
export type Hinge = (typeof HINGES)[number];

export const MOUNTS = ['ceiling', 'wall', 'floor', 'surface'] as const;
export type Mount = (typeof MOUNTS)[number];

/**
 * What a device is, as far as placing and drawing it goes. Callers derive it
 * from the device's capabilities (web: `deviceKind()`).
 */
export const DEVICE_KINDS = [
  'light',
  'switch',
  'contact',
  'motion',
  'smoke',
  'thermostat',
  'ac',
  'plug',
  'media',
  'other',
] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/** Hard caps: anything beyond them is rejected, never truncated. */
export const LIMITS = {
  levels: 4,
  rooms: 60,
  walls: 400,
  openingsPerWall: 8,
  items: 800,
  devices: 300,
  /** Serialized JSON size of the whole document. */
  bytes: 256 * 1024,
  /** |coordinate| in meters. */
  coordinate: 100,
  nameLength: 64,
  roomMinArea: 1,
  roomMaxArea: 500,
  roomMaxVertices: 64,
  wallMinThickness: 0.05,
  wallMaxThickness: 0.6,
  levelMinHeight: 2,
  levelMaxHeight: 6,
} as const;

/** Entity ids: short, lowercase, URL-safe. Device ids are UUIDs instead. */
export const ID_PATTERN = /^[a-z0-9_-]{1,40}$/;
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export interface Level {
  id: string;
  name: string;
  /** Floor height of this level above the ground, in meters. */
  elevation: number;
  /** Default wall height of this level, in meters. */
  height: number;
}

export interface Room {
  id: string;
  levelId: string;
  name: string;
  kind: RoomKind;
  /** A simple polygon on the floor plane. */
  polygon: Vec2[];
  floor: FloorMaterial;
}

export interface Opening {
  id: string;
  kind: OpeningKind;
  /** Distance from the wall's `a` end to the opening's near edge, in meters. */
  offset: number;
  width: number;
  height: number;
  /** Height of the bottom edge above the floor (0 for doors). */
  sill: number;
  hinge?: Hinge;
}

export interface Wall {
  id: string;
  levelId: string;
  a: Vec2;
  b: Vec2;
  thickness: number;
  /** Overrides the level's height. */
  height?: number;
  color?: string;
  openings: Opening[];
}

export interface Item {
  id: string;
  levelId: string;
  catalogId: string;
  /** Centre of the item's footprint, on the floor (y = 0 unless stacked). */
  position: Vec3;
  rotation: number;
  color?: string;
}

export interface DevicePlacement {
  /** The platform `Device.id` (UUID). */
  deviceId: string;
  levelId: string;
  position: Vec3;
  mount: Mount;
  rotation: number;
}

export interface HomeLayoutDoc {
  schemaVersion: typeof SCHEMA_VERSION;
  levels: Level[];
  rooms: Room[];
  walls: Wall[];
  items: Item[];
  devices: DevicePlacement[];
}

/** Why a document, or an operation on it, was refused. */
export interface LayoutError {
  code: string;
  /** Where, e.g. `rooms[2].polygon`. */
  path: string;
  message: string;
}
