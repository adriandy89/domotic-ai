import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { saveErrorMessage, templateLabels } from './messages';

// Echoes the key and options, so the test sees what was asked for.
const t = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key) as unknown as TFunction;

describe('templateLabels', () => {
  it('numbers repeated rooms from the second one', () => {
    const labels = templateLabels(t);
    expect(labels.room('bedroom', 1)).toBe('home3d.rooms.bedroom');
    expect(labels.room('bedroom', 2)).toBe('home3d.rooms.bedroom 2');
  });

  it('names the ground floor and numbers the rest', () => {
    const labels = templateLabels(t);
    expect(labels.level(0)).toBe('home3d.levels.ground');
    expect(labels.level(1)).toBe('home3d.levels.upper:{"n":1}');
  });
});

describe('saveErrorMessage', () => {
  it('has a message per failure, none for a rate limit', () => {
    expect(saveErrorMessage(t, { kind: 'conflict', currentVersion: 3 })).toBe(
      'home3d.errors.conflict',
    );
    expect(saveErrorMessage(t, { kind: 'invalid' })).toBe(
      'home3d.errors.invalid',
    );
    expect(saveErrorMessage(t, { kind: 'forbidden' })).toBe(
      'home3d.errors.forbidden',
    );
    expect(saveErrorMessage(t, { kind: 'network' })).toBe(
      'home3d.errors.saveFailed',
    );
    expect(saveErrorMessage(t, { kind: 'rateLimited' })).toBeNull();
  });
});
