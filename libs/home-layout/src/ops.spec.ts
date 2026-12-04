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
      { op: 'room.delete', id: 'r1' } as never,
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

describe('applyOps — editing ops', () => {
  const DOOR = {
    id: 'd1',
    kind: 'door' as const,
    offset: 1,
    width: 0.9,
    height: 2.1,
    sill: 0,
    hinge: 'left' as const,
  };

  /** Two rooms side by side (7 walls), a door on the shared wall, a sofa. */
  function two() {
    const { doc } = applyOps(base(), [
      { op: 'room.add', room: square('r1', 0, 0, 4, 4), withWalls: true },
      { op: 'room.add', room: square('r2', 4, 0, 8, 4), withWalls: true },
    ]);
    const shared = doc.walls.find(
      (w) => w.a[0] === 4 && w.b[0] === 4,
    ) as (typeof doc.walls)[number];
    const out = applyOps(doc, [
      { op: 'opening.add', wallId: shared.id, opening: DOOR },
      {
        op: 'item.add',
        item: {
          id: 'i1',
          levelId: 'l0',
          catalogId: 'sofa-3',
          position: [2, 0, 3],
          rotation: 0,
        },
      },
    ]);
    expect(out.results.every((r) => r.ok)).toBe(true);
    return { doc: out.doc, shared: shared.id };
  }

  it('updates a room: name, kind, floor and outline', () => {
    const { doc } = two();
    const { doc: next, results } = applyOps(doc, [
      {
        op: 'room.update',
        id: 'r1',
        patch: { name: 'Salón', kind: 'living', floor: 'tile' },
      },
      {
        op: 'room.update',
        id: 'r1',
        patch: { polygon: square('x', 0, 0, 3, 4).polygon },
      },
    ]);
    expect(results).toEqual([
      { ok: true, id: 'r1' },
      { ok: true, id: 'r1' },
    ]);
    const r1 = next.rooms.find((r) => r.id === 'r1');
    expect(r1).toMatchObject({ name: 'Salón', kind: 'living', floor: 'tile' });
    expect(r1?.polygon[1]).toEqual([3, 0]);
  });

  it('renames a level and changes its wall height, within the limits', () => {
    const { doc } = two();
    const { doc: next, results } = applyOps(doc, [
      { op: 'level.update', id: 'l0', patch: { name: 'Bajo', height: 2.8 } },
      { op: 'level.update', id: 'l0', patch: { height: 9 } },
      { op: 'level.update', id: 'l0', patch: { elevation: 3 } as never },
      { op: 'level.update', id: 'l0', patch: {} },
      { op: 'level.update', id: 'l9', patch: { name: 'x' } },
    ]);
    expect(results.map((r) => (r.ok ? 'ok' : r.code))).toEqual([
      'ok',
      'OUT_OF_RANGE',
      'INVALID_OP',
      'INVALID_OP',
      'NOT_FOUND',
    ]);
    expect(next.levels[0]).toMatchObject({ name: 'Bajo', height: 2.8 });
  });

  it('refuses a room update the engine would not accept, and goes on', () => {
    const { doc } = two();
    const bowTie = [
      [0, 0],
      [4, 4],
      [4, 0],
      [0, 4],
    ] as [number, number][];
    const { doc: next, results } = applyOps(doc, [
      { op: 'room.update', id: 'r1', patch: { polygon: bowTie } },
      { op: 'room.update', id: 'r1', patch: { name: 'Ok' } },
    ]);
    expect(results.map((r) => r.ok)).toEqual([false, true]);
    expect(next.rooms[0].polygon).toEqual(doc.rooms[0].polygon);
  });

  it('refuses malformed patches (fail closed)', () => {
    const { doc, shared } = two();
    const { results } = applyOps(doc, [
      { op: 'room.update', id: 'r1', patch: {} },
      { op: 'room.update', id: 'r1', patch: { levelId: 'l9' } as never },
      { op: 'room.update', id: 'r1', patch: null as never },
      { op: 'room.update', id: 'r1', patch: { name: null } as never },
      { op: 'room.update', id: 'nope', patch: { name: 'x' } },
      { op: 'wall.update', id: shared, patch: { a: null } as never },
      { op: 'item.update', id: 'i1', patch: { levelId: 'l0' } as never },
    ]);
    expect(results.map((r) => (r.ok ? 'ok' : r.code))).toEqual([
      'INVALID_OP',
      'INVALID_OP',
      'INVALID_OP',
      'INVALID_OP',
      'NOT_FOUND',
      'INVALID_OP',
      'INVALID_OP',
    ]);
  });

  it('removes a room with its own walls, keeping a shared one', () => {
    const { doc, shared } = two();
    const { doc: next, results } = applyOps(doc, [
      { op: 'room.remove', id: 'r2', withWalls: true },
    ]);
    expect(results[0]).toMatchObject({ ok: true, id: 'r2' });
    const removed = results[0].ok ? (results[0].removed ?? []) : [];
    expect(removed).toHaveLength(3);
    expect(next.rooms.map((r) => r.id)).toEqual(['r1']);
    expect(next.walls).toHaveLength(4);
    expect(next.walls.some((w) => w.id === shared)).toBe(true);
    expect(validateLayout(next).ok).toBe(true);
  });

  it('removes a room alone when asked to keep its walls', () => {
    const { doc } = two();
    const { doc: next } = applyOps(doc, [{ op: 'room.remove', id: 'r2' }]);
    expect(next.rooms).toHaveLength(1);
    expect(next.walls).toHaveLength(7);
  });

  it('updates a wall, and null clears an optional field', () => {
    const { doc, shared } = two();
    const { doc: next, results } = applyOps(doc, [
      {
        op: 'wall.update',
        id: shared,
        patch: { thickness: 0.15, color: '#aabbcc', height: 2.4 },
      },
      { op: 'wall.update', id: shared, patch: { color: null } as never },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    const wall = next.walls.find((w) => w.id === shared);
    expect(wall).toMatchObject({ thickness: 0.15, height: 2.4 });
    expect(wall && 'color' in wall).toBe(false);
  });

  it('refuses shortening a wall below its door', () => {
    const { doc, shared } = two();
    const { results } = applyOps(doc, [
      { op: 'wall.update', id: shared, patch: { b: [4, 1.5] } },
    ]);
    expect(results[0].ok).toBe(false);
  });

  it('removes a wall, and says so when there is none', () => {
    const { doc, shared } = two();
    const { doc: next, results } = applyOps(doc, [
      { op: 'wall.remove', id: shared },
      { op: 'wall.remove', id: shared },
    ]);
    expect(results.map((r) => (r.ok ? 'ok' : r.code))).toEqual([
      'ok',
      'NOT_FOUND',
    ]);
    expect(next.walls).toHaveLength(6);
  });

  it('moves, changes and removes a door', () => {
    const { doc, shared } = two();
    const { doc: next, results } = applyOps(doc, [
      {
        op: 'opening.update',
        wallId: shared,
        id: 'd1',
        patch: { offset: 2, hinge: 'right' },
      },
    ]);
    expect(results[0]).toEqual({ ok: true, id: 'd1' });
    const door = next.walls.find((w) => w.id === shared)?.openings[0];
    expect(door).toMatchObject({ offset: 2, hinge: 'right', width: 0.9 });

    const cleared = applyOps(next, [
      {
        op: 'opening.update',
        wallId: shared,
        id: 'd1',
        patch: { hinge: null } as never,
      },
    ]).doc;
    expect(
      cleared.walls.find((w) => w.id === shared)?.openings[0],
    ).not.toHaveProperty('hinge');

    const gone = applyOps(next, [
      { op: 'opening.remove', wallId: shared, id: 'd1' },
      { op: 'opening.remove', wallId: shared, id: 'd1' },
      { op: 'opening.update', wallId: 'nope', id: 'd1', patch: { offset: 1 } },
    ]);
    expect(gone.results.map((r) => (r.ok ? 'ok' : r.code))).toEqual([
      'ok',
      'NOT_FOUND',
      'NOT_FOUND',
    ]);
    expect(gone.doc.walls.find((w) => w.id === shared)?.openings).toEqual([]);
  });

  it('refuses sliding a door off its wall', () => {
    const { doc, shared } = two();
    const { results } = applyOps(doc, [
      {
        op: 'opening.update',
        wallId: shared,
        id: 'd1',
        patch: { offset: 3.5 },
      },
    ]);
    expect(results[0].ok).toBe(false);
  });

  it('moves, turns, recolours and removes an item', () => {
    const { doc } = two();
    const { doc: next, results } = applyOps(doc, [
      {
        op: 'item.update',
        id: 'i1',
        patch: { position: [2, 0, 2], rotation: 90, color: '#334455' },
      },
    ]);
    expect(results[0]).toEqual({ ok: true, id: 'i1' });
    expect(next.items[0]).toMatchObject({
      position: [2, 0, 2],
      rotation: 90,
      color: '#334455',
    });
    const { doc: last, results: r2 } = applyOps(next, [
      { op: 'item.update', id: 'i1', patch: { color: null } as never },
      { op: 'item.remove', id: 'i1' },
      { op: 'item.remove', id: 'i1' },
    ]);
    expect(r2.map((r) => (r.ok ? 'ok' : r.code))).toEqual([
      'ok',
      'ok',
      'NOT_FOUND',
    ]);
    expect(last.items).toEqual([]);
  });

  it('removes an empty level only', () => {
    const { doc } = two();
    const upper = {
      id: 'l1',
      name: 'Upper',
      elevation: 2.8,
      height: 2.6,
    };
    const { doc: next, results } = applyOps(doc, [
      { op: 'level.add', level: upper },
      { op: 'level.remove', id: 'l0' },
      { op: 'level.remove', id: 'l1' },
      { op: 'level.remove', id: 'l1' },
    ]);
    expect(results.map((r) => (r.ok ? 'ok' : r.code))).toEqual([
      'ok',
      'NOT_EMPTY',
      'ok',
      'NOT_FOUND',
    ]);
    expect(next.levels.map((l) => l.id)).toEqual(['l0']);
    // The last level of a home stays.
    expect(
      applyOps(base(), [{ op: 'level.remove', id: 'l0' }]).results[0].ok,
    ).toBe(false);
  });

  it('never mutates its input with the editing ops either', () => {
    const { doc, shared } = two();
    const input = freeze(structuredClone(doc));
    expect(() =>
      applyOps(input, [
        { op: 'room.update', id: 'r1', patch: { name: 'X' } },
        { op: 'room.remove', id: 'r2', withWalls: true },
        { op: 'wall.update', id: shared, patch: { thickness: 0.2 } },
        {
          op: 'opening.update',
          wallId: shared,
          id: 'd1',
          patch: { offset: 2 },
        },
        { op: 'opening.remove', wallId: shared, id: 'd1' },
        { op: 'item.update', id: 'i1', patch: { rotation: 45 } },
        { op: 'item.remove', id: 'i1' },
        { op: 'wall.remove', id: shared },
      ]),
    ).not.toThrow();
    expect(input).toEqual(doc);
  });
});
