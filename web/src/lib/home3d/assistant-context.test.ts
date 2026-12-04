import { describe, expect, it } from 'vitest';
import type { Device } from '../../store/useDevicesStore';
import { buildTemplate } from '../../vendor/home-layout';
import type { DeviceKind } from '../../vendor/home-layout';
import {
  assistantHints,
  assistantLocale,
  deviceKindsOf,
  selectionIds,
} from './assistant-context';

const device = (id: string, name: string) => ({ id, name }) as Device;
const kinds: Record<string, DeviceKind> = { a: 'light', b: 'smoke' };
const kindOf = (d: Device): DeviceKind => kinds[d.id] ?? 'other';

describe('assistant context', () => {
  it('maps devices to kinds, at most 300', () => {
    expect(
      deviceKindsOf([device('a', 'Luz'), device('c', 'X')], kindOf),
    ).toEqual({ a: 'light', c: 'other' });
    const many = Array.from({ length: 320 }, (_, i) => device(`d${i}`, 'x'));
    expect(Object.keys(deviceKindsOf(many, kindOf))).toHaveLength(300);
  });

  it('speaks the UI language when it can', () => {
    expect(assistantLocale('es-ES')).toBe('es');
    expect(assistantLocale('fr')).toBe('fr');
    expect(assistantLocale('de')).toBe('en');
    expect(assistantLocale(undefined)).toBe('en');
  });

  it('turns the selection into ids', () => {
    expect(selectionIds(null)).toEqual([]);
    expect(selectionIds({ kind: 'room', id: 'r1' })).toEqual(['r1']);
    expect(selectionIds({ kind: 'opening', wallId: 'w1', id: 'd1' })).toEqual([
      'd1',
    ]);
  });

  it('counts unplaced devices and rooms without smoke detection', () => {
    const doc = buildTemplate('flat-2br');
    const hints = assistantHints(
      doc,
      [device('a', 'Luz'), device('b', 'Humo')],
      kindOf,
    );
    expect(hints.unplaced).toBe(2);
    expect(hints.smokeGaps).toBeGreaterThan(0);
  });
});
