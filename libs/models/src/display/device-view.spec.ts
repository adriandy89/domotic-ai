import { deviceView, viewDataKeys } from './device-view';

const zigbee = (exposes: unknown[]) => ({ definition: { exposes } });
const RW = 7;
const R = 1;

const light = zigbee([
  {
    type: 'light',
    features: [
      {
        type: 'binary',
        name: 'state',
        property: 'state',
        access: RW,
        value_on: 'ON',
        value_off: 'OFF',
        value_toggle: 'TOGGLE',
      },
      {
        type: 'numeric',
        name: 'brightness',
        property: 'brightness',
        access: RW,
        value_min: 0,
        value_max: 254,
      },
    ],
  },
  {
    type: 'numeric',
    name: 'linkquality',
    property: 'linkquality',
    access: R,
    unit: 'lqi',
  },
]);

const lock = zigbee([
  {
    type: 'lock',
    features: [
      {
        type: 'binary',
        name: 'state',
        property: 'state',
        access: RW,
        value_on: 'LOCK',
        value_off: 'UNLOCK',
      },
    ],
  },
  {
    type: 'numeric',
    name: 'battery',
    property: 'battery',
    access: R,
    unit: '%',
  },
]);

const climateSensor = zigbee([
  {
    type: 'numeric',
    name: 'temperature',
    property: 'temperature',
    access: R,
    unit: '°C',
  },
  {
    type: 'numeric',
    name: 'humidity',
    property: 'humidity',
    access: R,
    unit: '%',
  },
]);

const cover = zigbee([
  {
    type: 'cover',
    features: [
      {
        type: 'enum',
        name: 'state',
        property: 'state',
        access: 3,
        values: ['OPEN', 'CLOSE', 'STOP'],
      },
      {
        type: 'numeric',
        name: 'position',
        property: 'position',
        access: RW,
        value_min: 0,
        value_max: 100,
        unit: '%',
      },
    ],
  },
]);

const contact = zigbee([
  {
    type: 'binary',
    name: 'contact',
    property: 'contact',
    access: R,
    value_on: false,
    value_off: true,
  },
]);

const haSwitch = (withPower: boolean) => ({
  source: 'hadiscovery',
  protocol: 'wifi',
  config: {
    dev: { ids: ['plug1'], name: 'Plug' },
    '~': 'home/id/h1/wifi/plug1',
    cmps: {
      relay: {
        p: 'switch',
        uniq_id: 'plug1_relay',
        stat_t: '~/state',
        cmd_t: '~/set',
        pl_on: 'ON',
        pl_off: 'OFF',
      },
      ...(withPower
        ? {
            power: {
              p: 'sensor',
              uniq_id: 'plug1_power',
              stat_t: '~/state',
              unit_of_meas: 'W',
              dev_cla: 'power',
            },
          }
        : {}),
    },
  },
});

describe('deviceView', () => {
  it('shows a zigbee light as a light with its switch and brightness', () => {
    const view = deviceView({ protocol: 'zigbee', attributes: light });
    expect(view.kind).toBe('light');
    expect(view.critical).toBe(false);
    expect(view.primary).toEqual({ property: 'state', on: 'ON', off: 'OFF' });
    expect(view.controls).toEqual([
      { property: 'brightness', type: 'numeric', min: 0, max: 254 },
    ]);
    // Radio noise is not a reading.
    expect(view.readings).toEqual([]);
  });

  it('shows a lock as critical, its main control the lock', () => {
    const view = deviceView({ protocol: 'zigbee', attributes: lock });
    expect(view.kind).toBe('lock');
    expect(view.critical).toBe(true);
    expect(view.primary).toEqual({
      property: 'state',
      on: 'LOCK',
      off: 'UNLOCK',
    });
    expect(view.readings).toEqual([
      { property: 'battery', type: 'numeric', unit: '%' },
    ]);
  });

  it('shows a temperature sensor by its readings, with no control', () => {
    const view = deviceView({ protocol: 'zigbee', attributes: climateSensor });
    expect(view.kind).toBe('sensor');
    expect(view.primary).toBeNull();
    expect(view.controls).toEqual([]);
    expect(view.readings).toEqual([
      { property: 'temperature', type: 'numeric', unit: '°C' },
      { property: 'humidity', type: 'numeric', unit: '%' },
    ]);
  });

  it('shows a cover with its position and open/close/stop', () => {
    const view = deviceView({ protocol: 'zigbee', attributes: cover });
    expect(view.kind).toBe('cover');
    expect(view.primary).toBeNull();
    expect(view.controls).toEqual([
      { property: 'state', type: 'enum', values: ['OPEN', 'CLOSE', 'STOP'] },
      {
        property: 'position',
        type: 'numeric',
        min: 0,
        max: 100,
        unit: '%',
      },
    ]);
  });

  it('shows a door sensor as a contact', () => {
    const view = deviceView({ protocol: 'zigbee', attributes: contact });
    expect(view.kind).toBe('contact');
    expect(view.readings).toEqual([{ property: 'contact', type: 'binary' }]);
  });

  it('shows an HA relay as a switch, or a plug when it meters power', () => {
    const relay = deviceView({ protocol: 'wifi', attributes: haSwitch(false) });
    expect(relay.kind).toBe('switch');
    expect(relay.primary).toEqual({ property: 'relay', on: 'ON', off: 'OFF' });
    const plug = deviceView({ protocol: 'wifi', attributes: haSwitch(true) });
    expect(plug.kind).toBe('plug');
    expect(plug.readings).toEqual([
      { property: 'power', type: 'numeric', unit: 'W', deviceClass: 'power' },
    ]);
  });

  it('takes the light category for an HA switch named as one', () => {
    const view = deviceView({
      protocol: 'wifi',
      attributes: haSwitch(false),
      category: 'Lights',
    });
    expect(view.kind).toBe('light');
  });

  it.each([
    ['no exposes', 'zigbee', { definition: {} }],
    ['garbage attributes', 'zigbee', 'nonsense'],
    ['an unknown protocol', 'carrier-pigeon', light],
  ])(
    'shows a device with %s as other, with nothing to control',
    (_, protocol, attributes) => {
      const view = deviceView({ protocol, attributes });
      expect(view).toEqual({
        kind: 'other',
        critical: false,
        primary: null,
        controls: [],
        readings: [],
      });
    },
  );

  it('lists the data keys a view needs, and only those', () => {
    const view = deviceView({ protocol: 'zigbee', attributes: light });
    expect(viewDataKeys(view)).toEqual(['state', 'brightness']);
  });
});
