/** The widest manual price refresh: each day is one provider request per zone. */
export const MAX_REFRESH_DAYS = 31;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Why a manual refresh range is refused, or null (defaults: today → tomorrow). */
export function refreshRangeError(
  from: Date | undefined,
  to: Date | undefined,
  now: Date = new Date(),
): string | null {
  // Same defaults as PriceFetchService.refresh: from today, to tomorrow
  // (counted from now, not from `from`).
  const start = from ?? now;
  const end = to ?? new Date(now.getTime() + DAY_MS);
  if (end.getTime() < start.getTime()) return '`to` must not be before `from`';
  if (end.getTime() - start.getTime() > MAX_REFRESH_DAYS * DAY_MS) {
    return `Refresh at most ${MAX_REFRESH_DAYS} days at a time`;
  }
  return null;
}
