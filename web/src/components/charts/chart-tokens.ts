/**
 * Shared visual tokens for charts. Every value is a CSS variable from the
 * active theme style (src/styles/themes/*.css), so charts follow the selected
 * style and light/dark mode without re-rendering. Recharts accepts `var()` in
 * stroke/fill; anything that needs a concrete colour should mix with
 * `color-mix()` (see withAlpha) instead of concatenating hex.
 */
import type { CSSProperties } from 'react';

export const CHART_PALETTE = [1, 2, 3, 4, 5, 6, 7, 8].map(
  (n) => `var(--chart-${n})`,
);

export function colorAt(index: number): string {
  return CHART_PALETTE[index % CHART_PALETTE.length];
}

/** Translucent version of any CSS colour (hex, oklch or var()). */
export function withAlpha(color: string, percent: number): string {
  return `color-mix(in oklab, ${color} ${percent}%, transparent)`;
}

export const GRID_STROKE = 'var(--chart-grid)';
export const AXIS_TICK = 'var(--chart-axis)';

/**
 * Style preset shared by every Recharts <Tooltip>: a popover-coloured card with
 * a soft blur and the theme's border, readable whatever the series colour is.
 */
export const TOOLTIP_CONTENT_STYLE: CSSProperties = {
  background: 'color-mix(in oklab, var(--popover) 94%, transparent)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  padding: '8px 12px',
  fontSize: 12,
  color: 'var(--popover-foreground)',
  boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
  backdropFilter: 'blur(8px)',
  WebkitBackdropFilter: 'blur(8px)',
};

export const TOOLTIP_LABEL_STYLE: CSSProperties = {
  color: 'var(--muted-foreground)',
  fontSize: 11,
  fontWeight: 500,
  marginBottom: 4,
};

export const TOOLTIP_ITEM_STYLE: CSSProperties = {
  color: 'var(--popover-foreground)',
  fontSize: 12,
  padding: '2px 0',
};

export const TOOLTIP_CURSOR_STYLE = {
  stroke: 'var(--chart-axis)',
  strokeWidth: 1,
  strokeDasharray: '3 3',
};

export const COMFORT_GREEN = 'var(--success)';
export const COMFORT_AMBER = 'var(--warning)';
export const COMFORT_RED = 'var(--destructive)';
