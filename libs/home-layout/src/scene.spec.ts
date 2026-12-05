import { emptyLayout } from './edit';
import { applyOps } from './ops';
import { itemBoxes, openingBoxes, sceneModel, wallBoxes } from './scene';
import type { HomeLayoutDoc, Item, Wall } from './types';
import type { LayoutOp } from './ops';

const wall = (
  a: [number, number],
  b: [number, number],
  extra: Partial<Wall> = {},
): Wall => ({
  id: 'w',
  levelId: 'l0',
  a,
  b,
  thickness: 0.2,
  openings: [],
  ...extra,
});

describe('wallBoxes', () => {
  it('draws a plain wall as one box along it', () => {
    const [box] = wallBoxes(wall([0, 0], [4, 0]), 2.5, 2.5, 0);
    expect(box.size).toEqual([4, 2.5, 0.2]);
    expect(box.position).toEqual([2, 1.25, 0]);
    expect(box.rotationY).toBeCloseTo(0);
  });

  it('turns a wall along +z by -90°', () => {
    const [box] = wallBoxes(wall([1, 0], [1, 3]), 2.5, 2.5, 0);
    expect(box.rotationY).toBeCloseTo(-Math.PI / 2);
    expect(box.position[0]).toBeCloseTo(1);
    expect(box.position[2]).toBeCloseTo(1.5);
    expect(box.size[0]).toBeCloseTo(3);
  });

  it('leaves the hole of a door and keeps its lintel', () => {
    const w = wall([0, 0], [4, 0], {
      openings: [
        { id: 'd', kind: 'door', offset: 1, width: 1, height: 2.1, sill: 0 },
      ],
    });
    const boxes = wallBoxes(w, 2.5, 2.5, 0);
    expect(boxes).toHaveLength(3);
    const lintel = boxes.find((b) => b.size[1] < 1)!;
    expect(lintel.position[0]).toBeCloseTo(1.5);
    expect(lintel.position[1]).toBeCloseTo(2.3);
  });

  it('cuts a lowered wall, lintels included, and lifts it to the level', () => {
    const w = wall([0, 0], [4, 0], {
      openings: [
        { id: 'd', kind: 'door', offset: 1, width: 1, height: 2.1, sill: 0 },
      ],
    });
    const boxes = wallBoxes(w, 2.5, 0.3, 3);
    expect(boxes).toHaveLength(2);
    for (const b of boxes) {
      expect(b.size[1]).toBeCloseTo(0.3);
      expect(b.position[1]).toBeCloseTo(3.15);
    }
  });

  it('draws nothing for a wall of no length', () => {
    expect(wallBoxes(wall([1, 1], [1, 1]), 2.5, 2.5, 0)).toEqual([]);
  });
});

describe('itemBoxes', () => {
  const item = (rotation: number): Item => ({
    id: 'i',
    levelId: 'l0',
    catalogId: 'nightstand',
    position: [2, 0, 3],
    rotation,
  });

  it('places every catalog part around the item', () => {
    const parts = itemBoxes(item(0), 0);
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) {
      expect(p.box.position[1]).toBeGreaterThan(0);
      expect(Math.abs(p.box.position[0] - 2)).toBeLessThan(0.5);
    }
  });

  it('turns the parts with the item: 90° sends the front to +x', () => {
    const a = itemBoxes(item(0), 0);
    const b = itemBoxes(item(90), 0);
    a.forEach((p, i) => {
      const lx = p.box.position[0] - 2;
      const lz = p.box.position[2] - 3;
      // (x, z) → (x cos θ + z sin θ, −x sin θ + z cos θ) at θ = 90°.
      expect(b[i].box.position[0] - 2).toBeCloseTo(lz);
      expect(b[i].box.position[2] - 3).toBeCloseTo(-lx);
      expect(b[i].box.rotationY).toBeCloseTo(Math.PI / 2);
    });
  });

  it('lifts items to their level', () => {
    const low = itemBoxes(item(0), 0);
    const high = itemBoxes(item(0), 3);
    expect(high[0].box.position[1] - low[0].box.position[1]).toBeCloseTo(3);
  });

  it('draws nothing for an unknown catalog id', () => {
    expect(itemBoxes({ ...item(0), catalogId: 'spaceship' }, 0)).toEqual([]);
  });
});

describe('openingBoxes', () => {
  const w = wall([0, 0], [4, 0]);

  it('draws a closed door in the wall and an open one turned on its hinge', () => {
    const door = {
      id: 'd',
      kind: 'door' as const,
      offset: 1,
      width: 0.9,
      height: 2.1,
      sill: 0,
    };
    const [closed] = openingBoxes(w, door, 0, false);
    expect(closed.role).toBe('door');
    expect(closed.box.position[0]).toBeCloseTo(1.45);
    expect(closed.box.position[2]).toBeCloseTo(0);
    const [open] = openingBoxes(w, door, 0, true);
    expect(open.box.position[2]).not.toBeCloseTo(0);
    expect(Math.abs(open.box.rotationY)).toBeCloseTo((80 * Math.PI) / 180);
  });

  it('hinges an open door on its hinge, swung 80° to the +normal side', () => {
    // Leaf ends: centre ± half its width along its local x, which
    // rotation.y = φ turns to (cos φ, −sin φ).
    const ends = (box: {
      position: number[];
      rotationY: number;
      size: number[];
    }) => {
      const h = box.size[0] / 2;
      const dx = Math.cos(box.rotationY) * h;
      const dz = -Math.sin(box.rotationY) * h;
      return [
        [box.position[0] - dx, box.position[2] - dz],
        [box.position[0] + dx, box.position[2] + dz],
      ];
    };
    const near = (p: number[], q: number[]) =>
      Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;
    for (const [wa, wb] of [
      [
        [0, 0],
        [4, 0],
      ],
      [
        [2, -1],
        [2, 5],
      ],
    ] as [[number, number], [number, number]][]) {
      const ww = wall(wa, wb);
      const len = Math.hypot(wb[0] - wa[0], wb[1] - wa[1]);
      const ux = (wb[0] - wa[0]) / len;
      const uz = (wb[1] - wa[1]) / len;
      for (const hinge of ['left', 'right'] as const) {
        const door = {
          id: 'd',
          kind: 'door' as const,
          offset: 1,
          width: 0.9,
          height: 2.1,
          sill: 0,
          hinge,
        };
        const along = hinge === 'right' ? 1.9 : 1;
        const pin = [wa[0] + ux * along, wa[1] + uz * along];
        const [{ box }] = openingBoxes(ww, door, 0, true);
        const [e0, e1] = ends(box);
        const tip = near(e0, pin) ? e1 : near(e1, pin) ? e0 : null;
        expect(tip).not.toBeNull();
        // The free edge sits on the +normal side (−uz, ux), 80° off the wall.
        const vx = tip![0] - pin[0];
        const vz = tip![1] - pin[1];
        expect(vx * -uz + vz * ux).toBeGreaterThan(0);
        const along2 = (vx * ux + vz * uz) * (hinge === 'right' ? -1 : 1);
        const angle = Math.atan2(vx * -uz + vz * ux, along2);
        expect(angle).toBeCloseTo((80 * Math.PI) / 180);
      }
    }
  });

  it('draws a window pane between sill and lintel, and nothing for a gap', () => {
    const win = {
      id: 'v',
      kind: 'window' as const,
      offset: 1,
      width: 1.2,
      height: 1.2,
      sill: 0.9,
    };
    const [pane] = openingBoxes(w, win, 0, false);
    expect(pane.role).toBe('glass');
    expect(pane.box.position[1]).toBeCloseTo(1.5);
    expect(openingBoxes(w, { ...win, kind: 'gap' }, 0, false)).toEqual([]);
  });
});

describe('sceneModel', () => {
  function build(ops: LayoutOp[]): HomeLayoutDoc {
    const out = applyOps(emptyLayout('Baja'), ops);
    const failed = out.results.filter((r) => !r.ok);
    if (failed.length) throw new Error(JSON.stringify(failed));
    return out.doc;
  }

  /** A 4 × 3 room with a door, a coloured wall with a window and a sofa. */
  function home(): HomeLayoutDoc {
    return build([
      {
        op: 'room.add',
        room: {
          id: 'r1',
          levelId: 'l0',
          name: 'Salón',
          kind: 'living',
          polygon: [
            [0, 0],
            [4, 0],
            [4, 3],
            [0, 3],
          ],
          floor: 'wood',
        },
      },
      {
        op: 'wall.add',
        wall: {
          id: 'w1',
          levelId: 'l0',
          a: [0, 0],
          b: [4, 0],
          thickness: 0.2,
          openings: [],
        },
      },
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
          hinge: 'left',
        },
      },
      {
        op: 'wall.add',
        wall: {
          id: 'w2',
          levelId: 'l0',
          a: [4, 0],
          b: [4, 3],
          thickness: 0.2,
          openings: [],
          color: '#aabbcc',
        },
      },
      {
        op: 'opening.add',
        wallId: 'w2',
        opening: {
          id: 'v1',
          kind: 'window',
          offset: 1,
          width: 1,
          height: 1.2,
          sill: 0.9,
        },
      },
      {
        op: 'item.add',
        item: {
          id: 'i1',
          levelId: 'l0',
          catalogId: 'sofa-3',
          position: [2, 0, 1.5],
          rotation: 90,
          color: '#112233',
        },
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
            [0, 0],
            [3, 0],
            [3, 3],
            [0, 3],
          ],
          floor: 'carpet',
        },
      },
    ]);
  }

  it('gives each level its floors, lowest first', () => {
    const model = sceneModel(home());
    expect(model.levels.map((l) => [l.id, l.elevation, l.height])).toEqual([
      ['l0', 0, 2.6],
      ['l1', 2.8, 2.6],
    ]);
    expect(model.levels[0].floors).toEqual([
      {
        roomId: 'r1',
        kind: 'living',
        floor: 'wood',
        polygon: [
          [0, 0],
          [4, 0],
          [4, 3],
          [0, 3],
        ],
      },
    ]);
    expect(model.levels[1].floors[0]).toMatchObject({
      roomId: 'r2',
      floor: 'carpet',
    });
  });

  it('draws the walls full height, cut at their openings, with their outward side', () => {
    const [ground] = sceneModel(home()).levels;
    expect(ground.walls).toEqual([
      { id: 'w1', out: [0, -1] },
      { id: 'w2', out: [1, 0] },
    ]);
    const w1 = ground.boxes.filter((b) => b.role === 'wall' && b.wall === 'w1');
    // Left of the door, right of it and its lintel.
    expect(w1).toHaveLength(3);
    expect(Math.max(...w1.map((b) => b.p[1] + b.s[1] / 2))).toBeCloseTo(2.6);
    expect(w1.every((b) => b.color === undefined)).toBe(true);
    const w2 = ground.boxes.filter((b) => b.role === 'wall' && b.wall === 'w2');
    // Either side of the window, under its sill and over it.
    expect(w2).toHaveLength(4);
    expect(w2.every((b) => b.color === '#aabbcc')).toBe(true);
  });

  it('draws a door closed in its wall and a window pane, tied to the wall', () => {
    const [ground] = sceneModel(home()).levels;
    const door = ground.boxes.filter((b) => b.role === 'door');
    expect(door).toHaveLength(1);
    expect(door[0]).toMatchObject({ wall: 'w1', r: 0 });
    expect(door[0].p).toEqual([1.45, 1.05, 0]);
    const pane = ground.boxes.filter((b) => b.role === 'glass');
    expect(pane).toHaveLength(1);
    expect(pane[0].wall).toBe('w2');
    expect(pane[0].p[1]).toBeCloseTo(1.5);
  });

  it('draws furniture as its parts, the custom colour only on body and fabric', () => {
    const [ground] = sceneModel(home()).levels;
    const parts = ground.boxes.filter((b) => b.wall === undefined);
    expect(parts).toHaveLength(6);
    expect(parts.filter((b) => b.role === 'fabric')).toHaveLength(4);
    expect(
      parts
        .filter((b) => b.role === 'fabric')
        .every((b) => b.color === '#112233'),
    ).toBe(true);
    expect(
      parts
        .filter((b) => b.role === 'accent')
        .every((b) => b.color === undefined),
    ).toBe(true);
    // Turned 90°: the 1.7 m seat runs along z.
    const seat = parts.find((b) => b.s[0] === 1.7 && b.s[1] === 0.42)!;
    expect(seat.r).toBeCloseTo(Math.PI / 2, 3);
  });

  it('skips a piece it does not know and an invalid colour', () => {
    const doc = home();
    const odd: HomeLayoutDoc = {
      ...doc,
      walls: doc.walls.map((w) => (w.id === 'w2' ? { ...w, color: 'red' } : w)),
      items: [{ ...doc.items[0], id: 'i2', catalogId: 'spaceship' }],
    };
    const [ground] = sceneModel(odd).levels;
    expect(ground.boxes.some((b) => b.wall === undefined)).toBe(false);
    expect(ground.boxes.every((b) => b.color === undefined)).toBe(true);
  });

  it('lifts the boxes of an upper level to its elevation', () => {
    const doc = home();
    const upper: HomeLayoutDoc = {
      ...doc,
      walls: [
        ...doc.walls,
        {
          id: 'w9',
          levelId: 'l1',
          a: [0, 0],
          b: [3, 0],
          thickness: 0.2,
          openings: [],
        },
      ],
    };
    const [, first] = sceneModel(upper).levels;
    expect(first.boxes).toHaveLength(1);
    expect(first.boxes[0].p[1]).toBeCloseTo(2.8 + 2.6 / 2);
  });

  it('rounds to the millimetre and frames everything', () => {
    const model = sceneModel(home());
    for (const b of model.levels.flatMap((l) => l.boxes))
      for (const v of [...b.p, ...b.s, b.r])
        expect(Math.round(v * 1000) / 1000).toBe(v);
    expect(model.bounds).not.toBeNull();
    expect(model.bounds!.min[1]).toBe(0);
    expect(model.bounds!.max[1]).toBeCloseTo(2.8);
    expect(model.bounds!.min[0]).toBeLessThanOrEqual(0);
    expect(model.bounds!.max[0]).toBeGreaterThanOrEqual(4);
  });

  it('gives an empty home its level and nothing to draw', () => {
    const model = sceneModel(emptyLayout('Baja'));
    expect(model.levels).toEqual([
      {
        id: 'l0',
        name: 'Baja',
        elevation: 0,
        height: 2.6,
        floors: [],
        walls: [],
        boxes: [],
      },
    ]);
    expect(model.bounds).toBeNull();
  });
});
