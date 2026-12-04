import {
  CATALOG,
  clipWallPieces,
  isCatalogId,
  wallSegments,
} from '../../vendor/home-layout';
import type {
  DevicePlacement,
  EntityRef,
  Item,
  Opening,
  PartRole,
  Wall,
} from '../../vendor/home-layout';
import { ISO_ELEVATION, cameraFloorDirection, type Vec3 } from './camera';

/**
 * The scene as boxes: walls, furniture parts and door leaves are all boxes
 * (the low-poly look), drawn instanced. World frame = layout frame: floor
 * [x, z] is (x, y, z) with y up. Angles here are radians, about Y.
 */
export interface SceneBox {
  /** Centre. */
  position: Vec3;
  rotationY: number;
  /** Width (local x), height (y), depth (local z). */
  size: Vec3;
  /** The entity it belongs to (`pickKey`): what a click on it selects. */
  key?: string;
}

/** The key of an entity on its boxes: `wall:w1`, `opening:w1:d1`, `item:i1`. */
export function pickKey(ref: EntityRef): string {
  return ref.kind === 'opening'
    ? `opening:${ref.wallId}:${ref.id}`
    : `${ref.kind}:${ref.id}`;
}

/** What a pick key selects: a wall, an opening, an item or a room; else null. */
export function refFromKey(key: string): EntityRef | null {
  const [kind, a, b, ...rest] = key.split(':');
  if (rest.length > 0 || !a) return null;
  if (kind === 'opening') return b ? { kind, wallId: a, id: b } : null;
  if (
    (kind === 'wall' || kind === 'item' || kind === 'room') &&
    b === undefined
  ) {
    return { kind, id: a };
  }
  return null;
}

/**
 * The pick key of what a ray hit: an instance's (`userData.keys`, kept by
 * InstancedBoxes when pickable) or the mesh's own (`userData.key`, a room's
 * floor). Null for anything the editor may not pick.
 */
export function hitKey(hit: {
  object: { userData: Record<string, unknown> };
  instanceId?: number;
}): string | null {
  const { keys, key } = hit.object.userData;
  const found: unknown =
    hit.instanceId !== undefined && Array.isArray(keys)
      ? keys[hit.instanceId]
      : key;
  return typeof found === 'string' ? found : null;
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

/**
 * A placement in world coordinates: the layout stores a device's height
 * above its level's floor; the scene needs it above the ground.
 */
export function placementToWorld(
  p: DevicePlacement,
  elevation: number,
): DevicePlacement {
  if (elevation === 0) return p;
  return {
    ...p,
    position: [p.position[0], elevation + p.position[1], p.position[2]],
  };
}

/**
 * Orthographic zoom (pixels per meter) that fits a box in the viewport from
 * an azimuth, with a margin. Never zero, even before the canvas is sized.
 */
export function fitZoom(
  box: { min: Vec3; max: Vec3 },
  azimuthIndex: number,
  viewport: { width: number; height: number },
  margin = 0.85,
): number {
  const [dx, dz] = cameraFloorDirection(azimuthIndex);
  const el = ISO_ELEVATION * DEG;
  // Camera axes: right = up × back, up' = back × right.
  const back: Vec3 = [Math.cos(el) * dx, Math.sin(el), Math.cos(el) * dz];
  const right: Vec3 = [back[2], 0, -back[0]];
  const rl = Math.hypot(right[0], right[2]) || 1;
  right[0] /= rl;
  right[2] /= rl;
  const up: Vec3 = [
    back[1] * right[2] - back[2] * right[1],
    back[2] * right[0] - back[0] * right[2],
    back[0] * right[1] - back[1] * right[0],
  ];
  let minR = Infinity;
  let maxR = -Infinity;
  let minU = Infinity;
  let maxU = -Infinity;
  for (const x of [box.min[0], box.max[0]])
    for (const y of [box.min[1], box.max[1]])
      for (const z of [box.min[2], box.max[2]]) {
        const r = x * right[0] + y * right[1] + z * right[2];
        const u = x * up[0] + y * up[1] + z * up[2];
        minR = Math.min(minR, r);
        maxR = Math.max(maxR, r);
        minU = Math.min(minU, u);
        maxU = Math.max(maxU, u);
      }
  const w = Math.max(viewport.width, 1);
  const h = Math.max(viewport.height, 1);
  const zoom =
    margin *
    Math.min(w / Math.max(maxR - minR, 0.1), h / Math.max(maxU - minU, 0.1));
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}
