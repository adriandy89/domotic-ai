import { describe, expect, it } from 'vitest';
import {
  MAX_FAVORITES,
  pinnedDevices,
  sanitizeFavorites,
  toggleFavorite,
} from './favorites';

describe('toggleFavorite', () => {
  it('adds a new id at the end', () => {
    expect(toggleFavorite(['a'], 'b')).toEqual(['a', 'b']);
  });

  it('removes an existing id', () => {
    expect(toggleFavorite(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('does not mutate the input', () => {
    const ids = ['a'];
    toggleFavorite(ids, 'b');
    expect(ids).toEqual(['a']);
  });
});

describe('sanitizeFavorites', () => {
  it('keeps string ids per user, deduplicated', () => {
    expect(sanitizeFavorites({ u1: ['a', 'a', 'b'], u2: [] })).toEqual({
      u1: ['a', 'b'],
      u2: [],
    });
  });

  it('drops anything malformed', () => {
    expect(sanitizeFavorites(null)).toEqual({});
    expect(sanitizeFavorites(['a'])).toEqual({});
    expect(sanitizeFavorites({ u1: 'a', u2: [1, 'b', null] })).toEqual({
      u2: ['b'],
    });
  });
});

describe('sanitizeFavorites limits', () => {
  it('ignores a __proto__ key instead of changing the prototype', () => {
    const out = sanitizeFavorites(
      JSON.parse('{"__proto__":["x"],"u1":["d1"]}'),
    );
    expect(Object.keys(out)).toEqual(['u1']);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });

  it('keeps at most MAX_FAVORITES ids per user', () => {
    const ids = Array.from({ length: MAX_FAVORITES + 5 }, (_, i) => `d${i}`);
    expect(sanitizeFavorites({ u1: ids }).u1).toHaveLength(MAX_FAVORITES);
  });
});

describe('pinnedDevices', () => {
  it('resolves ids in order, skipping unknown and inherited keys', () => {
    const devices = { d1: { id: 'd1' }, d2: { id: 'd2' } };
    expect(
      pinnedDevices(
        ['d2', 'constructor', 'toString', '__proto__', 'gone', 'd1'],
        devices,
      ),
    ).toEqual([{ id: 'd2' }, { id: 'd1' }]);
  });
});
