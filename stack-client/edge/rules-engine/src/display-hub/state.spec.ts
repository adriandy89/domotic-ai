import { DeviceRegistry } from './registry';
import { interpretAvailability, StateTracker } from './state';

const HOME = 'home-1';
const at = (s: string) => `home/id/${HOME}/${s}`;
const buf = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v));
const clock = () => new Date('2026-12-05T10:00:00.000Z');

/** zigbee2mqtt's retained bridge/devices: a coordinator, a lamp and a lock. */
const bridgeDevices = [
  { type: 'Coordinator', friendly_name: 'Coordinator' },
  {
    type: 'Router',
    friendly_name: 'salon_lamp',
    definition: {
      description: 'Bulb',
      exposes: [
        {
          type: 'light',
          features: [
            {
              type: 'binary',
              name: 'state',
              property: 'state',
              access: 7,
              value_on: 'ON',
              value_off: 'OFF',
            },
          ],
        },
      ],
    },
  },
  {
    type: 'EndDevice',
    friendly_name: 'front_door',
    definition: {
      description: 'Lock',
      exposes: [
        {
          type: 'lock',
          features: [
            {
              type: 'binary',
              name: 'state',
              property: 'state',
              access: 7,
              value_on: 'LOCK',
              value_off: 'UNLOCK',
            },
          ],
        },
      ],
    },
  },
];

/** A Z-Wave node publishing one topic per value (per-entity discovery). */
const zwaveRelay = {
  '~': `home/id/${HOME}/zwave/node12`,
  name: 'Relay',
  uniq_id: 'zwave_node12_relay',
  stat_t: '~/relay/state',
  cmd_t: '~/relay/set',
  val_tpl: '{{ value_json.value }}',
  pl_on: 'ON',
  pl_off: 'OFF',
  dev: { ids: ['node12'], name: 'Node 12' },
};
const zwavePower = {
  '~': `home/id/${HOME}/zwave/node12`,
  name: 'Power',
  uniq_id: 'zwave_node12_power',
  stat_t: '~/power/state',
  val_tpl: '{{ value_json.value }}',
  unit_of_meas: 'W',
  dev: { ids: ['node12'], name: 'Node 12' },
};

/** A lan-bridge TV: device-based discovery, one shared aggregate state topic. */
const tvConfig = {
  dev: { ids: ['tv1'], name: 'TV' },
  '~': `home/id/${HOME}/wifi/tv1`,
  avty_t: '~/availability',
  pl_avail: 'up',
  pl_not_avail: 'down',
  cmps: {
    power: {
      p: 'switch',
      uniq_id: 'tv1_power',
      stat_t: '~/state',
      val_tpl: '{{value_json.power}}',
      cmd_t: '~/set/power',
    },
    volume: {
      p: 'number',
      uniq_id: 'tv1_volume',
      stat_t: '~/state',
      val_tpl: '{{value_json.vol}}',
      cmd_t: '~/set/volume',
    },
  },
};

function setup() {
  const registry = new DeviceRegistry(HOME);
  const tracker = new StateTracker(HOME, registry, clock);
  return { registry, tracker };
}

describe('DeviceRegistry', () => {
  it('builds the zigbee devices from the retained bridge/devices (not the coordinator)', () => {
    const { registry, tracker } = setup();
    expect(tracker.handle(at('zigbee/bridge/devices'), buf(bridgeDevices))).toBeNull();
    expect(registry.get('zigbee', 'salon_lamp')).toBeDefined();
    expect(registry.get('zigbee', 'front_door')).toBeDefined();
    expect(registry.get('zigbee', 'Coordinator')).toBeUndefined();
    // A new list replaces the old one: a removed device is gone.
    tracker.handle(at('zigbee/bridge/devices'), buf(bridgeDevices.slice(0, 2)));
    expect(registry.get('zigbee', 'front_door')).toBeUndefined();
  });

  it('merges the HA-Discovery configs of one device', () => {
    const { registry, tracker } = setup();
    tracker.handle(at('discovery/switch/node12/relay/config'), buf(zwaveRelay));
    tracker.handle(at('discovery/sensor/node12/power/config'), buf(zwavePower));
    const node = registry.get('zwave', 'node12');
    expect(node).toBeDefined();
    expect(Object.keys((node!.attributes as any).config.cmps).sort()).toEqual([
      'power',
      'relay',
    ]);
  });

  it('ignores a discovery config whose command topic leaves the home', () => {
    const { registry, tracker } = setup();
    tracker.handle(
      at('discovery/switch/evil/relay/config'),
      buf({
        ...zwaveRelay,
        dev: { ids: ['evil'] },
        cmd_t: 'home/id/other-home/zwave/lock/set',
      }),
    );
    expect(registry.size).toBe(0);
  });

  it("ignores a discovery config whose command topic is one of the engine's own", () => {
    const { registry, tracker } = setup();
    tracker.handle(
      at('discovery/switch/sneaky/relay/config'),
      buf({
        ...zwaveRelay,
        dev: { ids: ['sneaky'] },
        cmd_t: at('edge/display/9c1f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e22/cmd'),
      }),
    );
    expect(registry.size).toBe(0);
  });

  it('ignores empty, broken and non-config discovery messages', () => {
    const { registry, tracker } = setup();
    tracker.handle(at('discovery/switch/node12/relay/config'), buf(''));
    tracker.handle(at('discovery/switch/node12/relay/config'), buf('{not json'));
    tracker.handle(at('discovery/switch/node12/relay/state'), buf(zwaveRelay));
    expect(registry.size).toBe(0);
  });
});

describe('StateTracker', () => {
  it('passes zigbee state through and merges it', () => {
    const { tracker } = setup();
    const first = tracker.handle(at('zigbee/salon_lamp'), buf({ state: 'ON', brightness: 80 }));
    expect(first).toEqual({
      protocol: 'zigbee',
      uniqueId: 'salon_lamp',
      state: {
        data: { state: 'ON', brightness: 80 },
        online: null,
        updatedAt: '2026-12-05T10:00:00.000Z',
      },
    });
    const second = tracker.handle(at('zigbee/salon_lamp'), buf({ state: 'OFF' }));
    expect(second!.state.data).toEqual({ state: 'OFF', brightness: 80 });
  });

  it('says nothing when nothing changed', () => {
    const { tracker } = setup();
    tracker.handle(at('zigbee/salon_lamp'), buf({ state: 'ON' }));
    expect(tracker.handle(at('zigbee/salon_lamp'), buf({ state: 'ON' }))).toBeNull();
  });

  it('decodes Z-Wave per-value topics through their value_template', () => {
    const { tracker } = setup();
    tracker.handle(at('discovery/switch/node12/relay/config'), buf(zwaveRelay));
    tracker.handle(at('discovery/sensor/node12/power/config'), buf(zwavePower));
    const relay = tracker.handle(at('zwave/node12/relay/state'), buf({ value: 'ON', node: 12 }));
    expect(relay).toMatchObject({
      protocol: 'zwave',
      uniqueId: 'node12',
      state: { data: { relay: 'ON' } },
    });
    const power = tracker.handle(at('zwave/node12/power/state'), buf({ value: 12.5 }));
    expect(power!.state.data).toEqual({ relay: 'ON', power: 12.5 });
  });

  it('decodes an HA aggregate state through the discovery templates', () => {
    const { tracker } = setup();
    tracker.handle(at('discovery/device/tv1/config'), buf(tvConfig));
    const tv = tracker.handle(at('wifi/tv1/state'), buf({ power: 'ON', vol: '12' }));
    expect(tv!.state.data).toMatchObject({ power: 'ON', volume: 12 });
  });

  it('passes an aggregate state without discovery through as it is', () => {
    const { tracker } = setup();
    const plug = tracker.handle(at('wifi/plug9/state'), buf({ power: 3 }));
    expect(plug).toMatchObject({ protocol: 'wifi', uniqueId: 'plug9', state: { data: { power: 3 } } });
  });

  it('reads availability with the device contract or the default', () => {
    const { tracker } = setup();
    tracker.handle(at('discovery/device/tv1/config'), buf(tvConfig));
    expect(tracker.handle(at('wifi/tv1/availability'), buf('down'))!.state.online).toBe(false);
    expect(tracker.handle(at('wifi/tv1/availability'), buf('up'))!.state.online).toBe(true);
    expect(
      tracker.handle(at('zigbee/salon_lamp/availability'), buf({ state: 'offline' }))!.state.online,
    ).toBe(false);
    expect(tracker.handle(at('zigbee/salon_lamp/availability'), buf('maybe'))).toBeNull();
    // Availability alone does not touch the data, and data keeps the availability.
    const data = tracker.handle(at('zigbee/salon_lamp'), buf({ state: 'ON' }));
    expect(data!.state).toMatchObject({ data: { state: 'ON' }, online: false });
  });

  it('never takes discovery, bridge, commands, other homes or its own topics for state', () => {
    const { tracker } = setup();
    for (const [topic, payload] of [
      ['discovery/device/tv1/config', tvConfig],
      ['zigbee/bridge/state', { state: 'online' }],
      ['zigbee/bridge/info', { version: '2' }],
      ['zigbee/salon_lamp/set', { state: 'ON' }],
      ['wifi/tv1/set/power', 'ON'],
      ['edge/display/state/zigbee/salon_lamp', { data: {} }],
      ['edge/rules', { bundle: {} }],
    ] as const) {
      expect(tracker.handle(at(topic), buf(payload))).toBeNull();
    }
    expect(tracker.handle('home/id/other/zigbee/salon_lamp', buf({ state: 'ON' }))).toBeNull();
    expect(tracker.handle(at('zigbee/salon_lamp'), buf('[1,2]'))).toBeNull();
    expect(tracker.handle(at('zigbee/salon_lamp'), buf('ON'))).toBeNull();
  });

  it('a key named __proto__ is only data', () => {
    const { tracker } = setup();
    const u = tracker.handle(at('zigbee/x'), buf('{"__proto__":{"polluted":1},"a":1}'));
    expect(({} as any).polluted).toBeUndefined();
    expect(u!.state.data.a).toBe(1);
  });

  it('bounds the keys a device can add', () => {
    const { tracker } = setup();
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i]));
    const u = tracker.handle(at('zigbee/noisy'), buf(many));
    expect(Object.keys(u!.state.data)).toHaveLength(200);
  });
});

describe('interpretAvailability', () => {
  it('fails closed on what it does not know', () => {
    expect(interpretAvailability('online', undefined)).toBe(true);
    expect(interpretAvailability('{"state":"offline"}', undefined)).toBe(false);
    expect(interpretAvailability('{"status":"online"}', undefined)).toBeUndefined();
    expect(interpretAvailability('1', undefined)).toBeUndefined();
  });
});
