import { describe, expect, it } from 'vitest';
import en from '../../i18n/locales/en';
import es from '../../i18n/locales/es';
import fr from '../../i18n/locales/fr';
import { EDIT_ERROR_CODES, editErrorKey } from './edit-errors';

describe('editErrorKey', () => {
  it('gives each known code its own message', () => {
    expect(editErrorKey('NOT_EMPTY')).toBe('home3d.edit.errors.NOT_EMPTY');
    expect(editErrorKey('OPENING_OVERLAP')).toBe(
      'home3d.edit.errors.OPENING_OVERLAP',
    );
  });

  it('falls back to a generic message (never a raw code)', () => {
    expect(editErrorKey('SOMETHING_NEW')).toBe('home3d.edit.errors.generic');
    expect(editErrorKey('toString')).toBe('home3d.edit.errors.generic');
    expect(editErrorKey('__proto__')).toBe('home3d.edit.errors.generic');
  });

  it('has every message in the three languages', () => {
    for (const locale of [en, es, fr]) {
      const errors = locale.home3d.edit.errors as Record<string, string>;
      for (const code of [...EDIT_ERROR_CODES, 'generic']) {
        expect([code, typeof errors[code]]).toEqual([code, 'string']);
      }
    }
  });
});
