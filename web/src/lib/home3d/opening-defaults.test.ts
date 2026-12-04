import { describe, expect, it } from 'vitest';
import type { HomeLayoutDoc, Wall } from '../../vendor/home-layout';
import { emptyLayout } from '../../vendor/home-layout';
import { OPENING_DEFAULTS, openingAt } from './opening-defaults';

const wall = (extra: Partial<Wall> = {}): Wall => ({
  id: 'w1',
  levelId: 'l0',
  a: [0, 0],
  b: [4, 0],
  thickness: 0.12,
  openings: [],
  ...extra,
});

const docWith = (...walls: Wall[]): HomeLayoutDoc => ({
  ...emptyLayout('Ground'),
  walls,
});

describe('OPENING_DEFAULTS', () => {
  it('sizes doors, windows and gaps like real ones', () => {
    expect(OPENING_DEFAULTS.door).toEqual({ width: 0.9, height: 2.1, sill: 0 });
    expect(OPENING_DEFAULTS.window).toEqual({
      width: 1.2,
      height: 1.2,
      sill: 0.9,
    });
    expect(OPENING_DEFAULTS.gap).toEqual({ width: 0.9, height: 2.1, sill: 0 });
  });
});

describe('openingAt', () => {
  it('centres a new door on the pointer, on the nearest wall', () => {
    const res = openingAt(docWith(wall()), 'l0', 2.6, [2, 0.2], 'door');
    expect(res).toEqual({
      wall: wall(),
      opening: {
        id: 'o1',
        kind: 'door',
        offset: 1.55,
        width: 0.9,
        height: 2.1,
        sill: 0,
      },
    });
  });

  it('is nothing away from every wall', () => {
    expect(openingAt(docWith(wall()), 'l0', 2.6, [2, 2], 'door')).toBeNull();
    expect(openingAt(docWith(wall()), 'l1', 2.6, [2, 0], 'door')).toBeNull();
  });

  it('slides clear of the doors already on the wall', () => {
    const taken = wall({
      openings: [
        { id: 'd1', kind: 'door', offset: 1.5, width: 1, height: 2.1, sill: 0 },
      ],
    });
    const res = openingAt(docWith(taken), 'l0', 2.6, [2.2, 0], 'window');
    expect(res && 'opening' in res ? res.opening.offset : null).toBe(2.5);
  });

  it('says how much room there is when the wall is too short', () => {
    const short = wall({ b: [0.6, 0] });
    expect(openingAt(docWith(short), 'l0', 2.6, [0.3, 0], 'door')).toEqual({
      wall: short,
      error: 'NO_SPACE',
      free: 0.6,
    });
  });

  it('keeps a door under a low ceiling', () => {
    const res = openingAt(docWith(wall()), 'l0', 2, [2, 0], 'door');
    expect(res && 'opening' in res ? res.opening.height : null).toBe(2);
    const low = wall({ height: 2.05 });
    const win = openingAt(docWith(low), 'l0', 2.6, [2, 0], 'window');
    expect(win && 'opening' in win ? win.opening.height : null).toBe(1.15);
  });
});
