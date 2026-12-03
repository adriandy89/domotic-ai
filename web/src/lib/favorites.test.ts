import { describe, expect, it } from 'vitest';
import { sanitizeFavorites, toggleFavorite } from './favorites';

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
