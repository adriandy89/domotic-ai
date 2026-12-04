import { describe, expect, it } from 'vitest';
import { shortRelativeTime } from './relative-time';

const NOW = new Date('2026-12-04T12:00:00Z').getTime();
const ago = (ms: number) => new Date(NOW - ms);
// ICU puts (narrow) no-break spaces in some languages ("il y a 16 h").
const rel = (...args: Parameters<typeof shortRelativeTime>) =>
  shortRelativeTime(...args).replace(/\s/g, ' ');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('shortRelativeTime', () => {
  it('says "now" for the last seconds', () => {
    expect(rel(ago(10_000), 'en', NOW)).toBe('now');
    expect(rel(ago(10_000), 'es', NOW)).toBe('ahora');
    expect(rel(ago(10_000), 'fr', NOW)).toBe('maintenant');
  });

  it('keeps hours short where the long form is a sentence', () => {
    // date-fns says "hace alrededor de 16 horas".
    expect(rel(ago(16 * HOUR), 'es', NOW)).toBe('hace 16 h');
    expect(rel(ago(16 * HOUR), 'fr', NOW)).toBe('il y a 16 h');
    expect(rel(ago(16 * HOUR), 'en', NOW)).toMatch(/^16 hr\.? ago$/);
  });

  it('picks the largest unit that is at least one', () => {
    expect(rel(ago(5 * MIN), 'es', NOW)).toBe('hace 5 min');
    expect(rel(ago(59 * MIN), 'es', NOW)).toBe('hace 59 min');
    expect(rel(ago(3 * DAY), 'es', NOW)).toBe('hace 3 d');
    expect(rel(ago(14 * DAY), 'es', NOW)).toBe('hace 2 sem.');
    expect(rel(ago(45 * DAY), 'en', NOW)).toMatch(/^1 mo\.? ago$/);
    expect(rel(ago(400 * DAY), 'en', NOW)).toMatch(/^1 yr\.? ago$/);
  });

  it('counts whole units instead of naming days ("yesterday" could be two days back)', () => {
    expect(rel(ago(30 * HOUR), 'es', NOW)).toBe('hace 1 d');
    expect(rel(ago(30 * HOUR), 'en', NOW)).toBe('1 day ago');
  });

  it('accepts ISO strings and epoch milliseconds', () => {
    expect(rel(new Date(NOW - 2 * HOUR).toISOString(), 'es', NOW)).toBe('hace 2 h');
    expect(rel(NOW - 2 * HOUR, 'es', NOW)).toBe('hace 2 h');
  });

  it('treats a slightly future timestamp (clock skew) as now', () => {
    expect(rel(NOW + 30_000, 'en', NOW)).toBe('now');
  });

  it('returns a dash for missing or invalid dates', () => {
    expect(rel(null, 'en', NOW)).toBe('—');
    expect(rel(undefined, 'en', NOW)).toBe('—');
    expect(rel('not a date', 'en', NOW)).toBe('—');
  });
});
