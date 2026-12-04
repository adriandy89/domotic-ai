import type { Opening, Room, Wall } from './types';
import { clipWallPieces, mergeRoomWalls, wallSegments } from './walls';

const wall = (openings: Opening[] = []): Wall => ({
  id: 'w1',
  levelId: 'l0',
  a: [0, 0],
  b: [4, 0],
  thickness: 0.25,
  openings,
});

const door = (offset: number, width = 0.9, height = 2.1): Opening => ({
  id: `d${offset}`,
  kind: 'door',
  offset,
  width,
  height,
  sill: 0,
});

const room = (
  id: string,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): Room => ({
  id,
  levelId: 'l0',
  name: id,
  kind: 'other',
  floor: 'wood',
  polygon: [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ],
});

describe('wallSegments', () => {
  it('is one solid piece without openings', () => {
    expect(wallSegments(wall(), 2.6)).toEqual([
      { from: 0, to: 4, bottom: 0, top: 2.6 },
    ]);
  });

  it('leaves a door hole: two sides and a lintel', () => {
    expect(wallSegments(wall([door(1.55)]), 2.6)).toEqual([
      { from: 0, to: 1.55, bottom: 0, top: 2.6 },
      { from: 1.55, to: 2.45, bottom: 2.1, top: 2.6 },
      { from: 2.45, to: 4, bottom: 0, top: 2.6 },
    ]);
  });

  it('leaves a window hole: sides, lintel and the part below the sill', () => {
    const win: Opening = {
      id: 'v1',
      kind: 'window',
      offset: 1,
      width: 1.2,
      height: 1.2,
      sill: 0.9,
    };
    expect(wallSegments(wall([win]), 2.6)).toEqual([
      { from: 0, to: 1, bottom: 0, top: 2.6 },
      { from: 1, to: 2.2, bottom: 2.1, top: 2.6 },
      { from: 1, to: 2.2, bottom: 0, top: 0.9 },
      { from: 2.2, to: 4, bottom: 0, top: 2.6 },
    ]);
  });

  it('makes no zero-size pieces for an opening at the edge or full height', () => {
    const pieces = wallSegments(wall([door(0, 0.9, 2.6)]), 2.6);
    expect(pieces).toEqual([{ from: 0.9, to: 4, bottom: 0, top: 2.6 }]);
  });

  it('sorts openings by offset', () => {
    const pieces = wallSegments(wall([door(2.5, 0.5), door(0.5, 0.5)]), 2.6);
    expect(
      pieces.filter((p) => p.bottom === 0).map((p) => [p.from, p.to]),
    ).toEqual([
      [0, 0.5],
      [1, 2.5],
      [3, 4],
    ]);
  });
});

describe('clipWallPieces', () => {
  it('lowers pieces to a height and drops those above it', () => {
    const pieces = wallSegments(wall([door(1.55)]), 2.6);
    expect(clipWallPieces(pieces, 0.3)).toEqual([
      { from: 0, to: 1.55, bottom: 0, top: 0.3 },
      { from: 2.45, to: 4, bottom: 0, top: 0.3 },
    ]);
  });
});

describe('mergeRoomWalls', () => {
  const opts = { interior: 0.1, exterior: 0.25 };

  it('walls a single room with four exterior walls', () => {
    const walls = mergeRoomWalls([room('a', 0, 0, 4, 4)], opts);
    expect(walls).toHaveLength(4);
    expect(walls.every((w) => w.thickness === 0.25)).toBe(true);
    expect(walls.every((w) => w.openings.length === 0)).toBe(true);
  });

  it('shares the wall between two rooms and joins collinear outer walls', () => {
    const walls = mergeRoomWalls(
      [room('a', 0, 0, 4, 4), room('b', 4, 0, 8, 4)],
      opts,
    );
    // top 0..8, bottom 0..8, left, right, and the shared one at x = 4.
    expect(walls).toHaveLength(5);
    const interior = walls.filter((w) => w.thickness === 0.1);
    expect(interior).toHaveLength(1);
    expect(interior[0].a[0]).toBe(4);
    expect(interior[0].b[0]).toBe(4);
  });

  it('splits an edge that is only partly shared', () => {
    // b touches a's right side from z = 1 to z = 3 only.
    const walls = mergeRoomWalls(
      [room('a', 0, 0, 4, 4), room('b', 4, 1, 6, 3)],
      opts,
    );
    const onX4 = walls
      .filter((w) => w.a[0] === 4 && w.b[0] === 4)
      .map((w) => ({
        from: Math.min(w.a[1], w.b[1]),
        to: Math.max(w.a[1], w.b[1]),
        t: w.thickness,
      }))
      .sort((p, q) => p.from - q.from);
    expect(onX4).toEqual([
      { from: 0, to: 1, t: 0.25 },
      { from: 1, to: 3, t: 0.1 },
      { from: 3, to: 4, t: 0.25 },
    ]);
    expect(walls).toHaveLength(9);
  });

  it('keeps levels apart and gives deterministic ids', () => {
    const upstairs = { ...room('c', 0, 0, 4, 4), levelId: 'l1' };
    const rooms = [room('a', 0, 0, 4, 4), upstairs];
    const first = mergeRoomWalls(rooms, opts);
    expect(first).toHaveLength(8);
    expect(first.filter((w) => w.levelId === 'l1')).toHaveLength(4);
    expect(mergeRoomWalls(rooms, opts)).toEqual(first);
    expect(new Set(first.map((w) => w.id)).size).toBe(8);
  });
});
