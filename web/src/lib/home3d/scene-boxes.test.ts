import { describe, expect, it } from 'vitest';
import type { Item, Wall } from '../../vendor/home-layout';
import {
  fitZoom,
  itemBoxes,
  openingBoxes,
  pickKey,
  placementToWorld,
  hitKey,
  refFromKey,
  wallBoxes,
} from './scene-boxes';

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
        expect(tip, `${hinge} hinge touches the pin`).not.toBeNull();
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

describe('fitZoom', () => {
  const box = {
    min: [0, 0, 0] as [number, number, number],
    max: [10, 2.5, 10] as [number, number, number],
  };

  it('is the same at every azimuth for a square home', () => {
    const z = [0, 1, 2, 3].map((i) =>
      fitZoom(box, i, { width: 800, height: 480 }),
    );
    for (const v of z) expect(v).toBeCloseTo(z[0]);
  });

  it('grows with the viewport and shrinks with the home', () => {
    const small = fitZoom(box, 0, { width: 400, height: 240 });
    const big = fitZoom(box, 0, { width: 800, height: 480 });
    expect(big).toBeCloseTo(small * 2);
    const bigger = { ...box, max: [20, 2.5, 20] as [number, number, number] };
    expect(fitZoom(bigger, 0, { width: 800, height: 480 })).toBeLessThan(big);
  });

  it('never returns zero or junk for an empty viewport', () => {
    expect(fitZoom(box, 0, { width: 0, height: 0 })).toBeGreaterThan(0);
  });
});

describe('placementToWorld', () => {
  it('lifts a placement by its level elevation, keeping x and z', () => {
    const p = {
      deviceId: 'd',
      levelId: 'l1',
      position: [2, 2.45, 3] as [number, number, number],
      mount: 'ceiling' as const,
      rotation: 0,
    };
    expect(placementToWorld(p, 2.8).position).toEqual([2, 5.25, 3]);
    expect(placementToWorld(p, 0)).toEqual(p);
    // The layout's placement is not modified.
    expect(p.position).toEqual([2, 2.45, 3]);
  });
});

describe('pick keys', () => {
  it('tags every box with the entity it belongs to', () => {
    const door = {
      id: 'd',
      kind: 'door' as const,
      offset: 1,
      width: 1,
      height: 2.1,
      sill: 0,
    };
    const w = wall([0, 0], [4, 0], { openings: [door] });
    const pieces = wallBoxes(w, 2.5, 2.5, 0);
    expect(pieces).toHaveLength(3);
    expect(pieces.every((b) => b.key === 'wall:w')).toBe(true);
    expect(openingBoxes(w, door, 0, false)[0].box.key).toBe('opening:w:d');
    const sofa: Item = {
      id: 'i1',
      levelId: 'l0',
      catalogId: 'sofa-3',
      position: [0, 0, 0],
      rotation: 0,
    };
    expect(itemBoxes(sofa, 0).every((p) => p.box.key === 'item:i1')).toBe(true);
  });

  it('reads a key back as what to select, and nothing else', () => {
    expect(refFromKey('wall:w1')).toEqual({ kind: 'wall', id: 'w1' });
    expect(refFromKey('opening:w1:d2')).toEqual({
      kind: 'opening',
      wallId: 'w1',
      id: 'd2',
    });
    expect(refFromKey('item:i1')).toEqual({ kind: 'item', id: 'i1' });
    expect(refFromKey('room:r1')).toEqual({ kind: 'room', id: 'r1' });
    for (const junk of [
      '',
      'wall:',
      'level:l0',
      'device:x',
      'opening:w1',
      'room:r1:x',
      'x:y:z:w',
    ]) {
      expect(refFromKey(junk)).toBeNull();
    }
    expect(pickKey({ kind: 'opening', wallId: 'w1', id: 'd2' })).toBe(
      'opening:w1:d2',
    );
    expect(pickKey({ kind: 'room', id: 'r1' })).toBe('room:r1');
  });
});

describe('hitKey', () => {
  it('reads the key of the instance a ray hit, or of the mesh', () => {
    const boxes = { userData: { keys: ['wall:w1', null, 'item:i1'] } };
    expect(hitKey({ object: boxes, instanceId: 0 })).toBe('wall:w1');
    expect(hitKey({ object: boxes, instanceId: 2 })).toBe('item:i1');
    expect(hitKey({ object: boxes, instanceId: 1 })).toBeNull();
    expect(hitKey({ object: { userData: { key: 'room:r1' } } })).toBe(
      'room:r1',
    );
  });

  it('is null for what the editor may not pick', () => {
    expect(hitKey({ object: { userData: {} } })).toBeNull();
    expect(hitKey({ object: { userData: { key: 7 } } })).toBeNull();
    expect(
      hitKey({ object: { userData: { keys: 'x' } }, instanceId: 0 }),
    ).toBeNull();
  });
});
