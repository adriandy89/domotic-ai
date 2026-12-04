import { describe, expect, it } from 'vitest';
import { nextPing, pingOf } from './marker-ping';

describe('nextPing', () => {
  it('starts at 1', () => {
    expect(nextPing(null, 'a')).toEqual({ id: 'a', n: 1 });
  });

  it('counts up for the same device, so its rings play again', () => {
    expect(nextPing({ id: 'a', n: 1 }, 'a')).toEqual({ id: 'a', n: 2 });
  });

  it('counts up across devices too', () => {
    expect(nextPing({ id: 'a', n: 4 }, 'b')).toEqual({ id: 'b', n: 5 });
  });
});

describe('pingOf', () => {
  it('gives the count to the pinged device only', () => {
    const ping = { id: 'a', n: 3 };
    expect(pingOf(ping, 'a')).toBe(3);
    expect(pingOf(ping, 'b')).toBeUndefined();
  });

  it('gives nothing when no device is pinged', () => {
    expect(pingOf(null, 'a')).toBeUndefined();
  });
});
