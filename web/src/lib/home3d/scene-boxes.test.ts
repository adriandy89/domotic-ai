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
