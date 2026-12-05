import { CATALOG, isCatalogId, type PartRole } from './catalog';
import { polygonBounds } from './geometry';
import { HEX_COLOR_PATTERN } from './types';
import type {
  FloorMaterial,
  HomeLayoutDoc,
  Item,
  Opening,
  RoomKind,
  Vec2,
  Vec3,
  Wall,
} from './types';
import { clipWallPieces, wallSegments } from './walls';

/**
 * The scene as boxes: walls, furniture parts and door leaves are all boxes
 * (the low-poly look). World frame = layout frame: floor [x, z] is (x, y, z)
 * with y up. Angles here are radians, about Y. Shared by the web's 3D view
 * (moved from web/src/lib/home3d/scene-boxes.ts) and the home display.
 */
export interface SceneBox {
  /** Centre. */
  position: Vec3;
  rotationY: number;
  /** Width (local x), height (y), depth (local z). */
  size: Vec3;
  /** The entity it belongs to (web `pickKey`): what a click on it selects. */
  key?: string;
}

const DEG = Math.PI / 180;
const DOOR_LEAF = 0.04;
const GLASS = 0.02;
/** An open door is drawn turned this far (not flat against the wall). */
const DOOR_OPEN_ANGLE = 80 * DEG;

/** Unit direction of a wall, its length and the box angle along it. */
function frame(wall: Wall) {
  const dx = wall.b[0] - wall.a[0];
  const dz = wall.b[1] - wall.a[1];
  const length = Math.hypot(dx, dz);
  return {
    length,
    ux: length ? dx / length : 1,
    uz: length ? dz / length : 0,
    // rotation.y = φ turns local +x to (cos φ, −sin φ).
    angle: Math.atan2(-dz, dx),
  };
}

/**
 * The solid boxes of a wall drawn `renderHeight` tall (lowered in cutaway),
 * holes left for its doors and windows, on a level at `elevation`.
 */
export function wallBoxes(
  wall: Wall,
  fullHeight: number,
  renderHeight: number,
  elevation: number,
): SceneBox[] {
  const { length, ux, uz, angle } = frame(wall);
  if (length === 0) return [];
  const pieces = clipWallPieces(wallSegments(wall, fullHeight), renderHeight);
  return pieces.map((p) => {
    const mid = (p.from + p.to) / 2;
    return {
      position: [
        wall.a[0] + ux * mid,
        elevation + (p.bottom + p.top) / 2,
        wall.a[1] + uz * mid,
      ],
      rotationY: angle,
      size: [p.to - p.from, p.top - p.bottom, wall.thickness],
      key: `wall:${wall.id}`,
    };
  });
}

/** The parts of a piece of furniture, each with its colour role. */
export function itemBoxes(
  item: Item,
  elevation: number,
): { role: PartRole; box: SceneBox }[] {
  if (!isCatalogId(item.catalogId)) return [];
  const entry = CATALOG[item.catalogId];
  const t = item.rotation * DEG;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const [x, y, z] = item.position;
  return entry.parts.map((p) => ({
    role: p.role,
    box: {
      position: [
        x + p.x * c + p.z * s,
        elevation + y + p.y,
        z - p.x * s + p.z * c,
      ],
      rotationY: t,
      size: [p.w, p.h, p.d],
      key: `item:${item.id}`,
    },
  }));
}

/**
 * What fills an opening: a door leaf (closed in the wall, or turned on its
 * hinge when `open`) or a window pane. A gap is empty.
 */
export function openingBoxes(
  wall: Wall,
  opening: Opening,
  elevation: number,
  open: boolean,
): { role: 'door' | 'glass'; box: SceneBox }[] {
  const { ux, uz, angle } = frame(wall);
  const key = `opening:${wall.id}:${opening.id}`;
  const at = (along: number, side = 0): [number, number] => [
    wall.a[0] + ux * along - uz * side,
    wall.a[1] + uz * along + ux * side,
  ];
  if (opening.kind === 'window') {
    const [px, pz] = at(opening.offset + opening.width / 2);
    return [
      {
        role: 'glass',
        box: {
          position: [px, elevation + opening.sill + opening.height / 2, pz],
          rotationY: angle,
          size: [opening.width, opening.height, GLASS],
          key,
        },
      },
    ];
  }
  if (opening.kind !== 'door') return [];
  const y = elevation + opening.sill + opening.height / 2;
  if (!open) {
    const [px, pz] = at(opening.offset + opening.width / 2);
    return [
      {
        role: 'door',
        box: {
          position: [px, y, pz],
          rotationY: angle,
          size: [opening.width, opening.height, DOOR_LEAF],
          key,
        },
      },
    ];
  }
  // Hinged on its left (near `a`) or right edge, swung to the +normal side.
  const right = opening.hinge === 'right';
  const hinge = opening.offset + (right ? opening.width : 0);
  // rotation.y = φ turns local +x to (cos φ, −sin φ): a left hinge swings
  // its free edge to +normal with −80°, a right hinge with +80°.
  const swing = right ? DOOR_OPEN_ANGLE : -DOOR_OPEN_ANGLE;
  const half = opening.width / 2;
  const along = hinge + (right ? -1 : 1) * half * Math.cos(DOOR_OPEN_ANGLE);
  const [px, pz] = at(along, half * Math.sin(DOOR_OPEN_ANGLE));
  return [
    {
      role: 'door',
      box: {
        position: [px, y, pz],
        rotationY: angle + swing,
        size: [opening.width, opening.height, DOOR_LEAF],
        key,
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// The scene model: the whole home as plain boxes and floor polygons, for a
// renderer that knows nothing about layouts (the home display, in Rust).

/** What colours a box: a furniture part's role, or a wall, door or pane. */
export type SceneRole = PartRole | 'wall' | 'door';

export interface SceneModelBox {
  /** Centre in world space (the level's elevation included), meters. */
  p: Vec3;
  /** Rotation about Y, radians. */
  r: number;
  /** Width (local x), height (y), depth (local z), meters. */
  s: Vec3;
  role: SceneRole;
  /** A custom `#rrggbb` (a wall's, or a piece's on its body and fabric). */
  color?: string;
  /**
   * The wall a wall piece, door leaf or window pane belongs to: a renderer
   * lowering a wall (cutaway) hides its doors and panes with it.
   */
  wall?: string;
}

export interface SceneFloor {
  roomId: string;
  kind: RoomKind;
  floor: FloorMaterial;
  polygon: Vec2[];
}

export interface SceneLevel {
  id: string;
  name: string;
  elevation: number;
  /** Default wall height. */
  height: number;
  floors: SceneFloor[];
  /**
   * Each wall's outward side (unit, on the floor, away from the level's
   * centre): a cutaway lowers the walls whose outward side faces the camera.
   */
  walls: { id: string; out: Vec2 }[];
  boxes: SceneModelBox[];
}

export interface SceneModel {
  /** Lowest first. */
  levels: SceneLevel[];
  /** What a camera must frame; null when there is nothing to draw. */
  bounds: { min: Vec3; max: Vec3 } | null;
}

/** Millimetres are enough, and keep the model small and stable. */
const mm = (v: number): number => Math.round(v * 1000) / 1000 + 0;
const mm2 = (v: Vec2): Vec2 => [mm(v[0]), mm(v[1])];
const mm3 = (v: Vec3): Vec3 => [mm(v[0]), mm(v[1]), mm(v[2])];

const customColor = (color: string | undefined): string | undefined =>
  color && HEX_COLOR_PATTERN.test(color) ? color : undefined;

function toModelBox(
  box: SceneBox,
  role: SceneRole,
  extra: { color?: string; wall?: string },
): SceneModelBox {
  const out: SceneModelBox = {
    p: mm3(box.position),
    r: mm(box.rotationY),
    s: mm3(box.size),
    role,
  };
  if (extra.color) out.color = extra.color;
  if (extra.wall) out.wall = extra.wall;
  return out;
}

/** A wall's normal pointing away from `center` (its own +normal if on it). */
function outward(wall: Wall, center: Vec2): Vec2 {
  const { length, ux, uz } = frame(wall);
  if (length === 0) return [0, 0];
  const nx = -uz;
  const nz = ux;
  const side =
    ((wall.a[0] + wall.b[0]) / 2 - center[0]) * nx +
    ((wall.a[1] + wall.b[1]) / 2 - center[1]) * nz;
  return side < 0 ? mm2([-nx, -nz]) : mm2([nx, nz]);
}

/**
 * The home as a renderer-agnostic model: per level its floors, its walls
 * (full height, cut at their openings), closed doors, window panes and the
 * parts of its furniture. Pure: the same document gives the same model.
 */
export function sceneModel(doc: HomeLayoutDoc): SceneModel {
  const levels = [...doc.levels].sort((a, b) => a.elevation - b.elevation);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const grow = (x: number, y: number, z: number) => {
    min[0] = Math.min(min[0], x);
    min[1] = Math.min(min[1], y);
    min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x);
    max[1] = Math.max(max[1], y);
    max[2] = Math.max(max[2], z);
  };

  const out = levels.map((level): SceneLevel => {
    const rooms = doc.rooms.filter((r) => r.levelId === level.id);
    const floors = rooms.map((r): SceneFloor => ({
      roomId: r.id,
      kind: r.kind,
      floor: r.floor,
      polygon: r.polygon.map(mm2),
    }));
    for (const r of rooms)
      for (const [x, z] of r.polygon) grow(x, level.elevation, z);

    const walls = doc.walls.filter((w) => w.levelId === level.id);
    const points = rooms.flatMap((r) => r.polygon);
    const extent = points.length
      ? polygonBounds(points)
      : walls.length
        ? polygonBounds(walls.flatMap((w) => [w.a, w.b]))
        : null;
    const center: Vec2 = extent
      ? [(extent.minX + extent.maxX) / 2, (extent.minZ + extent.maxZ) / 2]
      : [0, 0];

    const boxes: SceneModelBox[] = [];
    const sides: { id: string; out: Vec2 }[] = [];
    for (const wall of walls) {
      const full = wall.height ?? level.height;
      const pieces = wallBoxes(wall, full, full, level.elevation);
      if (!pieces.length) continue;
      sides.push({ id: wall.id, out: outward(wall, center) });
      const color = customColor(wall.color);
      for (const box of pieces)
        boxes.push(toModelBox(box, 'wall', { color, wall: wall.id }));
      for (const opening of wall.openings)
        for (const { role, box } of openingBoxes(
          wall,
          opening,
          level.elevation,
          false,
        ))
          boxes.push(toModelBox(box, role, { wall: wall.id }));
    }
    for (const item of doc.items) {
      if (item.levelId !== level.id) continue;
      const color = customColor(item.color);
      for (const { role, box } of itemBoxes(item, level.elevation))
        boxes.push(
          toModelBox(box, role, {
            color: role === 'body' || role === 'fabric' ? color : undefined,
          }),
        );
    }
    for (const b of boxes) {
      // The box's corners on the floor, whatever its turn.
      const c = Math.cos(b.r);
      const s = Math.sin(b.r);
      const hw = b.s[0] / 2;
      const hd = b.s[2] / 2;
      for (const [lx, lz] of [
        [hw, hd],
        [-hw, hd],
        [hw, -hd],
        [-hw, -hd],
      ]) {
        // rotation.y = φ turns local (x, z) to (x cos φ + z sin φ, −x sin φ + z cos φ).
        grow(
          b.p[0] + lx * c + lz * s,
          b.p[1] - b.s[1] / 2,
          b.p[2] - lx * s + lz * c,
        );
        grow(
          b.p[0] + lx * c + lz * s,
          b.p[1] + b.s[1] / 2,
          b.p[2] - lx * s + lz * c,
        );
      }
    }

    return {
      id: level.id,
      name: level.name,
      elevation: level.elevation,
      height: level.height,
      floors,
      walls: sides,
      boxes,
    };
  });

  return {
    levels: out,
    bounds: Number.isFinite(min[0]) ? { min: mm3(min), max: mm3(max) } : null,
  };
}
