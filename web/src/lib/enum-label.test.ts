import { describe, expect, it } from 'vitest';
import { enumTranslationKey, humanizeEnumValue } from './enum-label';

describe('humanizeEnumValue', () => {
  it('turns raw protocol values into readable text', () => {
    expect(humanizeEnumValue('previous')).toBe('Previous');
    expect(humanizeEnumValue('fan_only')).toBe('Fan only');
    expect(humanizeEnumValue('single-left')).toBe('Single left');
    expect(humanizeEnumValue('ON')).toBe('ON');
  });

  it('keeps empty values empty', () => {
    expect(humanizeEnumValue('')).toBe('');
  });
});

describe('enumTranslationKey', () => {
  it('builds a lookup key only for safe identifiers', () => {
    expect(enumTranslationKey('previous')).toBe('devices.enumValue.previous');
    expect(enumTranslationKey('Fan_Only')).toBe('devices.enumValue.fan_only');
  });

  it('refuses values that would break the i18n key path', () => {
    expect(enumTranslationKey('a.b')).toBeNull();
    expect(enumTranslationKey('with space')).toBeNull();
    expect(enumTranslationKey('')).toBeNull();
  });
});
