import {
  Fragment,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { masonryColumnCount, masonryColumns } from '../../lib/masonry';
import { cn } from '../../lib/utils';

interface MasonryGridProps<T> {
  items: readonly T[];
  itemKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  /**
   * Estimated height of every item (px), parallel to `items`, used to deal
   * them into columns. Without it items are dealt in turn.
   */
  heights?: readonly number[];
  /** Columns are at least this wide (px); as many as fit are used. */
  minColumnWidth?: number;
  maxColumns?: number;
  /** Space between columns and between items (px). */
  gap?: number;
  className?: string;
}

/**
 * Cards of different heights in columns that each stack on their own, so a
 * short card never leaves a hole under it waiting for its row (a CSS grid
 * row is as tall as its tallest card). The column count follows the
 * container's width, not the viewport's: the sidebar can take its share.
 *
 * Placement depends only on the order and the estimated heights, never on
 * rendered sizes: live values or a collapsed section don't move cards
 * between columns. A card that does change column (the column count changed
 * on resize, or items were added, removed or filtered) is remounted: React
 * keys only hold within one parent.
 */
export function MasonryGrid<T>({
  items,
  itemKey,
  renderItem,
  heights,
  minColumnWidth = 300,
  maxColumns = 6,
  gap = 16,
  className,
}: MasonryGridProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  // null until measured: rendering one column first would mount every item
  // there and then remount most of them in their real column.
  const [columns, setColumns] = useState<number | null>(null);

  // Measured before paint, so the first frame already has its columns.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = (width: number) =>
      setColumns(masonryColumnCount(width, minColumnWidth, gap, maxColumns));
    update(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) =>
      update(entry.contentRect.width),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [minColumnWidth, gap, maxColumns]);

  const layout = useMemo(
    () =>
      columns === null
        ? []
        : masonryColumns(
            items.map((_, i) => heights?.[i] ?? 1),
            columns,
            gap,
          ),
    [items, heights, columns, gap],
  );

  return (
    <div ref={ref} className={cn('flex items-start', className)} style={{ gap }}>
      {layout.map((indexes, column) => (
        <div
          // Columns are positions, not data: the index is their identity.
          key={column}
          className="flex min-w-0 flex-1 flex-col"
          style={{ gap }}
        >
          {indexes.map((i) => (
            <Fragment key={itemKey(items[i])}>{renderItem(items[i])}</Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}
