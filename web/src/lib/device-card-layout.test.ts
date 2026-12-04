import { describe, expect, it } from 'vitest';
import {
  cardExposes,
  estimateDeviceCardHeight,
  headlineOf,
  listedExposes,
} from './device-card-layout';
import { getDeviceExposes } from './device-capabilities';
import { bin, haDevice, num, zigbeeDevice } from '../test/device-fixtures';
import type { Device, DeviceExpose } from '../store/useDevicesStore';

const SET = 7;

const enumExpose = (
  name: string,
  values: string[],
  access = SET,
): DeviceExpose => ({
  type: 'enum',
  name,
  property: name,
  label: name,
  access,
  values,
});

const switchWrapper = (features: DeviceExpose[]): DeviceExpose => ({
  type: 'switch',
  name: '',
  property: '',
  label: '',
  access: SET,
  features,
});

describe('cardExposes', () => {
  it('drops diagnostics, link quality and the IR plumbing', () => {
    const exposes = [
      num('temperature', '°C'),
      num('linkquality'),
      { ...num('battery', '%'), category: 'diagnostic' },
      { ...num('learn_ir_code'), type: 'text' },
      { ...num('learned_ir_code'), type: 'text' },
      { ...num('ir_code_to_send'), type: 'text' },
    ];
    expect(cardExposes(exposes).map((e) => e.name)).toEqual(['temperature']);
  });
});

describe('listedExposes', () => {
  it('leaves out read-only readings the headline already shows', () => {
    const exposes = [
      num('temperature', '°C'),
      num('humidity', '%'),
      num('pressure', 'hPa'),
    ];
    expect(
      listedExposes(exposes, {
        toggle: null,
        readings: ['temperature', 'humidity'],
      }).map((e) => e.name),
    ).toEqual(['pressure']);
  });

  it('keeps a settable expose even when a reading has its name', () => {
    // A slider must not disappear behind a read-only headline value.
    const exposes = [num('temperature', '°C', { access: SET })];
    expect(
      listedExposes(exposes, { toggle: null, readings: ['temperature'] }),
    ).toHaveLength(1);
  });

  it('leaves out the headline switch and a wrapper left empty without it', () => {
    const exposes = [
      switchWrapper([bin('state', 'ON', 'OFF', SET)]),
      enumExpose('power_on_behavior', ['off', 'on', 'toggle', 'previous']),
    ];
    expect(
      listedExposes(exposes, { toggle: 'state', readings: [] }).map(
        (e) => e.name,
      ),
    ).toEqual(['power_on_behavior']);
  });

  it('keeps the rest of a wrapper (a light keeps its brightness)', () => {
    const light: DeviceExpose = {
      ...switchWrapper([
        bin('state', 'ON', 'OFF', SET),
        num('brightness', undefined, { access: SET }),
      ]),
      type: 'light',
    };
    const [listed] = listedExposes([light], { toggle: 'state', readings: [] });
    expect(listed.features?.map((f) => f.name)).toEqual(['brightness']);
    // The input is not mutated.
    expect(light.features).toHaveLength(2);
  });

  it('never filters inside a wrapper read under its own property', () => {
    // `light_l1.state` is not the top-level `state` the headline switches.
    const nested: DeviceExpose = {
      ...switchWrapper([bin('state', 'ON', 'OFF', SET)]),
      type: 'light',
      property: 'light_l1',
    };
    expect(
      listedExposes([nested], { toggle: 'state', readings: [] }),
    ).toEqual([nested]);
  });

  it('never filters inside a command composite (siren warning)', () => {
    const warning: DeviceExpose = {
      type: 'composite',
      name: 'warning',
      property: 'warning',
      label: 'Warning',
      access: 2,
      features: [enumExpose('mode', ['stop', 'burglar'], 2)],
    };
    expect(
      listedExposes([warning], { toggle: null, readings: ['mode'] }),
    ).toEqual([warning]);
  });
});

describe('headlineOf', () => {
  it('names the switch and the readings with a value', () => {
    const device = zigbeeDevice('d1', [
      switchWrapper([bin('state', 'ON', 'OFF', SET)]),
      num('power', 'W'),
      num('energy', 'kWh'),
    ]);
    expect(headlineOf(device, { state: 'ON', power: 12 })).toEqual({
      toggle: 'state',
      readings: ['power'],
    });
  });

  it('is empty for a device with neither', () => {
    const device = zigbeeDevice('d1', [enumExpose('mode', ['a', 'b'])]);
    expect(headlineOf(device, {})).toEqual({ toggle: null, readings: [] });
  });
});

describe('headlineOf → listedExposes (the only settable control hidden is the headline switch)', () => {
  // Properties left in the list, wrappers opened up.
  const listed = (device: Device, data: Record<string, unknown>) =>
    listedExposes(cardExposes(getDeviceExposes(device)), headlineOf(device, data))
      .flatMap((e) => (e.features?.length ? e.features : [e]))
      .map((e) => e.property);

  it('keeps both gangs of a multi-gang switch (no headline switch)', () => {
    const device = zigbeeDevice('d1', [
      bin('state', 'ON', 'OFF', SET),
      { ...bin('state', 'ON', 'OFF', SET), property: 'state_l2' },
    ]);
    expect(listed(device, { state: 'ON', state_l2: 'OFF' })).toEqual([
      'state',
      'state_l2',
    ]);
  });

  it('keeps a lock: it is never a headline switch', () => {
    const device = zigbeeDevice('d1', [
      { ...switchWrapper([bin('state', 'LOCK', 'UNLOCK', SET)]), type: 'lock' },
    ]);
    expect(listed(device, { state: 'LOCK' })).toEqual(['state']);
  });

  it('keeps a reading the device has not reported (N/A row, no headline)', () => {
    const device = zigbeeDevice('d1', [num('temperature', '°C'), num('humidity', '%')]);
    expect(listed(device, { temperature: 21 })).toEqual(['humidity']);
  });

  it('hides only the one switch of an HA device, keeping its other controls', () => {
    const device = haDevice('d2', {
      relay: { p: 'switch' },
      mode: { p: 'select', options: ['a', 'b'] },
    });
    // HA exposes are derived from the discovery config.
    const shown = listedExposes(
      cardExposes(getDeviceExposes(device)),
      headlineOf(device, {}),
    ).map((e) => e.property);
    expect(shown).not.toContain('relay');
    expect(shown).toContain('mode');
  });
});

describe('estimateDeviceCardHeight', () => {
  const door = zigbeeDevice('door', [bin('contact', false, true)]);
  const vibration = zigbeeDevice('vibration', [bin('vibration', true, false)]);
  const plug = zigbeeDevice('plug', [
    switchWrapper([bin('state', 'ON', 'OFF', SET)]),
    num('power', 'W'),
    num('current', 'A'),
    num('voltage', 'V'),
    num('energy', 'kWh'),
    num('countdown', 's', { access: SET, value_min: 0, value_max: 43200 }),
    enumExpose('power_on_behavior', ['off', 'on', 'toggle', 'previous']),
  ]);

  it('grows with the properties the card lists', () => {
    expect(estimateDeviceCardHeight(plug)).toBeGreaterThan(
      estimateDeviceCardHeight(door) + 200,
    );
  });

  it('counts a reading once, in the headline, not again as a list row', () => {
    // The door's contact is a headline pill; a vibration sensor (no
    // reading key) needs a whole property section for its one row.
    expect(estimateDeviceCardHeight(door)).toBeLessThan(
      estimateDeviceCardHeight(vibration),
    );
  });

  it('caps the scrolling property list', () => {
    const many = zigbeeDevice(
      'many',
      Array.from({ length: 40 }, (_, i) =>
        num(`setting_${i}`, undefined, { access: SET }),
      ),
    );
    const few = zigbeeDevice(
      'few',
      Array.from({ length: 10 }, (_, i) =>
        num(`setting_${i}`, undefined, { access: SET }),
      ),
    );
    expect(estimateDeviceCardHeight(many)).toBe(estimateDeviceCardHeight(few));
  });

  it('estimates HA-discovery devices from their derived exposes', () => {
    const relay = haDevice('relay', { relay: { p: 'switch' } });
    const bare = haDevice('bare', {});
    expect(estimateDeviceCardHeight(relay)).toBeGreaterThan(
      estimateDeviceCardHeight(bare),
    );
  });
});
