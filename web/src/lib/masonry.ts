/**
 * Masonry layout maths: how many columns fit, and which column each item
 * goes to. Pure, so the layout is testable without a DOM.
 */

/** Columns of at least `minWidth` that fit in `width` with `gap` between them. */
export function masonryColumnCount(
  width: number,
  minWidth: number,
  gap: number,
  max = Infinity,
): number {
  if (!(width > 0) || !(minWidth > 0)) return 1;
  const fit = Math.floor((width + gap) / (minWidth + gap));
  return Math.max(1, Math.min(max, fit));
}

/**
 * Deal items, in order, each under the currently shortest column (ties go
 * left), the way a masonry wall is built. Heights are estimates: the layout
 * depends only on them, so a card whose real height changes (live data,
 * collapsed section) never makes the others jump between columns.
 *
 * Returns the item indexes of every column, top to bottom.
 */
export function masonryColumns(
  heights: readonly number[],
  columns: number,
  gap = 0,
): number[][] {
  const count = Math.max(1, Math.floor(columns) || 1);
  const result: number[][] = Array.from({ length: count }, () => []);
  const totals = new Array<number>(count).fill(0);
  heights.forEach((height, index) => {
    let target = 0;
    for (let c = 1; c < count; c++) if (totals[c] < totals[target]) target = c;
    result[target].push(index);
    totals[target] += (Number.isFinite(height) && height > 0 ? height : 0) + gap;
  });
  return result;
}
