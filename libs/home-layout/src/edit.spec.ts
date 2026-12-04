import { CATALOG } from './catalog';
import {
  addLevelOp,
  duplicateItemOp,
  emptyLayout,
  fitOpening,
  freshId,
  itemCollisions,
  itemFootprint,
  nearestWall,
  ownWalls,
  rectPolygon,
  removeOps,
  snapAngle,
  snapPoint,
  snapToGrid,
} from './edit';
import { applyOps } from './ops';
import type { HomeLayoutDoc, Item, Room, Wall } from './types';
import { validateLayout } from './validate';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';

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

const wall = (id: string, a: [number, number], b: [number, number]): Wall => ({
  id,
  levelId: 'l0',
  a,
  b,
  thickness: 0.12,
  openings: [],
});

const sofa = (id: string, x: number, z: number, rotation = 0): Item => ({
  id,
  levelId: 'l0',
  catalogId: 'sofa-3',
  position: [x, 0, z],
  rotation,
});

/** Two rooms (7 walls), a door on the shared wall, a sofa, a light. */
function home(): HomeLayoutDoc {
  const { doc, results } = applyOps(emptyLayout('Ground floor'), [
    { op: 'room.add', room: square('r1', 0, 0, 4, 4), withWalls: true },
    { op: 'room.add', room: square('r2', 4, 0, 8, 4), withWalls: true },
    { op: 'item.add', item: sofa('i1', 2, 3) },
    {
      op: 'device.place',
      placement: {
        deviceId: LIGHT,
        levelId: 'l0',
        position: [2, 2.5, 2],
        mount: 'ceiling',
        rotation: 0,
      },
    },
  ]);
  expect(results.every((r) => r.ok)).toBe(true);
  const shared = doc.walls.find((w) => w.a[0] === 4 && w.b[0] === 4) as Wall;
  return applyOps(doc, [
    {
      op: 'opening.add',
      wallId: shared.id,
      opening: {
        id: 'd1',
        kind: 'door',
        offset: 1,
        width: 0.9,
        height: 2.1,
        sill: 0,
      },
    },
  ]).doc;
}

describe('emptyLayout', () => {
  it('is a valid home with one level and nothing else', () => {
    const doc = emptyLayout('Planta baja');
    expect(validateLayout(doc).ok).toBe(true);
    expect(doc.levels).toEqual([
      { id: 'l0', name: 'Planta baja', elevation: 0, height: 2.6 },
    ]);
    expect(doc.rooms).toEqual([]);
  });
});

describe('freshId', () => {
  it('never reuses an id of any collection', () => {
    const doc = home();
    const id = freshId(doc, 'r');
    expect(id).toMatch(/^r\d+$/);
    expect(doc.rooms.some((r) => r.id === id)).toBe(false);
    const walls = new Set(doc.walls.map((w) => w.id));
    const w = freshId(doc, 'w');
    expect(walls.has(w)).toBe(false);
    expect(freshId(doc, 'd')).not.toBe('d1'); // the door's id
  });
});

describe('snapping', () => {
  it('snaps to the 25 cm grid without float noise or -0', () => {
    expect(snapToGrid(1.13)).toBe(1.25);
    expect(snapToGrid(1.12)).toBe(1);
    expect(snapToGrid(-0.1)).toBe(0);
    expect(Object.is(snapToGrid(-0.1), -0)).toBe(false);
    expect(snapToGrid(0.3, 0.1)).toBe(0.3);
  });

  it('snaps angles to 15° steps in [0, 360)', () => {
    expect(snapAngle(8)).toBe(15);
    expect(snapAngle(-10)).toBe(345);
    expect(snapAngle(359)).toBe(0);
    expect(snapAngle(100, 90)).toBe(90);
  });

  it('snaps a point to a nearby corner, else to the grid', () => {
    const doc = home();
    expect(snapPoint(doc, 'l0', [4.1, 0.12])).toEqual([4, 0]);
    expect(snapPoint(doc, 'l0', [6.1, 2.9])).toEqual([6, 3]);
    // Corners of another level do not count.
    expect(snapPoint(doc, 'l9', [4.1, 0.12])).toEqual([4, 0]);
    expect(snapPoint(doc, 'l9', [4.2, 0.2])).toEqual([4.25, 0.25]);
  });
});

describe('rectPolygon', () => {
  it('makes a rectangle from two corners in any order', () => {
    expect(rectPolygon([4, 3], [1, 0])).toEqual([
      [1, 0],
      [4, 0],
      [4, 3],
      [1, 3],
    ]);
  });

  it('refuses rectangles too small for a room (fail closed)', () => {
    expect(rectPolygon([0, 0], [0.75, 0.75])).toBeNull(); // 0.56 m²
    expect(rectPolygon([0, 0], [0.25, 8])).toBeNull(); // too thin
    expect(rectPolygon([0, 0], [0, 4])).toBeNull();
    expect(rectPolygon([0, 0], [Number.NaN, 4])).toBeNull();
  });
});

describe('nearestWall', () => {
  it('finds the wall under a point and where along it', () => {
    const doc = home();
    const hit = nearestWall(doc, 'l0', [4.05, 2.5], 0.3);
    expect(hit?.wall.a[0]).toBe(4);
    expect(hit?.wall.b[0]).toBe(4);
    expect(hit?.offset).toBeCloseTo(2.5);
    expect(hit?.distance).toBeCloseTo(0.05);
  });

  it('finds nothing far from walls or on another level', () => {
    const doc = home();
    expect(nearestWall(doc, 'l0', [2, 2], 0.3)).toBeNull();
    expect(nearestWall(doc, 'l9', [4.05, 2.5], 0.3)).toBeNull();
  });
});

describe('fitOpening', () => {
  const w = { ...wall('w1', [0, 0], [4, 0]) };

  it('centres the opening on the pointer, kept inside the wall', () => {
    expect(fitOpening(w, 2, 1)).toEqual({ offset: 1.5 });
    expect(fitOpening(w, 0.1, 1)).toEqual({ offset: 0 });
    expect(fitOpening(w, 3.9, 1)).toEqual({ offset: 3 });
  });

  it('slides clear of the other openings', () => {
    const withDoor: Wall = {
      ...w,
      openings: [
        { id: 'd1', kind: 'door', offset: 1.5, width: 1, height: 2.1, sill: 0 },
      ],
    };
    // Pointer on the door's left half: lands left of it.
    expect(fitOpening(withDoor, 1.7, 1)).toEqual({ offset: 0.5 });
    // Moving the door itself ignores its own span.
    expect(fitOpening(withDoor, 3, 1, 'd1')).toEqual({ offset: 2.5 });
  });

  it('says how much room is left when it cannot fit', () => {
    const short = wall('w2', [0, 0], [0.8, 0]);
    expect(fitOpening(short, 0.4, 0.9)).toEqual({
      error: 'NO_SPACE',
      free: 0.8,
    });
  });
});

describe('itemFootprint and itemCollisions', () => {
  it('turns the footprint with the item', () => {
    const { w, d } = CATALOG['sofa-3'];
    const flat = itemFootprint(sofa('a', 0, 0));
    const turned = itemFootprint(sofa('a', 0, 0, 90));
    const span = (pts: [number, number][], k: 0 | 1) =>
      Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]));
    expect(span(flat ?? [], 0)).toBeCloseTo(w);
    expect(span(turned ?? [], 0)).toBeCloseTo(d);
    expect(itemFootprint({ ...sofa('a', 0, 0), catalogId: 'nope' })).toBeNull();
  });

  it('reports overlapping items and crossing walls, not touching ones', () => {
    const doc = home();
    expect(itemCollisions(doc, sofa('x', 2, 3))).toEqual(['i1']);
    expect(itemCollisions(doc, sofa('x', 2, 1))).toEqual([]);
    // Straddling the shared wall at x = 4.
    const across = itemCollisions(doc, sofa('x', 4, 1.5));
    expect(across).toHaveLength(1);
    expect(across[0]).toMatch(/^w/);
    // An item never collides with itself.
    expect(itemCollisions(doc, doc.items[0])).toEqual([]);
  });
});

describe('removeOps', () => {
  it('removes each kind of entity, and nothing for an unknown one', () => {
    const doc = home();
    const shared = doc.walls.find((w) => w.openings.length > 0) as Wall;
    const cases = [
      { kind: 'item', id: 'i1' },
      { kind: 'device', id: LIGHT },
      { kind: 'wall', id: shared.id },
      { kind: 'opening', wallId: shared.id, id: 'd1' },
      { kind: 'room', id: 'r2', withWalls: true },
      { kind: 'room', id: 'r2' },
    ] as const;
    for (const ref of cases) {
      const ops = removeOps(doc, ref);
      expect(ops.length).toBeGreaterThan(0);
      expect(applyOps(doc, ops).results.every((r) => r.ok)).toBe(true);
    }
    expect(removeOps(doc, { kind: 'item', id: 'nope' })).toEqual([]);
    expect(removeOps(doc, { kind: 'level', id: 'nope' })).toEqual([]);
    expect(removeOps(doc, { kind: 'bogus', id: 'x' } as never)).toEqual([]);
  });

  it('empties a level, children first, then removes it', () => {
    const base = home();
    const add = addLevelOp(base, 'Upper');
    expect(add).not.toBeNull();
    const withUpper = applyOps(base, add ? [add] : []).doc;
    const upper = withUpper.levels[1].id;
    const filled = applyOps(withUpper, [
      {
        op: 'room.add',
        room: { ...square('u1', 0, 0, 4, 4), levelId: upper },
        withWalls: true,
      },
      {
        op: 'item.add',
        item: { ...sofa('u2', 2, 2), levelId: upper },
      },
    ]).doc;
    const ops = removeOps(filled, { kind: 'level', id: upper });
    expect(ops[ops.length - 1]).toEqual({ op: 'level.remove', id: upper });
    const { doc, results } = applyOps(filled, ops);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(doc.levels).toHaveLength(1);
    expect(doc.rooms.map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('never removes the last level', () => {
    expect(removeOps(home(), { kind: 'level', id: 'l0' })).toEqual([]);
  });
});

describe('ownWalls', () => {
  it('lists the walls a room takes with it, not the shared one', () => {
    const doc = home();
    const r2 = doc.rooms.find((r) => r.id === 'r2') as Room;
    const own = ownWalls(doc, r2);
    expect(own).toHaveLength(3);
    const shared = doc.walls.find((w) => w.openings.length > 0) as Wall;
    expect(own).not.toContain(shared.id);
  });
});

describe('duplicateItemOp and addLevelOp', () => {
  it('duplicates an item beside the original with a fresh id', () => {
    const doc = home();
    const op = duplicateItemOp(doc, 'i1');
    expect(op?.op).toBe('item.add');
    const { doc: next, results } = applyOps(doc, op ? [op] : []);
    expect(results[0].ok).toBe(true);
    expect(next.items).toHaveLength(2);
    expect(next.items[1].id).not.toBe('i1');
    expect(next.items[1].position).toEqual([2.5, 0, 3.5]);
    expect(duplicateItemOp(doc, 'nope')).toBeNull();
  });

  it('stacks a new level on the highest one, up to the limit', () => {
    let doc = home();
    for (let k = 0; k < 3; k++) {
      const op = addLevelOp(doc, `L${k}`);
      expect(op).not.toBeNull();
      doc = applyOps(doc, op ? [op] : []).doc;
    }
    expect(doc.levels.map((l) => l.elevation)).toEqual([0, 2.6, 5.2, 7.8]);
    expect(addLevelOp(doc, 'Too many')).toBeNull();
  });
});
