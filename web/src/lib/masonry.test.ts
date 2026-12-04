import { describe, expect, it } from 'vitest';
import { masonryColumnCount, masonryColumns } from './masonry';

describe('masonryColumnCount', () => {
  it('fits as many columns of the minimum width as the gaps allow', () => {
    // 4 × 300 + 3 × 16 = 1248
    expect(masonryColumnCount(1248, 300, 16)).toBe(4);
    expect(masonryColumnCount(1247, 300, 16)).toBe(3);
  });

  it('never goes below one column nor above the maximum', () => {
    expect(masonryColumnCount(200, 300, 16)).toBe(1);
    expect(masonryColumnCount(5000, 300, 16, 6)).toBe(6);
  });

  it('falls back to one column for an unmeasured or invalid width', () => {
    expect(masonryColumnCount(0, 300, 16)).toBe(1);
    expect(masonryColumnCount(Number.NaN, 300, 16)).toBe(1);
    expect(masonryColumnCount(-10, 300, 16)).toBe(1);
  });
});

describe('masonryColumns', () => {
  it('fills the first row left to right', () => {
    expect(masonryColumns([1, 1, 1], 3)).toEqual([[0], [1], [2]]);
  });

  it('puts each next item under the shortest column', () => {
    // Column 1 is the short one after the first row: items 3 and 4 both
    // land under it.
    expect(masonryColumns([300, 100, 400, 100, 100], 3)).toEqual([
      [0],
      [1, 3, 4],
      [2],
    ]);
  });

  it('breaks ties towards the leftmost column', () => {
    expect(masonryColumns([100, 100, 50, 50], 2)).toEqual([
      [0, 2],
      [1, 3],
    ]);
  });

  it('counts the gap under every item', () => {
    // Without the gap all four small items would stack under column 1.
    expect(masonryColumns([40, 10, 10, 10, 10], 2)).toEqual([
      [0],
      [1, 2, 3, 4],
    ]);
    expect(masonryColumns([40, 10, 10, 10, 10], 2, 16)).toEqual([
      [0, 4],
      [1, 2, 3],
    ]);
  });

  it('keeps item order inside every column', () => {
    const columns = masonryColumns([5, 9, 2, 7, 3, 8, 1, 6], 3);
    for (const column of columns)
      expect(column).toEqual([...column].sort((a, b) => a - b));
    expect(columns.flat().sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
  });

  it('keeps empty columns when there are fewer items than columns', () => {
    expect(masonryColumns([10], 3)).toEqual([[0], [], []]);
  });

  it('is a single column in order when only one fits', () => {
    expect(masonryColumns([3, 1, 2], 1)).toEqual([[0, 1, 2]]);
  });

  it('treats missing or invalid heights as zero instead of failing', () => {
    expect(masonryColumns([Number.NaN, -5, 10, 10], 2)).toEqual([
      [0, 1, 2],
      [3],
    ]);
  });
});
