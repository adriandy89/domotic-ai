import { applyOps } from './ops';
import type { LayoutOp } from './ops';
import type { HomeLayoutDoc, Room } from './types';
import { validateLayout } from './validate';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';

const base = (): HomeLayoutDoc => ({
  schemaVersion: 1,
  levels: [{ id: 'l0', name: 'Ground floor', elevation: 0, height: 2.6 }],
  rooms: [],
  walls: [],
  items: [],
  devices: [],
});

const square = (
  id: string,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): Room => ({
  id,
  levelId: 'l0',
  name: id,
  kind: 'living',
  floor: 'wood',
  polygon: [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ],
});

/** Deep-freezes a document so any mutation throws. */
function freeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.values(o).forEach(freeze);
    Object.freeze(o);
  }
  return o;
}

describe('applyOps', () => {
  it('adds a level, a room with its walls, a door, an item and a device', () => {
    const ops: LayoutOp[] = [
      {
        op: 'level.add',
        level: { id: 'l1', name: 'First floor', elevation: 2.8, height: 2.5 },
      },
      { op: 'room.add', room: square('r1', 0, 0, 4, 4), withWalls: true },
      {
        op: 'opening.add',
        wallId: 'w1',
        opening: {
          id: 'd1',
          kind: 'door',
          offset: 1,
          width: 0.9,
          height: 2.1,
          sill: 0,
        },
      },
      {
        op: 'item.add',
        item: {
          id: 'i1',
          levelId: 'l0',
          catalogId: 'sofa-3',
          position: [2, 0, 3],
          rotation: 180,
        },
      },
      {
        op: 'device.place',
        placement: {
          deviceId: LIGHT,
          levelId: 'l0',
          position: [2, 2.55, 2],
          mount: 'ceiling',
          rotation: 0,
        },
      },
    ];
    const { doc, results } = applyOps(base(), ops);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.map((r) => (r.ok ? r.id : null))).toEqual([
      'l1',
      'r1',
      'd1',
      'i1',
      LIGHT,
    ]);
    expect(doc.levels).toHaveLength(2);
    expect(doc.walls).toHaveLength(4);
    expect(doc.walls[0].openings).toHaveLength(1);
    expect(doc.items).toHaveLength(1);
    expect(doc.devices).toHaveLength(1);
    expect(validateLayout(doc).ok).toBe(true);
  });

  it('never mutates its input', () => {
    const input = freeze(base());
    expect(() =>
      applyOps(input, [
        { op: 'room.add', room: square('r1', 0, 0, 4, 4), withWalls: true },
      ]),
    ).not.toThrow();
    expect(input.rooms).toHaveLength(0);
  });

  it('skips a failed op, keeps the ones around it, and says why', () => {
    const { doc, results } = applyOps(base(), [
      { op: 'room.add', room: square('r1', 0, 0, 4, 4) },
      {
        op: 'room.add',
        room: { ...square('r2', 4, 0, 8, 4), kind: 'dungeon' as never },
      },
      { op: 'room.add', room: square('r3', 4, 0, 8, 4) },
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, false, true]);
    expect(results[1]).toMatchObject({ ok: false, code: 'INVALID_ENUM' });
    expect(doc.rooms.map((r) => r.id)).toEqual(['r1', 'r3']);
  });

  it('refuses a room with a broken outline and walls, and goes on', () => {
    const broken = [
      [[0, 0], null, [4, 4], [0, 4]],
      [
        [0, 0],
        [4, 0],
        [4, 'x'],
        [0, 4],
      ],
      [
        [0, 0],
        [4, 0],
        [Infinity, 4],
        [0, 4],
      ],
      [
        [0, 0],
        [4, 0, 1],
        [4, 4],
        [0, 4],
      ],
    ];
    for (const polygon of broken) {
      let out: ReturnType<typeof applyOps> | undefined;
      expect(() => {
        out = applyOps(base(), [
          {
            op: 'room.add',
            room: { ...square('bad', 0, 0, 4, 4), polygon: polygon as never },
            withWalls: true,
          },
          { op: 'room.add', room: square('ok', 4, 0, 8, 4), withWalls: true },
        ]);
      }).not.toThrow();
      expect(out?.results.map((r) => r.ok)).toEqual([false, true]);
      expect(out?.doc.rooms.map((r) => r.id)).toEqual(['ok']);
      expect(out?.doc.walls).toHaveLength(4);
    }
  });

  it('refuses unknown ops and ops F1 does not implement (fail closed)', () => {
    const { doc, results } = applyOps(base(), [
      { op: 'nuke' } as never,
      null as never,
      { op: 'room.remove', id: 'r1' },
      { op: 'toString' } as never,
      { op: '__proto__' } as never,
    ]);
    expect(results.map((r) => (r.ok ? 'ok' : r.code))).toEqual([
      'UNSUPPORTED_OP',
      'UNSUPPORTED_OP',
      'UNSUPPORTED_OP',
      'UNSUPPORTED_OP',
      'UNSUPPORTED_OP',
    ]);
    expect(doc).toEqual(base());
  });

  it('refuses unknown fields on an op', () => {
    const { results } = applyOps(base(), [
      { op: 'room.add', room: square('r1', 0, 0, 4, 4), sneaky: true } as never,
    ]);
    expect(results[0]).toMatchObject({ ok: false, code: 'INVALID_OP' });
  });

  it('replaces the placement of a device placed twice', () => {
    const place = (x: number): LayoutOp => ({
      op: 'device.place',
      placement: {
        deviceId: LIGHT,
        levelId: 'l0',
        position: [x, 2.5, 1],
        mount: 'ceiling',
        rotation: 0,
      },
    });
    const { doc } = applyOps(base(), [place(1), place(3)]);
    expect(doc.devices).toHaveLength(1);
    expect(doc.devices[0].position[0]).toBe(3);
  });

  it('unplaces a device, and says so when it was not placed', () => {
    const placed = applyOps(base(), [
      {
        op: 'device.place',
        placement: {
          deviceId: LIGHT,
          levelId: 'l0',
          position: [1, 2.5, 1],
          mount: 'ceiling',
          rotation: 0,
        },
      },
    ]).doc;
    const { doc, results } = applyOps(placed, [
      { op: 'device.unplace', deviceId: LIGHT },
      { op: 'device.unplace', deviceId: LIGHT },
    ]);
    expect(doc.devices).toHaveLength(0);
    expect(results[1]).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('adds a door to a wall that does not exist: NOT_FOUND', () => {
    const { results } = applyOps(base(), [
      {
        op: 'opening.add',
        wallId: 'nope',
        opening: {
          id: 'd1',
          kind: 'door',
          offset: 0,
          width: 0.9,
          height: 2.1,
          sill: 0,
        },
      },
    ]);
    expect(results[0]).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('shares walls with a neighbour instead of doubling them', () => {
    const { doc } = applyOps(base(), [
      { op: 'room.add', room: square('r1', 0, 0, 4, 4), withWalls: true },
      { op: 'room.add', room: square('r2', 4, 0, 8, 4), withWalls: true },
    ]);
    // r1: 4 walls; r2 only adds its 3 uncovered sides.
    expect(doc.walls).toHaveLength(7);
    expect(new Set(doc.walls.map((w) => w.id)).size).toBe(7);
    expect(validateLayout(doc).ok).toBe(true);
  });

  it('only adds the uncovered part of a partly shared edge', () => {
    const { doc } = applyOps(base(), [
      { op: 'room.add', room: square('r1', 0, 0, 4, 4), withWalls: true },
      { op: 'room.add', room: square('r2', 4, 1, 6, 6), withWalls: true },
    ]);
    // r2's left edge x=4 runs z 1..6; z 1..4 is r1's wall already.
    const onX4 = doc.walls.filter((w) => w.a[0] === 4 && w.b[0] === 4);
    const spans = onX4
      .map((w) => [Math.min(w.a[1], w.b[1]), Math.max(w.a[1], w.b[1])])
      .sort((p, q) => p[0] - q[0]);
    expect(spans).toEqual([
      [0, 4],
      [4, 6],
    ]);
  });
});
