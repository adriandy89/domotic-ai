import { describe, expect, it } from 'vitest';
import type { DeviceExpose } from '../../store/useDevicesStore';
import {
  buildTemplate,
  layoutBounds,
  validateLayout,
} from '../../vendor/home-layout';
import type { TemplateId } from '../../vendor/home-layout';
import { bin, num, zigbeeDevice } from '../../test/device-fixtures';
import { layoutFromTemplate } from './from-template';

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const light: DeviceExpose = {
  type: 'light',
  name: 'light',
  property: '',
  label: 'Light',
  access: 7,
  features: [bin('state', 'ON', 'OFF', 7)],
};

describe('layoutFromTemplate', () => {
  it('places the devices on the plan and leaves the rest unplaced', () => {
    const devices = [
      zigbeeDevice(uuid(1), [light], { show_on_map: true, x: 50, y: 50 }),
      zigbeeDevice(uuid(2), [num('temperature', '°C')], {
        show_on_map: true,
        x: 10,
        y: 90,
      }),
      zigbeeDevice(uuid(3), [light], { show_on_map: false, x: 0, y: 0 }),
    ];
    const { doc, placed } = layoutFromTemplate('flat-2br', devices);
    expect(placed).toBe(2);
    expect(doc.devices.map((d) => d.deviceId).sort()).toEqual([
      uuid(1),
      uuid(2),
    ]);
  });

  it('puts a light from the centre of the plan at the centre, on the ceiling', () => {
    const devices = [
      zigbeeDevice(uuid(1), [light], { show_on_map: true, x: 50, y: 50 }),
    ];
    const { doc } = layoutFromTemplate('flat-2br', devices);
    const level = doc.levels[0];
    const b = layoutBounds(doc, level.id)!;
    const [p] = doc.devices;
    expect(p.levelId).toBe(level.id);
    expect(p.mount).toBe('ceiling');
    expect(p.position[0]).toBeCloseTo((b.minX + b.maxX) / 2);
    expect(p.position[2]).toBeCloseTo((b.minZ + b.maxZ) / 2);
    expect(p.position[1]).toBeCloseTo(level.height - 0.05);
  });

  it('gives a layout the engine accepts', () => {
    const devices = [
      zigbeeDevice(uuid(1), [light], { show_on_map: true, x: 100, y: 0 }),
    ];
    for (const id of ['studio', 'flat-2br', 'house-3br'] as const) {
      const { doc } = layoutFromTemplate(id, devices);
      expect(validateLayout(doc).ok).toBe(true);
    }
  });

  it('skips a device whose id the engine refuses, keeping the rest', () => {
    const devices = [
      zigbeeDevice('not-a-uuid', [light], { show_on_map: true, x: 5, y: 5 }),
      zigbeeDevice(uuid(2), [light], { show_on_map: true, x: 5, y: 5 }),
    ];
    const { doc, placed } = layoutFromTemplate('studio', devices);
    expect(placed).toBe(1);
    expect(doc.devices.map((d) => d.deviceId)).toEqual([uuid(2)]);
  });

  it('skips devices with a broken plan position', () => {
    const devices = [
      zigbeeDevice(uuid(1), [light], {
        show_on_map: true,
        x: Number.NaN,
        y: 5,
      }),
    ];
    expect(layoutFromTemplate('studio', devices).placed).toBe(0);
  });

  it('names rooms and levels with the labels given', () => {
    const { doc } = layoutFromTemplate('house-3br', [], {
      room: (kind, n) => `${kind}#${n}`,
      level: (i) => `L${i}`,
    });
    expect(doc.levels.map((l) => l.name)).toEqual(['L0', 'L1']);
    expect(doc.rooms.some((r) => r.name === 'bedroom#2')).toBe(true);
    expect(doc).not.toEqual(buildTemplate('house-3br'));
  });

  it('throws on an unknown template', () => {
    expect(() => layoutFromTemplate('castle' as TemplateId, [])).toThrow();
  });
});
