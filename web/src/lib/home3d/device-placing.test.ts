import { describe, expect, it } from 'vitest';
import type { HomeLayoutDoc, Level } from '../../vendor/home-layout';
import { emptyLayout } from '../../vendor/home-layout';
import { deviceLists, placementAt } from './device-placing';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const SWITCH = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const FOREIGN = '11111111-2222-4333-8444-555555555555';

const level: Level = { id: 'l0', name: 'Ground', elevation: 0, height: 2.6 };
const doc: HomeLayoutDoc = {
  ...emptyLayout('Ground'),
  walls: [
    {
      id: 'w1',
      levelId: 'l0',
      a: [0, 0],
      b: [4, 0],
      thickness: 0.2,
      openings: [],
    },
  ],
};

describe('placementAt', () => {
  it('hangs a light from the ceiling where it is dropped', () => {
    expect(placementAt(doc, level, LIGHT, 'light', [2, 2], 0)).toEqual({
      deviceId: LIGHT,
      levelId: 'l0',
      position: [2, 2.55, 2],
      mount: 'ceiling',
      rotation: 0,
    });
  });

  it('puts a switch on the face of a nearby wall, facing the room', () => {
    const p = placementAt(doc, level, SWITCH, 'switch', [1.5, 0.3], 0);
    expect(p.mount).toBe('wall');
    expect(p.position).toEqual([1.5, 1.1, 0.13]);
    expect(p.rotation).toBe(0); // Its front (+z) looks into the room.
    const other = placementAt(doc, level, SWITCH, 'switch', [1.5, -0.3], 0);
    expect(other.position[2]).toBe(-0.13);
    expect(other.rotation).toBe(180);
  });

  it('keeps a wall device where it is dropped when no wall is near', () => {
    const p = placementAt(doc, level, SWITCH, 'switch', [2, 2], 45);
    expect(p.position).toEqual([2, 1.1, 2]);
    expect(p.rotation).toBe(45);
  });

  it('sets an unknown kind on a surface', () => {
    const p = placementAt(doc, level, LIGHT, 'nonsense', [1, 1], 0);
    expect(p.mount).toBe('surface');
    expect(p.position[1]).toBe(0.8);
  });
});

describe('deviceLists', () => {
  it("splits the home's devices into placed and not placed", () => {
    const placed: HomeLayoutDoc = {
      ...doc,
      devices: [placementAt(doc, level, LIGHT, 'light', [1, 1], 0)],
    };
    expect(deviceLists([LIGHT, SWITCH], placed)).toEqual({
      placed: [LIGHT],
      unplaced: [SWITCH],
    });
  });

  it('never lists a device of another home', () => {
    const foreign: HomeLayoutDoc = {
      ...doc,
      devices: [placementAt(doc, level, FOREIGN, 'light', [1, 1], 0)],
    };
    expect(deviceLists([SWITCH], foreign)).toEqual({
      placed: [],
      unplaced: [SWITCH],
    });
  });
});
