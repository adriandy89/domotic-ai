import { describe, expect, it } from 'vitest';
import { initials } from './initials';

describe('initials', () => {
  it('takes the first letter of the first and last words', () => {
    expect(initials('Adrián Díaz Yanes')).toBe('AY');
    expect(initials('ana lópez')).toBe('AL');
  });

  it('uses one letter for a single word and handles accents/emoji safely', () => {
    expect(initials('Álvaro')).toBe('Á');
    expect(initials('😀 Smile')).toBe('😀S');
  });

  it('falls back for empty or missing names', () => {
    expect(initials('')).toBe('?');
    expect(initials('   ')).toBe('?');
    expect(initials(null)).toBe('?');
    expect(initials(undefined)).toBe('?');
  });

  it('uses the local part of an e-mail', () => {
    expect(initials('demo@example.test')).toBe('D');
  });
});
