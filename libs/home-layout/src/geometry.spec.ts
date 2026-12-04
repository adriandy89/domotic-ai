import {
  centroid,
  isSimplePolygon,
  pointInPolygon,
  polygonArea,
  polygonBounds,
  segmentLength,
} from './geometry';
import type { Vec2 } from './types';

const square: Vec2[] = [
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
];
// An L: a 4×4 square minus its 2×2 top-right corner → 12 m².
const ell: Vec2[] = [
  [0, 0],
  [4, 0],
  [4, 2],
  [2, 2],
  [2, 4],
  [0, 4],
];

describe('polygonArea', () => {
  it('measures a square and an L', () => {
    expect(polygonArea(square)).toBe(16);
    expect(polygonArea(ell)).toBe(12);
  });

  it('does not depend on the winding', () => {
    expect(polygonArea([...square].reverse())).toBe(16);
  });

  it('is 0 for fewer than 3 points', () => {
    expect(polygonArea([])).toBe(0);
    expect(
      polygonArea([
        [0, 0],
        [1, 1],
      ]),
    ).toBe(0);
  });
});

describe('isSimplePolygon', () => {
  it('accepts a square and an L', () => {
    expect(isSimplePolygon(square)).toBe(true);
    expect(isSimplePolygon(ell)).toBe(true);
  });

  it('rejects a bow-tie (self-intersecting)', () => {
    expect(
      isSimplePolygon([
        [0, 0],
        [4, 4],
        [4, 0],
        [0, 4],
      ]),
    ).toBe(false);
  });

  it('fails closed on fewer than 3 points, repeated points or no area', () => {
    expect(
      isSimplePolygon([
        [0, 0],
        [1, 0],
      ]),
    ).toBe(false);
    expect(
      isSimplePolygon([
        [0, 0],
        [0, 0],
        [1, 0],
        [1, 1],
      ]),
    ).toBe(false);
    expect(
      isSimplePolygon([
        [0, 0],
        [1, 0],
        [2, 0],
      ]),
    ).toBe(false);
  });

  it('fails closed on non-finite coordinates', () => {
    expect(
      isSimplePolygon([
        [0, 0],
        [Number.NaN, 0],
        [1, 1],
      ]),
    ).toBe(false);
  });
});

describe('pointInPolygon', () => {
  it('finds points inside, outside and on an edge', () => {
    expect(pointInPolygon([2, 2], square)).toBe(true);
    expect(pointInPolygon([5, 2], square)).toBe(false);
    expect(pointInPolygon([4, 2], square)).toBe(true);
    expect(pointInPolygon([0, 0], square)).toBe(true);
  });

  it('respects the notch of an L', () => {
    expect(pointInPolygon([1, 3], ell)).toBe(true);
    expect(pointInPolygon([3, 3], ell)).toBe(false);
  });
});

describe('bounds, centroid and length', () => {
  it('bounds a polygon', () => {
    expect(polygonBounds(ell)).toEqual({ minX: 0, minZ: 0, maxX: 4, maxZ: 4 });
  });

  it('finds the area centroid', () => {
    expect(centroid(square)).toEqual([2, 2]);
    const [cx, cz] = centroid(ell);
    // The L's mass sits towards the bottom-left.
    expect(cx).toBeCloseTo(5 / 3);
    expect(cz).toBeCloseTo(5 / 3);
  });

  it('measures a segment', () => {
    expect(segmentLength([0, 0], [3, 4])).toBe(5);
  });
});
