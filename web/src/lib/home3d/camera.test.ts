import { describe, expect, it } from 'vitest';
import {
  ISO_ELEVATION,
  cameraFloorDirection,
  clampZoom,
  isoCameraPosition,
  rotateAzimuth,
  turnTarget,
} from './camera';

describe('rotateAzimuth', () => {
  it('steps and wraps round both ways', () => {
    expect(rotateAzimuth(0, 1)).toBe(1);
    expect(rotateAzimuth(3, 1)).toBe(0);
    expect(rotateAzimuth(0, -1)).toBe(3);
    expect(rotateAzimuth(2, -1)).toBe(1);
  });
});

describe('cameraFloorDirection', () => {
  it('points to the four diagonals, one per quadrant', () => {
    const s = Math.SQRT1_2;
    const dirs = [0, 1, 2, 3].map(cameraFloorDirection);
    expect(dirs[0][0]).toBeCloseTo(s);
    expect(dirs[0][1]).toBeCloseTo(s);
    expect(dirs[1][0]).toBeCloseTo(s);
    expect(dirs[1][1]).toBeCloseTo(-s);
    expect(dirs[2][0]).toBeCloseTo(-s);
    expect(dirs[2][1]).toBeCloseTo(-s);
    expect(dirs[3][0]).toBeCloseTo(-s);
    expect(dirs[3][1]).toBeCloseTo(s);
  });

  it('wraps any integer index', () => {
    expect(cameraFloorDirection(4)).toEqual(cameraFloorDirection(0));
    expect(cameraFloorDirection(-1)).toEqual(cameraFloorDirection(3));
  });
});

describe('isoCameraPosition', () => {
  const target: [number, number, number] = [5, 0, 4];

  it('keeps the same distance and height at every azimuth', () => {
    const positions = [0, 1, 2, 3].map((i) => isoCameraPosition(i, target, 30));
    for (const p of positions) {
      const d = Math.hypot(p[0] - 5, p[1], p[2] - 4);
      expect(d).toBeCloseTo(30);
      expect(p[1]).toBeCloseTo(30 * Math.sin((ISO_ELEVATION * Math.PI) / 180));
    }
  });

  it('is symmetric: opposite azimuths mirror through the target', () => {
    const a = isoCameraPosition(0, target, 30);
    const b = isoCameraPosition(2, target, 30);
    expect(a[0] + b[0]).toBeCloseTo(10);
    expect(a[2] + b[2]).toBeCloseTo(8);
    const c = isoCameraPosition(1, target, 30);
    const d = isoCameraPosition(3, target, 30);
    expect(c[0] + d[0]).toBeCloseTo(10);
    expect(c[2] + d[2]).toBeCloseTo(8);
  });
});

describe('clampZoom', () => {
  it('keeps zoom within 0.5–4 and turns junk into 1', () => {
    expect(clampZoom(0.1)).toBe(0.5);
    expect(clampZoom(9)).toBe(4);
    expect(clampZoom(2)).toBe(2);
    expect(clampZoom(Number.NaN)).toBe(1);
  });
});

describe('turnTarget', () => {
  it('turns the short way round', () => {
    expect(turnTarget(45, 1)).toBe(135);
    expect(turnTarget(315, 0)).toBe(405); // +90, not −270
    expect(turnTarget(45, 3)).toBe(-45); // −90, not +270
    expect(turnTarget(405, 1)).toBe(495);
  });
});
