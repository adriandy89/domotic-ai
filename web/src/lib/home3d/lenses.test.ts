import { describe, expect, it } from 'vitest';
import type { Device, DeviceExpose } from '../../store/useDevicesStore';
import { bin, haDevice, num, zigbeeDevice } from '../../test/device-fixtures';
import { applyOps, emptyLayout, type LayoutOp } from '../../vendor/home-layout';
import type { TFunction } from 'i18next';
import { LENS_COLORS, lensText, lensView } from './lenses';

/** Placements need real device ids (UUIDs). */
const ID = {
  t1: '00000000-0000-4000-8000-000000000001',
  t2: '00000000-0000-4000-8000-000000000002',
  p1: '00000000-0000-4000-8000-000000000003',
  p2: '00000000-0000-4000-8000-000000000004',
  c1: '00000000-0000-4000-8000-000000000005',
  k1: '00000000-0000-4000-8000-000000000006',
  w1: '00000000-0000-4000-8000-000000000007',
  m1: '00000000-0000-4000-8000-000000000008',
  up: '00000000-0000-4000-8000-000000000009',
} as const;

const square = (x: number): [number, number][] => [
  [x, 0],
  [x + 4, 0],
  [x + 4, 4],
  [x, 4],
];
const room = (id: string, x: number, levelId = 'l0'): LayoutOp => ({
  op: 'room.add',
  room: {
    id,
    levelId,
    name: id,
    kind: 'living',
    polygon: square(x),
    floor: 'wood',
  },
  withWalls: true,
});
const place = (deviceId: string, x: number, levelId = 'l0'): LayoutOp => ({
  op: 'device.place',
  placement: {
    deviceId,
    levelId,
    position: [x, 1, 2],
    mount: 'wall',
    rotation: 0,
  },
});

const lock = (id: string) =>
  zigbeeDevice(id, [
    {
      type: 'lock',
      name: 'lock',
      property: '',
      label: 'lock',
      access: 7,
      features: [bin('state', 'LOCK', 'UNLOCK', 7)],
    } as DeviceExpose,
  ]);

const DEVICES: Record<string, Device> = {
  [ID.t1]: zigbeeDevice(ID.t1, [
    num('temperature', '°C'),
    num('humidity', '%'),
    num('linkquality', 'lqi'),
  ]),
  [ID.t2]: zigbeeDevice(ID.t2, [
    num('temperature', '°C'),
    num('humidity', '%'),
  ]),
  [ID.p1]: zigbeeDevice(ID.p1, [num('power', 'W')]),
  [ID.p2]: zigbeeDevice(ID.p2, [num('power', 'W')]),
  [ID.c1]: zigbeeDevice(ID.c1, [bin('contact', false, true)]),
  [ID.k1]: lock(ID.k1),
  [ID.w1]: zigbeeDevice(ID.w1, [bin('water_leak', true, false)]),
  [ID.m1]: zigbeeDevice(ID.m1, [bin('occupancy', true, false)]),
  [ID.up]: zigbeeDevice(ID.up, [num('temperature', '°C')]),
};

const doc = applyOps(
  {
    ...emptyLayout('Baja'),
    levels: [
      { id: 'l0', name: 'Baja', elevation: 0, height: 2.6 },
      { id: 'l1', name: 'Alta', elevation: 3, height: 2.6 },
    ],
  },
  [
    room('r1', 0),
    room('r2', 4),
    room('r3', 0, 'l1'),
    place(ID.t1, 1),
    place(ID.t2, 2),
    place(ID.p1, 1.5),
    place(ID.p2, 2.5),
    place(ID.c1, 3),
    place(ID.m1, 3.5),
    place(ID.k1, 5),
    place(ID.w1, 6),
    place(ID.up, 1, 'l1'),
  ],
).doc;

const data = (over: Record<string, Record<string, unknown>> = {}) => {
  const base: Record<string, Record<string, unknown>> = {
    [ID.t1]: { temperature: 21, humidity: 40, linkquality: 200 },
    [ID.t2]: { temperature: 23, humidity: 60 },
    [ID.p1]: { power: 300 },
    [ID.p2]: { power: 700 },
    [ID.c1]: { contact: false },
    [ID.k1]: { state: 'UNLOCK' },
    [ID.w1]: { water_leak: true },
    [ID.m1]: { occupancy: true },
    [ID.up]: { temperature: 30 },
    ...over,
  };
  return Object.fromEntries(
    Object.entries(base).map(([id, d]) => [id, { data: d }]),
  );
};

describe('lensView', () => {
  it('works on a home with every test device placed', () => {
    expect(doc.rooms).toHaveLength(3);
    expect(doc.devices).toHaveLength(9);
  });

  it('shows nothing with the lens off', () => {
    const v = lensView('off', doc, 'l0', DEVICES, data());
    expect(v.rooms.size + v.devices.size).toBe(0);
    expect(v.legend).toBeNull();
  });

  it('colours rooms by their mean temperature, on the level shown', () => {
    const v = lensView('temperature', doc, 'l0', DEVICES, data());
    expect(v.rooms.get('r1')).toMatchObject({ value: 22, unit: '°C' });
    expect(v.rooms.has('r2')).toBe(false);
    expect(v.rooms.has('r3')).toBe(false);
    expect(v.legend).toMatchObject({ kind: 'scale', unit: '°C' });
    // The ends of the scale, and beyond them.
    const at = (t: number) =>
      lensView(
        'temperature',
        doc,
        'l0',
        DEVICES,
        data({ [ID.t1]: { temperature: t }, [ID.t2]: { temperature: t } }),
      ).rooms.get('r1')?.color;
    expect(at(16)).toBe(LENS_COLORS.cold);
    expect(at(10)).toBe(LENS_COLORS.cold);
    expect(at(21)).toBe(LENS_COLORS.comfort);
    expect(at(35)).toBe(LENS_COLORS.hot);
  });

  it('averages humidity and sums power per room', () => {
    expect(
      lensView('humidity', doc, 'l0', DEVICES, data()).rooms.get('r1'),
    ).toMatchObject({ value: 50, unit: '%' });
    expect(
      lensView('energy', doc, 'l0', DEVICES, data()).rooms.get('r1'),
    ).toMatchObject({ value: 1000, unit: 'W' });
  });

  it('marks what is open, unlocked or alarming, and its room', () => {
    const v = lensView('security', doc, 'l0', DEVICES, data());
    expect(v.devices.get(ID.c1)).toMatchObject({
      reason: 'open',
      color: LENS_COLORS.alert,
    });
    expect(v.devices.get(ID.k1)).toMatchObject({ reason: 'unlocked' });
    expect(v.devices.get(ID.w1)).toMatchObject({ reason: 'leak' });
    expect(v.rooms.get('r1')).toMatchObject({ color: LENS_COLORS.alert });
    expect(v.rooms.get('r2')).toMatchObject({ color: LENS_COLORS.alert });
    const calm = lensView(
      'security',
      doc,
      'l0',
      DEVICES,
      data({
        [ID.c1]: { contact: true },
        [ID.k1]: { state: 'LOCK' },
        [ID.w1]: { water_leak: false },
      }),
    );
    expect(calm.devices.size + calm.rooms.size).toBe(0);
    // All closed is not "no data": three devices watch this floor.
    expect(calm.sources).toBe(3);
  });

  it('marks an unlocked Z-Wave or WiFi lock (HA discovery) too', () => {
    const haLock = haDevice(ID.k1, {
      door: { p: 'lock', name: 'Front door', command_topic: 'x/set' },
    });
    const at = (state: unknown) =>
      lensView(
        'security',
        doc,
        'l0',
        { ...DEVICES, [ID.k1]: haLock },
        data({ [ID.k1]: { door: state } }),
      ).devices.get(ID.k1);
    expect(at('UNLOCK')).toMatchObject({ reason: 'unlocked' });
    expect(at('UNLOCKED')).toMatchObject({ reason: 'unlocked' });
    expect(at('LOCKED')).toBeUndefined();
    expect(at('LOCK')).toBeUndefined();
  });

  it('counts no source on a floor where nothing reports the lens', () => {
    const quiet = data({
      [ID.c1]: {},
      [ID.k1]: {},
      [ID.w1]: {},
      [ID.m1]: {},
    });
    expect(lensView('security', doc, 'l0', DEVICES, quiet).sources).toBe(0);
    expect(lensView('presence', doc, 'l0', DEVICES, quiet).sources).toBe(0);
    expect(lensView('temperature', doc, 'l0', DEVICES, data()).sources).toBe(2);
    expect(lensView('signal', doc, 'l0', DEVICES, data()).sources).toBe(1);
  });

  it('rates the Zigbee signal of each device that reports one', () => {
    const v = lensView('signal', doc, 'l0', DEVICES, data());
    expect(v.devices.get(ID.t1)).toMatchObject({
      value: 200,
      reason: 'excellent',
    });
    expect(v.devices.has(ID.t2)).toBe(false);
    expect(v.rooms.size).toBe(0);
    const weak = lensView(
      'signal',
      doc,
      'l0',
      DEVICES,
      data({ [ID.t1]: { linkquality: 20 } }),
    );
    expect(weak.devices.get(ID.t1)).toMatchObject({
      reason: 'poor',
      color: LENS_COLORS.poor,
    });
  });

  it('lights up the rooms where someone is now', () => {
    const v = lensView('presence', doc, 'l0', DEVICES, data());
    expect(v.rooms.get('r1')).toMatchObject({ reason: 'occupied' });
    expect(v.rooms.has('r2')).toBe(false);
    const empty = lensView(
      'presence',
      doc,
      'l0',
      DEVICES,
      data({ [ID.m1]: { occupancy: false } }),
    );
    expect(empty.rooms.size).toBe(0);
    expect(empty.sources).toBe(1);
  });

  it('ignores devices that no longer exist or never reported', () => {
    const v = lensView(
      'temperature',
      doc,
      'l0',
      { [ID.t1]: DEVICES[ID.t1] },
      {},
    );
    expect(v.rooms.size).toBe(0);
  });
});

describe('lensText', () => {
  const t = ((key: string) => `<${key}>`) as unknown as TFunction;

  it('shows a value with its unit, LQI first, or the reason', () => {
    expect(lensText(t, { color: '#000', value: 21.5, unit: '°C' })).toMatch(
      /^21[.,]5 °C$/,
    );
    expect(
      lensText(t, { color: '#000', value: 120, unit: 'LQI', reason: 'good' }),
    ).toBe('LQI 120');
    expect(lensText(t, { color: '#000', reason: 'open' })).toBe(
      '<home3d.lens.reasons.open>',
    );
    expect(lensText(t, { color: '#000' })).toBeNull();
  });

  it('writes the number in the language of the page', () => {
    expect(lensText(t, { color: '#000', value: 19.6, unit: '°C' }, 'es')).toBe(
      '19,6 °C',
    );
    expect(lensText(t, { color: '#000', value: 19.6, unit: '°C' }, 'en')).toBe(
      '19.6 °C',
    );
    expect(
      lensText(t, { color: '#000', value: 21.44, unit: '°C' }, 'fr'),
    ).toMatch(/^21,4\s°C$/);
  });
});
