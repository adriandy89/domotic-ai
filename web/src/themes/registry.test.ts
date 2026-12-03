import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODE,
  DEFAULT_STYLE,
  THEME_STYLES,
  isThemeStyle,
  normalizeMode,
  normalizeStyle,
  resolveMode,
} from './registry';

describe('theme registry', () => {
  it('lists the seven approved styles with ocean first (the default)', () => {
    expect(THEME_STYLES).toEqual([
      'ocean',
      'aurora',
      'forest',
      'sunset',
      'graphite',
      'neon',
      'contrast',
    ]);
    expect(DEFAULT_STYLE).toBe('ocean');
    expect(DEFAULT_MODE).toBe('system');
  });

  it('recognises only known style ids', () => {
    expect(isThemeStyle('aurora')).toBe(true);
    expect(isThemeStyle('AURORA')).toBe(false);
    expect(isThemeStyle('')).toBe(false);
    expect(isThemeStyle(undefined)).toBe(false);
    expect(isThemeStyle({})).toBe(false);
  });

  it('fails closed to ocean for unknown styles', () => {
    expect(normalizeStyle('neon')).toBe('neon');
    expect(normalizeStyle('rainbow')).toBe('ocean');
    expect(normalizeStyle(null)).toBe('ocean');
    expect(normalizeStyle(42)).toBe('ocean');
  });

  it('treats unknown modes as system', () => {
    expect(normalizeMode('dark')).toBe('dark');
    expect(normalizeMode('light')).toBe('light');
    expect(normalizeMode('system')).toBe('system');
    expect(normalizeMode('sepia')).toBe('system');
    expect(normalizeMode(undefined)).toBe('system');
  });

  it('resolves system against the OS preference', () => {
    expect(resolveMode('system', true)).toBe('dark');
    expect(resolveMode('system', false)).toBe('light');
    expect(resolveMode('light', true)).toBe('light');
    expect(resolveMode('dark', false)).toBe('dark');
  });
});
