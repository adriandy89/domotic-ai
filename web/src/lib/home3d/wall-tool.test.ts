import { describe, expect, it } from 'vitest';
import { emptyLayout } from '../../vendor/home-layout';
import { INTERIOR_WALL, wallClick, wallFor } from './wall-tool';

describe('wallClick', () => {
  it('starts a chain on the first click, with no wall yet', () => {
    expect(wallClick(null, [0, 0])).toEqual({
      chain: { points: [[0, 0]] },
      segment: null,
    });
  });

  it('adds a wall from the last point on every next click', () => {
    const one = wallClick({ points: [[0, 0]] }, [3, 0]);
    expect(one.segment).toEqual([
      [0, 0],
      [3, 0],
    ]);
    expect(one.chain?.points).toEqual([
      [0, 0],
      [3, 0],
    ]);
  });

  it('ignores a second click on the start point (no zero-length wall)', () => {
    const chain = { points: [[0, 0]] as [number, number][] };
    const res = wallClick(chain, [0.05, 0]);
    expect(res.segment).toBeNull();
    expect(res.chain).toBe(chain);
  });

  it('ends the chain on a second click on its last point', () => {
    const res = wallClick(
      {
        points: [
          [0, 0],
          [3, 0],
        ],
      },
      [3.05, 0],
    );
    expect(res).toEqual({ chain: null, segment: null });
  });

  it('ends the chain when it closes on its first point', () => {
    const res = wallClick(
      {
        points: [
          [0, 0],
          [3, 0],
          [3, 3],
        ],
      },
      [0, 0],
    );
    expect(res.segment).toEqual([
      [3, 3],
      [0, 0],
    ]);
    expect(res.chain).toBeNull();
  });
});

describe('wallFor', () => {
  it('is an interior wall with a fresh id on the level', () => {
    const doc = emptyLayout('Ground');
    const wall = wallFor(doc, 'l0', [0, 0], [3, 0]);
    expect(wall).toEqual({
      id: 'w1',
      levelId: 'l0',
      a: [0, 0],
      b: [3, 0],
      thickness: INTERIOR_WALL,
      openings: [],
    });
    expect(INTERIOR_WALL).toBe(0.12);
  });

  it('ends instead of drawing the last wall back on itself', () => {
    let step = wallClick(null, [0, 0]);
    step = wallClick(step.chain, [3, 0]);
    expect(step.segment).toEqual([
      [0, 0],
      [3, 0],
    ]);
    // Back to the start with only one wall: the same wall reversed.
    step = wallClick(step.chain, [0, 0]);
    expect(step).toEqual({ chain: null, segment: null });
  });
});
