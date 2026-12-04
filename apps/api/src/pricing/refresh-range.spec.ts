import { refreshRangeError } from './refresh-range';

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('refreshRangeError', () => {
  it('accepts the default and a month', () => {
    expect(refreshRangeError(undefined, undefined)).toBeNull();
    expect(refreshRangeError(d('2026-11-01'), d('2026-12-01'))).toBeNull();
  });

  it('refuses a range longer than 31 days', () => {
    expect(refreshRangeError(d('1970-01-01'), d('2100-01-01'))).toMatch(/31/);
  });

  it('refuses an inverted range', () => {
    expect(refreshRangeError(d('2026-12-02'), d('2026-12-01'))).not.toBeNull();
  });

  it('measures an open end to tomorrow, as the refresh does', () => {
    // {from: 2020-01-01} alone would walk ~2,500 days.
    expect(
      refreshRangeError(d('2020-01-01'), undefined, d('2026-12-04')),
    ).not.toBeNull();
    expect(
      refreshRangeError(d('2026-11-10'), undefined, d('2026-12-04')),
    ).toBeNull();
    expect(
      refreshRangeError(undefined, d('2100-01-01'), d('2026-12-04')),
    ).not.toBeNull();
  });
});
