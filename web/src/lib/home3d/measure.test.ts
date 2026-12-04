import { describe, expect, it } from 'vitest';
import {
  formatMeters,
  nextName,
  parseDecimal,
  rectSize,
  segmentSize,
} from './measure';

describe('formatMeters', () => {
  it('shows at most two decimals, in the locale', () => {
    expect(formatMeters(4.5, 'en')).toBe('4.5');
    expect(formatMeters(4.5, 'es')).toBe('4,5');
    expect(formatMeters(3, 'fr')).toBe('3');
    expect(formatMeters(1.236, 'en')).toBe('1.24');
  });

  it('never shows a non-number', () => {
    expect(formatMeters(Number.NaN, 'en')).toBe('0');
    expect(formatMeters(Number.POSITIVE_INFINITY, 'en')).toBe('0');
  });
});

describe('rectSize', () => {
  it('measures a drag in any direction', () => {
    expect(rectSize([4, 3], [0, 0])).toEqual({ w: 4, d: 3, area: 12 });
    expect(rectSize([0, 0], [2.5, 1.25])).toEqual({
      w: 2.5,
      d: 1.25,
      area: 3.13,
    });
  });
});

describe('segmentSize', () => {
  it('is the length of a wall being drawn, rounded to the cm', () => {
    expect(segmentSize([0, 0], [3, 4])).toBe(5);
    expect(segmentSize([0, 0], [1, 1])).toBe(1.41);
  });
});

describe('nextName', () => {
  it('uses the name as it is while it is free', () => {
    expect(nextName('Bedroom', ['Kitchen'])).toBe('Bedroom');
  });

  it('numbers it from 2 when taken', () => {
    expect(nextName('Bedroom', ['Bedroom'])).toBe('Bedroom 2');
    expect(nextName('Bedroom', ['Bedroom', 'Bedroom 2'])).toBe('Bedroom 3');
  });

  it('cuts a long name to fit the limit with its number', () => {
    const long = 'x'.repeat(64);
    const name = nextName(long, [long]);
    expect(name).toHaveLength(64);
    expect(name.endsWith(' 2')).toBe(true);
  });
});

describe('parseDecimal', () => {
  it('reads a decimal point or comma', () => {
    expect(parseDecimal('2.5')).toBe(2.5);
    expect(parseDecimal(' 2,5 ')).toBe(2.5);
    expect(parseDecimal('3')).toBe(3);
  });

  it('is null for anything that is not a number', () => {
    for (const junk of ['', '  ', 'abc', '1,2,3', 'Infinity', 'NaN'])
      expect(parseDecimal(junk)).toBeNull();
  });
});
