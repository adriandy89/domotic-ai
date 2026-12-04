import { LIMITS, segmentLength } from '../../vendor/home-layout';
import type { Vec2 } from '../../vendor/home-layout';

const formats = new Map<string, Intl.NumberFormat>();

/** A length or area for people: at most two decimals, in the locale. */
export function formatMeters(value: number, locale: string): string {
  let format = formats.get(locale);
  if (!format) {
    format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    formats.set(locale, format);
  }
  return format.format(Number.isFinite(value) ? value : 0);
}

const cm = (v: number) => Math.round(v * 100) / 100;

/** Width, depth and area of the rectangle a drag from `a` to `b` draws. */
export function rectSize(
  a: Vec2,
  b: Vec2,
): { w: number; d: number; area: number } {
  const w = cm(Math.abs(b[0] - a[0]));
  const d = cm(Math.abs(b[1] - a[1]));
  return { w, d, area: cm(w * d) };
}

/** The length of a wall being drawn, to the centimetre. */
export function segmentSize(a: Vec2, b: Vec2): number {
  return cm(segmentLength(a, b));
}

/**
 * `base`, or `base 2`, `base 3`… when taken: new rooms get a name nobody
 * uses yet, always within the name limit.
 */
export function nextName(base: string, names: readonly string[]): string {
  const taken = new Set(names);
  const name = base.trim().slice(0, LIMITS.nameLength);
  if (!taken.has(name)) return name;
  for (let k = 2; ; k++) {
    const suffix = ` ${k}`;
    const numbered =
      name.slice(0, LIMITS.nameLength - suffix.length).trimEnd() + suffix;
    if (!taken.has(numbered)) return numbered;
  }
}

/** "12,5" or "12.5", as people type a number in their locale; else null. */
export function parseDecimal(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const v = Number(trimmed.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}
