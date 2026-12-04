/**
 * Compact relative time ("hace 16 h", "16 hr. ago", "il y a 16 h") for tight
 * spots such as device cards, where date-fns' long form ("hace alrededor de
 * 16 horas") does not fit. Pure: the language and "now" are passed in.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const STEPS: [limit: number, unit: Intl.RelativeTimeFormatUnit, size: number][] =
  [
    [HOUR, 'minute', MINUTE],
    [DAY, 'hour', HOUR],
    [7 * DAY, 'day', DAY],
    [30 * DAY, 'week', 7 * DAY],
    [365 * DAY, 'month', 30 * DAY],
    [Infinity, 'year', 365 * DAY],
  ];

export function shortRelativeTime(
  date: Date | string | number | null | undefined,
  lng: string,
  now: number = Date.now(),
): string {
  if (date == null) return '—';
  const time = (date instanceof Date ? date : new Date(date)).getTime();
  if (Number.isNaN(time)) return '—';
  const elapsed = now - time;
  // The last seconds, and a timestamp slightly ahead of this clock: "now".
  if (elapsed < 45_000) {
    return new Intl.RelativeTimeFormat(lng, {
      style: 'short',
      numeric: 'auto',
    }).format(0, 'second');
  }
  // Whole units, always numeric: "yesterday" could be two calendar days back.
  const format = new Intl.RelativeTimeFormat(lng, {
    style: 'short',
    numeric: 'always',
  });
  for (const [limit, unit, size] of STEPS) {
    if (elapsed < limit)
      return format.format(-Math.max(1, Math.floor(elapsed / size)), unit);
  }
  return '—';
}
