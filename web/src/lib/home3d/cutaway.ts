import type { Vec2, Wall } from '../../vendor/home-layout';
import { cameraFloorDirection } from './camera';

export const WALL_MODES = ['up', 'cutaway', 'down'] as const;
export type WallMode = (typeof WALL_MODES)[number];

/** Height of a lowered wall: enough to still read the room's outline. */
export const WALL_LOW = 0.3;

/** A stored wall mode, or the default (cutaway) for anything else. */
export function readWallMode(value: unknown): WallMode {
  return (WALL_MODES as readonly unknown[]).includes(value)
    ? (value as WallMode)
    : 'cutaway';
}

/**
 * How tall to draw a wall. Up: full height. Down: all lowered. Cutaway: a
 * wall whose outward side (away from the level's centre) faces the camera
 * is lowered, so the rooms behind it show; a wall right on the centre line
 * counts as facing it. Nothing is drawn taller than its real height.
 */
export function wallRenderHeight(
  wall: Wall,
  mode: WallMode,
  azimuthIndex: number,
  center: Vec2,
  fullHeight: number,
): number {
  const low = Math.min(WALL_LOW, fullHeight);
  if (mode === 'up') return fullHeight;
  if (mode === 'down') return low;

  const dx = wall.b[0] - wall.a[0];
  const dz = wall.b[1] - wall.a[1];
  const len = Math.hypot(dx, dz);
  if (len === 0) return fullHeight;
  // One of the two normals; flipped below to point away from the centre.
  let nx = -dz / len;
  let nz = dx / len;
  const [cx, cz] = cameraFloorDirection(azimuthIndex);
  const midX = (wall.a[0] + wall.b[0]) / 2 - center[0];
  const midZ = (wall.a[1] + wall.b[1]) / 2 - center[1];
  const side = midX * nx + midZ * nz;
  const facing = nx * cx + nz * cz;
  if (Math.abs(side) < 1e-6) {
    // On the centre line: take the normal towards the camera.
    if (facing < 0) [nx, nz] = [-nx, -nz];
  } else if (side < 0) {
    [nx, nz] = [-nx, -nz];
  }
  return nx * cx + nz * cz > 1e-6 ? low : fullHeight;
}
