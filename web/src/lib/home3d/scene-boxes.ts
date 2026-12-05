import type { DevicePlacement, EntityRef } from '../../vendor/home-layout';
import { ISO_ELEVATION, cameraFloorDirection, type Vec3 } from './camera';

/**
 * The scene's boxes (walls, furniture parts, door leaves) come from the
 * shared engine (libs/home-layout `scene.ts`); what is web-only stays here.
 */
export {
  itemBoxes,
  openingBoxes,
  wallBoxes,
  type SceneBox,
} from '../../vendor/home-layout';

const DEG = Math.PI / 180;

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
