import { EPS, freshId, segmentLength } from '../../vendor/home-layout';
import type { HomeLayoutDoc, Vec2, Wall } from '../../vendor/home-layout';

/** Thickness of a wall drawn by hand: an interior partition, in meters. */
export const INTERIOR_WALL = 0.12;
/** A click closer than this to the last point adds no wall. */
const MIN_WALL = 0.1;

/** The points clicked so far: the next click adds a wall from the last. */
export interface WallChain {
  points: Vec2[];
}

/**
 * The wall tool, one click at a time. The first click starts a chain; each
 * next click adds the wall from the last point to it; clicking the last
 * point again ends the chain (nothing, while there is only the start), and
 * so does going back to the point before it (that wall again, reversed); a
 * click on the first point (after two walls) closes the outline and ends it.
 */
export function wallClick(
  chain: WallChain | null,
  p: Vec2,
): { chain: WallChain | null; segment: [Vec2, Vec2] | null } {
  const last = chain?.points[chain.points.length - 1];
  if (!chain || !last) return { chain: { points: [p] }, segment: null };
  if (segmentLength(last, p) < MIN_WALL) {
    // Again on the last point: done (a double click, or a second tap).
    return chain.points.length >= 2
      ? { chain: null, segment: null }
      : { chain, segment: null };
  }
  // Back onto the point before: that wall again, reversed. Done instead.
  const before = chain.points[chain.points.length - 2];
  if (before && segmentLength(before, p) < MIN_WALL) {
    return { chain: null, segment: null };
  }
  const segment: [Vec2, Vec2] = [last, p];
  const closes =
    chain.points.length >= 3 && segmentLength(chain.points[0], p) < EPS;
  return {
    chain: closes ? null : { points: [...chain.points, p] },
    segment,
  };
}

/** A new hand-drawn wall from `a` to `b` on the level. */
export function wallFor(
  doc: HomeLayoutDoc,
  levelId: string,
  a: Vec2,
  b: Vec2,
  thickness = INTERIOR_WALL,
): Wall {
  return {
    id: freshId(doc, 'w'),
    levelId,
    a,
    b,
    thickness,
    openings: [],
  };
}
