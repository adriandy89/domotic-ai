import { describe, expect, it } from 'vitest';
import type { Vec2, Wall } from '../../vendor/home-layout';
import { WALL_LOW, readWallMode, wallRenderHeight } from './cutaway';

const wall = (id: string, a: Vec2, b: Vec2): Wall => ({
  id,
  levelId: 'l0',
  a,
  b,
  thickness: 0.25,
  openings: [],
});

// A 4×4 m room centred on (2, 2). +z is "south", +x "east".
const north = wall('n', [0, 0], [4, 0]);
const south = wall('s', [0, 4], [4, 4]);
const west = wall('w', [0, 0], [0, 4]);
const east = wall('e', [4, 0], [4, 4]);
const center: Vec2 = [2, 2];
const H = 2.6;

const lowered = (azimuth: number) =>
  [north, south, west, east]
    .filter((w) => wallRenderHeight(w, 'cutaway', azimuth, center, H) < H)
    .map((w) => w.id)
    .sort();

describe('wallRenderHeight', () => {
  it('drops the two walls facing the camera, for each azimuth', () => {
    // Azimuth 0 = 45°: camera towards +x +z (south-east).
    expect(lowered(0)).toEqual(['e', 's']);
    expect(lowered(1)).toEqual(['e', 'n']);
    expect(lowered(2)).toEqual(['n', 'w']);
    expect(lowered(3)).toEqual(['s', 'w']);
  });

  it('drops to WALL_LOW, not to nothing', () => {
    expect(wallRenderHeight(south, 'cutaway', 0, center, H)).toBe(WALL_LOW);
  });

  it('keeps every wall up in up mode and lowers all in down mode', () => {
    for (const w of [north, south, west, east]) {
      expect(wallRenderHeight(w, 'up', 0, center, H)).toBe(H);
      expect(wallRenderHeight(w, 'down', 0, center, H)).toBe(WALL_LOW);
    }
  });

  it('never raises a wall lower than WALL_LOW', () => {
    expect(wallRenderHeight(south, 'down', 0, center, 0.2)).toBe(0.2);
  });

  it('judges an interior wall by the side of the centre it is on', () => {
    // A wall across the middle, flush with the centre: dropped, so it never
    // hides the rooms behind it.
    const middle = wall('m', [0, 2], [4, 2]);
    expect(wallRenderHeight(middle, 'cutaway', 0, center, H)).toBe(WALL_LOW);
    // An interior wall in the far half stays up.
    const far = wall('f', [0, 1], [4, 1]);
    expect(wallRenderHeight(far, 'cutaway', 0, center, H)).toBe(H);
  });
});

describe('readWallMode', () => {
  it('reads a stored mode and defaults to cutaway', () => {
    expect(readWallMode('up')).toBe('up');
    expect(readWallMode('down')).toBe('down');
    expect(readWallMode('cutaway')).toBe('cutaway');
    expect(readWallMode(null)).toBe('cutaway');
    expect(readWallMode('sideways')).toBe('cutaway');
  });
});
