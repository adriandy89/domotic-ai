import { applyOps } from './ops';
import { emptyLayout } from './edit';
import { pointInPolygon } from './geometry';
import { planShapes, PLAN_MARGIN } from './plan';
import type { LayoutOp } from './ops';
import type { HomeLayoutDoc, Vec2 } from './types';

const DEVICE = '00000000-0000-4000-8000-000000000001';
const UPSTAIRS = '00000000-0000-4000-8000-000000000002';

const near = (a: Vec2, b: Vec2) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
};

function build(ops: LayoutOp[]): HomeLayoutDoc {
  const out = applyOps(emptyLayout('Baja'), ops);
  const failed = out.results.filter((r) => !r.ok);
  if (failed.length) throw new Error(JSON.stringify(failed));
  return out.doc;
}

/** A 6 × 4 room at the origin with walls, a door and a window. */
function home(): HomeLayoutDoc {
  const base = build([
    {
      op: 'room.add',
      room: {
        id: 'r1',
        levelId: 'l0',
        name: 'Salón',
        kind: 'living',
        polygon: [
          [0, 0],
          [6, 0],
          [6, 4],
          [0, 4],
        ],
        floor: 'wood',
      },
      withWalls: true,
    },
    {
      op: 'level.add',
      level: { id: 'l1', name: 'Primera', elevation: 2.8, height: 2.6 },
    },
    {
      op: 'room.add',
      room: {
        id: 'r2',
        levelId: 'l1',
        name: 'Ático',
        kind: 'storage',
        polygon: [
          [20, 0],
          [24, 0],
          [24, 4],
          [20, 4],
        ],
        floor: 'wood',
      },
      withWalls: false,
    },
    {
      op: 'device.place',
      placement: {
        deviceId: DEVICE,
        levelId: 'l0',
        position: [3, 2.4, 2],
        mount: 'ceiling',
        rotation: 0,
      },
    },
    {
      op: 'device.place',
      placement: {
        deviceId: UPSTAIRS,
        levelId: 'l1',
        position: [22, 2.4, 2],
        mount: 'ceiling',
        rotation: 0,
      },
    },
  ]);
  // The wall along z = 0 (from x 0 to 6): a door and a window in it.
  const top = base.walls.find(
    (w) => w.levelId === 'l0' && w.a[1] === 0 && w.b[1] === 0,
  )!;
  return {
    ...base,
    walls: base.walls.map((w) =>
      w.id === top.id
        ? {
            ...w,
            openings: [
              {
                id: 'o1',
                kind: 'door' as const,
                offset: 1,
                width: 0.9,
                height: 2.1,
                sill: 0,
                hinge: 'left' as const,
              },
              {
                id: 'o2',
                kind: 'window' as const,
                offset: 3,
                width: 1.5,
                height: 1.2,
                sill: 0.9,
              },
            ],
          }
        : w,
    ),
  };
}

describe('planShapes', () => {
  it('frames the rooms and walls of one level, with a margin', () => {
    const doc = home();
    const shapes = planShapes(doc, 'l0');
    const t = doc.walls[0].thickness;
    // The walls stick out half their thickness beyond the rooms.
    expect(shapes.viewBox.x).toBeCloseTo(-t / 2 - PLAN_MARGIN, 6);
    expect(shapes.viewBox.y).toBeLessThanOrEqual(-t / 2 - PLAN_MARGIN + 1e-6);
    expect(shapes.viewBox.width).toBeCloseTo(6 + t + 2 * PLAN_MARGIN, 6);
    // The other level's attic never widens it.
    expect(shapes.viewBox.x + shapes.viewBox.width).toBeLessThan(20);
    expect(shapes.rooms.map((r) => r.id)).toEqual(['r1']);
  });

  it('keeps the frame from being too tall or too flat', () => {
    const doc = build([
      {
        op: 'room.add',
        room: {
          id: 'r1',
          levelId: 'l0',
          name: 'Pasillo',
          kind: 'hall',
          polygon: [
            [0, 0],
            [1, 0],
            [1, 12],
            [0, 12],
          ],
          floor: 'tile',
        },
        withWalls: false,
      },
    ]);
    const { viewBox } = planShapes(doc, 'l0');
    expect(viewBox.width / viewBox.height).toBeGreaterThanOrEqual(1 - 1e-9);
    // Widened evenly: the hall stays in the middle.
    expect(viewBox.x + viewBox.width / 2).toBeCloseTo(0.5, 6);
  });

  it('frames an empty level with a default box', () => {
    const shapes = planShapes(emptyLayout('Baja'), 'l0');
    expect(shapes.rooms).toEqual([]);
    expect(shapes.walls).toEqual([]);
    expect(shapes.viewBox.width).toBeGreaterThan(0);
    expect(shapes.viewBox.height).toBeGreaterThan(0);
  });

  it('gives each room its area and a label point inside it', () => {
    const doc = build([
      {
        op: 'room.add',
        room: {
          id: 'el',
          levelId: 'l0',
          name: 'L',
          kind: 'living',
          // An L whose centroid falls outside it.
          polygon: [
            [0, 0],
            [6, 0],
            [6, 1],
            [1, 1],
            [1, 6],
            [0, 6],
          ],
          floor: 'wood',
        },
        withWalls: false,
      },
    ]);
    const [room] = planShapes(doc, 'l0').rooms;
    expect(room).toMatchObject({ id: 'el', name: 'L', kind: 'living' });
    expect(room.area).toBeCloseTo(11, 6);
    expect(pointInPolygon(room.label, room.points)).toBe(true);
  });

  it('leaves the openings out of the walls and closes the corners', () => {
    const doc = home();
    const shapes = planShapes(doc, 'l0');
    const top = doc.walls.find((w) => w.openings.length === 2)!;
    const t = top.thickness;
    const wall = shapes.walls.find((w) => w.id === top.id)!;
    // Solid: [0, 1] (to the door), [1.9, 3] (to the window), [4.5, 6].
    const spans = wall.pieces
      .map((quad) => [
        Math.min(...quad.map((p) => p[0])),
        Math.max(...quad.map((p) => p[0])),
      ])
      .sort((a, b) => a[0] - b[0]);
    expect(spans).toHaveLength(3);
    // The ends of the wall reach half a thickness further (the corners);
    // the edges of an opening do not.
    expect(spans[0][0]).toBeCloseTo(-t / 2, 6);
    expect(spans[0][1]).toBeCloseTo(1, 6);
    expect(spans[1][0]).toBeCloseTo(1.9, 6);
    expect(spans[1][1]).toBeCloseTo(3, 6);
    expect(spans[2][0]).toBeCloseTo(4.5, 6);
    expect(spans[2][1]).toBeCloseTo(6 + t / 2, 6);
    // Every piece is the wall's thickness across.
    for (const quad of wall.pieces) {
      const zs = quad.map((p) => p[1]);
      expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(t, 6);
    }
  });

  it('draws a door swing from its hinge and a window across its gap', () => {
    const doc = home();
    const shapes = planShapes(doc, 'l0');
    const door = shapes.openings.find((o) => o.id === 'o1')!;
    expect(door.kind).toBe('door');
    near(door.a, [1, 0]);
    near(door.b, [1.9, 0]);
    // Hinged on the left (the wall's `a` side), swung a full width out.
    near(door.swing!.hinge, [1, 0]);
    near(door.swing!.closed, [1.9, 0]);
    expect(
      Math.hypot(
        door.swing!.open[0] - door.swing!.hinge[0],
        door.swing!.open[1] - door.swing!.hinge[1],
      ),
    ).toBeCloseTo(0.9, 6);
    expect(door.swing!.open[0]).toBeCloseTo(1, 6);
    expect(door.swing!.radius).toBeCloseTo(0.9, 6);
    // From (1.9, 0) round to (1, 0.9) about (1, 0): clockwise on screen.
    expect(door.swing!.sweep).toBe(1);

    const window = shapes.openings.find((o) => o.id === 'o2')!;
    expect(window.kind).toBe('window');
    expect(window.swing).toBeUndefined();
    near(window.a, [3, 0]);
    near(window.b, [4.5, 0]);
    expect(window.thickness).toBeCloseTo(doc.walls[0].thickness, 6);
  });

  it('hinges a right-handed door on the far edge', () => {
    const doc = home();
    const right = {
      ...doc,
      walls: doc.walls.map((w) => ({
        ...w,
        openings: w.openings.map((o) =>
          o.id === 'o1' ? { ...o, hinge: 'right' as const } : o,
        ),
      })),
    };
    const door = planShapes(right, 'l0').openings.find((o) => o.id === 'o1')!;
    near(door.swing!.hinge, [1.9, 0]);
    near(door.swing!.closed, [1, 0]);
    expect(door.swing!.open[0]).toBeCloseTo(1.9, 6);
  });

  it('lists the devices placed on the level, on the floor plane', () => {
    const shapes = planShapes(home(), 'l0');
    expect(shapes.devices).toEqual([{ deviceId: DEVICE, at: [3, 2] }]);
    expect(planShapes(home(), 'l1').devices).toEqual([
      { deviceId: UPSTAIRS, at: [22, 2] },
    ]);
  });
});
