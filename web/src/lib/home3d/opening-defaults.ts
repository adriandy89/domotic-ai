import { fitOpening, freshId, nearestWall } from '../../vendor/home-layout';
import type {
  HomeLayoutDoc,
  Opening,
  OpeningKind,
  Vec2,
  Wall,
} from '../../vendor/home-layout';

/** The usual size of each kind of opening, in meters. */
export const OPENING_DEFAULTS: Readonly<
  Record<OpeningKind, { width: number; height: number; sill: number }>
> = {
  door: { width: 0.9, height: 2.1, sill: 0 },
  window: { width: 1.2, height: 1.2, sill: 0.9 },
  gap: { width: 0.9, height: 2.1, sill: 0 },
};

/** How far from a wall the pointer may be and still mean that wall. */
const REACH = 0.6;

const mm = (v: number) => Math.round(v * 1000) / 1000;

export type OpeningAt =
  | { wall: Wall; opening: Opening }
  | { wall: Wall; error: 'NO_SPACE'; free: number }
  | null;

/**
 * The opening of `kind` the door/window/gap tool would add at a floor point:
 * on the nearest wall of the level, centred on the pointer but slid clear of
 * the wall's ends and other openings, never taller than the wall. NO_SPACE
 * (with the free length) when it does not fit; null away from every wall.
 */
export function openingAt(
  doc: HomeLayoutDoc,
  levelId: string,
  levelHeight: number,
  point: Vec2,
  kind: OpeningKind,
): OpeningAt {
  const near = nearestWall(doc, levelId, point, REACH);
  if (!near) return null;
  const size = OPENING_DEFAULTS[kind];
  const fit = fitOpening(near.wall, near.offset, size.width);
  if ('error' in fit)
    return { wall: near.wall, error: fit.error, free: fit.free };
  const top = near.wall.height ?? levelHeight;
  return {
    wall: near.wall,
    opening: {
      id: freshId(doc, 'o'),
      kind,
      offset: fit.offset,
      width: size.width,
      height: mm(Math.min(size.height, top - size.sill)),
      sill: size.sill,
    },
  };
}
