import { describe, expect, it } from 'vitest';
import {
  enumTranslationKey,
  enumValueLabel,
  humanizeEnumValue,
} from './enum-label';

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

describe('enumValueLabel', () => {
  const t = (key: string, o: { defaultValue: string }) =>
    key === 'devices.enumValue.previous' ? 'Anterior' : o.defaultValue;

  it('translates known values and humanises the rest', () => {
    expect(enumValueLabel(t, 'previous')).toBe('Anterior');
    expect(enumValueLabel(t, 'fan_only')).toBe('Fan only');
  });

  // Protocol enums can be numeric (zigbee exposes: values: (string | number)[]).
  it('never throws on numbers, booleans or missing values', () => {
    expect(enumValueLabel(t, 2)).toBe('2');
    expect(enumValueLabel(t, 0)).toBe('0');
    expect(enumValueLabel(t, true)).toBe('True');
    expect(enumValueLabel(t, null)).toBe('');
    expect(enumValueLabel(t, undefined)).toBe('');
  });
});
