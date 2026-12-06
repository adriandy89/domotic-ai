import {
  DISPLAY_COLOR_PRESETS,
  deviceImageUrl,
  deviceView,
  viewDataKeys,
} from './device-view';
import { getAdapter } from '../device/protocols/registry';
import { commandRefusal } from '../device/protocols/shared/command-policy';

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

  it('leaves the settings out (power-on behaviour, do not disturb): they look like a switch', () => {
    // A Tuya bulb as zigbee2mqtt describes it: "on"/"off" of power_on_behavior
    // sat right under the light's own button, and got tapped for it.
    const bulb = zigbee([
      {
        type: 'enum',
        name: 'power_on_behavior',
        property: 'power_on_behavior',
        access: RW,
        category: 'config',
        values: ['off', 'on', 'toggle', 'previous'],
      },
      ...(light.definition.exposes as unknown[]),
      {
        type: 'binary',
        name: 'do_not_disturb',
        property: 'do_not_disturb',
        access: 3,
        category: 'config',
        value_on: true,
        value_off: false,
      },
      {
        type: 'enum',
        name: 'color_power_on_behavior',
        property: 'color_power_on_behavior',
        access: 3,
        category: 'config',
        values: ['initial', 'previous', 'customized'],
      },
    ]);
    const view = deviceView({ protocol: 'zigbee', attributes: bulb });
    expect(view.primary).toEqual({ property: 'state', on: 'ON', off: 'OFF' });
    expect(view.controls.map((c) => c.property)).toEqual(['brightness']);
  });

  it('never makes a setting the main button', () => {
    const view = deviceView({
      protocol: 'zigbee',
      attributes: zigbee([
        {
          type: 'binary',
          name: 'do_not_disturb',
          property: 'do_not_disturb',
          access: RW,
          category: 'config',
          value_on: true,
          value_off: false,
        },
      ]),
    });
    expect(view.primary).toBeNull();
    expect(view.controls).toEqual([]);
  });

  describe('the main button is the device, never one of its settings', () => {
    const haSwitches = (names: string[]) => ({
      source: 'hadiscovery',
      protocol: 'wifi',
      config: {
        dev: { ids: ['tv1'], name: 'TV' },
        '~': 'home/id/h1/wifi/tv1',
        cmps: Object.fromEntries(
          names.map((n) => [
            n,
            {
              p: 'switch',
              uniq_id: `tv1_${n}`,
              stat_t: `~/${n}`,
              cmd_t: `~/${n}/set`,
              pl_on: 'ON',
              pl_off: 'OFF',
            },
          ]),
        ),
      },
    });
    const binary = (name: string) => ({
      type: 'binary',
      name,
      property: name,
      access: RW,
      value_on: true,
      value_off: false,
    });
    const reading = (name: string) => ({
      type: 'binary',
      name,
      property: name,
      access: R,
      value_on: true,
      value_off: false,
    });

    it('turns a TV on and off, its mute among the controls', () => {
      const view = deviceView({
        protocol: 'wifi',
        attributes: haSwitches(['mute', 'power']),
      });
      expect(view.primary).toEqual({ property: 'power', on: 'ON', off: 'OFF' });
      expect(view.controls.map((c) => c.property)).toEqual(['mute']);
      expect(viewDataKeys(view)).toEqual(
        expect.arrayContaining(['power', 'mute']),
      );
    });

    it('keeps an HA relay, whatever its name, as the main button', () => {
      const view = deviceView({
        protocol: 'wifi',
        attributes: haSwitches(['relay']),
      });
      expect(view.primary).toEqual({ property: 'relay', on: 'ON', off: 'OFF' });
      expect(view.kind).toBe('switch');
    });

    it('gives a smoke detector no main button, and it reads as one', () => {
      const view = deviceView({
        protocol: 'zigbee',
        attributes: zigbee([binary('silence'), reading('smoke')]),
      });
      expect(view.primary).toBeNull();
      expect(view.kind).toBe('smoke');
      expect(view.controls.map((c) => c.property)).toEqual(['silence']);
    });

    it("does not make a presence sensor's LED its main button", () => {
      const view = deviceView({
        protocol: 'zigbee',
        attributes: zigbee([binary('indicator'), reading('occupancy')]),
      });
      expect(view.primary).toBeNull();
      expect(view.kind).toBe('motion');
      expect(view.controls.map((c) => c.property)).toEqual(['indicator']);
    });

    it.each(['pairing', 'learn_ir_code', 'mute', 'child_lock'])(
      'gives a device whose only switch is %s no main button',
      (name) => {
        const view = deviceView({
          protocol: 'zigbee',
          attributes: zigbee([binary(name)]),
        });
        expect(view.primary).toBeNull();
      },
    );

    it('skips the settings to the first real switch, whatever its name', () => {
      const view = deviceView({
        protocol: 'wifi',
        attributes: haSwitches(['mute', 'relay']),
      });
      expect(view.primary).toEqual({ property: 'relay', on: 'ON', off: 'OFF' });
      expect(view.controls.map((c) => c.property)).toEqual(['mute']);
    });

    it('still prefers state over any earlier switch', () => {
      const view = deviceView({
        protocol: 'zigbee',
        attributes: zigbee([binary('backlight'), binary('state')]),
      });
      expect(view.primary?.property).toBe('state');
    });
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

  it('shows a door sensor as a contact, with what open means (`false` in zigbee2mqtt)', () => {
    const view = deviceView({ protocol: 'zigbee', attributes: contact });
    expect(view.kind).toBe('contact');
    expect(view.readings).toEqual([
      { property: 'contact', type: 'binary', on: false, off: true },
    ]);
  });

  it("gives an HA binary_sensor's readings the payloads it declares for on and off", () => {
    const view = deviceView({
      protocol: 'zwave',
      attributes: {
        source: 'hadiscovery',
        protocol: 'zwave',
        config: {
          dev: { ids: ['node7'], name: 'Door' },
          '~': 'home/id/h1/zwave/node7',
          cmps: {
            door: {
              p: 'binary_sensor',
              uniq_id: 'node7_door',
              stat_t: '~/door',
              dev_cla: 'door',
              pl_on: 'open',
              pl_off: 'closed',
            },
          },
        },
      },
    });
    expect(view.kind).toBe('contact');
    expect(view.readings).toEqual([
      {
        property: 'door',
        type: 'binary',
        deviceClass: 'door',
        on: 'open',
        off: 'closed',
      },
    ]);
  });

  it('shows a plug with a child lock as a plug, still critical', () => {
    const plug = zigbee([
      {
        type: 'switch',
        features: [
          {
            type: 'binary',
            name: 'state',
            property: 'state',
            access: RW,
            value_on: 'ON',
            value_off: 'OFF',
          },
        ],
      },
      {
        type: 'binary',
        name: 'child_lock',
        property: 'child_lock',
        access: RW,
        value_on: 'LOCK',
        value_off: 'UNLOCK',
      },
      {
        type: 'numeric',
        name: 'power',
        property: 'power',
        access: R,
        unit: 'W',
      },
    ]);
    const view = deviceView({ protocol: 'zigbee', attributes: plug });
    expect(view.kind).toBe('plug');
    // The platform still asks for a MANAGER or ADMIN: only the icon changes.
    expect(view.critical).toBe(true);
    expect(view.primary).toEqual({ property: 'state', on: 'ON', off: 'OFF' });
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

  describe('colour lights', () => {
    const xy = {
      type: 'composite',
      name: 'color_xy',
      property: 'color',
      access: RW,
      features: [
        { type: 'numeric', name: 'x', property: 'x', access: RW },
        { type: 'numeric', name: 'y', property: 'y', access: RW },
      ],
    };
    const hs = {
      type: 'composite',
      name: 'color_hs',
      property: 'color',
      access: RW,
      features: [
        { type: 'numeric', name: 'hue', property: 'hue', access: RW },
        {
          type: 'numeric',
          name: 'saturation',
          property: 'saturation',
          access: RW,
        },
      ],
    };
    const numeric = (name: string, extra: Record<string, unknown> = {}) => ({
      type: 'numeric',
      name,
      property: name,
      access: RW,
      value_min: 0,
      value_max: 100,
      ...extra,
    });
    // An RGB+CCT bulb (TS0505B) as zigbee2mqtt describes it: the colour comes
    // after everything else in the light, its effect outside it.
    const rgbBulb = (extra: unknown[] = []) =>
      zigbee([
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
            },
            numeric('brightness', { value_max: 254 }),
            numeric('color_temp', {
              value_min: 153,
              value_max: 500,
              unit: 'mired',
            }),
            xy,
            hs,
          ],
        },
        {
          type: 'enum',
          name: 'effect',
          property: 'effect',
          access: 2,
          values: ['blink', 'colorloop'],
        },
        ...extra,
      ]);

    it('offers the web\'s swatches right after the brightness, and no "x"/"y" readings', () => {
      const view = deviceView({ protocol: 'zigbee', attributes: rgbBulb() });
      expect(view.kind).toBe('light');
      expect(view.controls.map((c) => c.property)).toEqual([
        'brightness',
        'color',
        'color_temp',
        'effect',
      ]);
      expect(view.controls[1]).toEqual({
        property: 'color',
        type: 'color',
        presets: DISPLAY_COLOR_PRESETS,
      });
      // The colour's parts come nested in `color`: alone they read "—".
      expect(view.readings).toEqual([]);
      expect(viewDataKeys(view)).toContain('color');
    });

    it('makes, with every swatch, a command the platform and the edge accept', () => {
      const attributes = rgbBulb();
      const view = deviceView({ protocol: 'zigbee', attributes });
      const control = view.controls.find((c) => c.type === 'color');
      const primary = view.primary;
      if (control?.type !== 'color' || !primary) throw new Error('no colour');
      const adapter = getAdapter('zigbee');
      const actions = adapter.getAvailableActions(attributes);
      for (const hex of control.presets) {
        // What the display sends: the swatch, and the light's "on".
        const command = {
          [control.property]: { hex },
          [primary.property]: primary.on,
        };
        expect(
          commandRefusal({
            mayControl: true,
            mayCritical: false,
            actions: () => actions,
            command,
          }),
        ).toBeNull();
        const { command: normalized } = adapter.normalizeCommand(
          command,
          actions,
        );
        // The bulb's own format (xy first), never the hex as sent.
        const color = normalized.color as Record<string, unknown>;
        expect(Object.keys(color).sort()).toEqual(['x', 'y']);
        expect(typeof color.x).toBe('number');
        expect(typeof color.y).toBe('number');
        expect(adapter.validateCommand(normalized, actions).valid).toBe(true);
      }
    });

    it('offers the same nine colours as the web: six, then three whites', () => {
      expect(DISPLAY_COLOR_PRESETS).toEqual([
        '#FF0018',
        '#FFA52C',
        '#FFFF41',
        '#008018',
        '#0000F9',
        '#86007D',
        '#FFFFFF',
        '#FDF4DC',
        '#F4FDFF',
      ]);
    });

    it('keeps the colour on a light with more controls than fit', () => {
      const many = Array.from({ length: 8 }, (_, i) => numeric(`setting_${i}`));
      const view = deviceView({
        protocol: 'zigbee',
        attributes: rgbBulb(many),
      });
      expect(view.controls).toHaveLength(8);
      expect(view.controls.map((c) => c.property)).toContain('color');
    });

    it('puts the colour first on a light without brightness', () => {
      const bulb = zigbee([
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
            },
            numeric('color_temp', { value_min: 153, value_max: 500 }),
            xy,
          ],
        },
      ]);
      const view = deviceView({ protocol: 'zigbee', attributes: bulb });
      expect(view.controls.map((c) => c.property)).toEqual([
        'color',
        'color_temp',
      ]);
    });

    it("keeps the readings named like a colour's parts on a device without colour", () => {
      const meter = zigbee([
        { type: 'numeric', name: 'x', property: 'x', access: R },
        {
          type: 'numeric',
          name: 'temperature',
          property: 'temperature',
          access: R,
        },
      ]);
      const view = deviceView({ protocol: 'zigbee', attributes: meter });
      expect(view.readings.map((r) => r.property)).toEqual([
        'x',
        'temperature',
      ]);
    });

    it("still leaves other composites out (a siren's warning)", () => {
      const siren = zigbee([
        {
          type: 'composite',
          name: 'warning',
          property: 'warning',
          access: 2,
          features: [
            {
              type: 'enum',
              name: 'mode',
              property: 'mode',
              access: 2,
              values: ['stop', 'burglar'],
            },
            {
              type: 'numeric',
              name: 'duration',
              property: 'duration',
              access: 2,
            },
          ],
        },
      ]);
      const view = deviceView({ protocol: 'zigbee', attributes: siren });
      expect(view.controls.some((c) => c.property === 'warning')).toBe(false);
    });

    it('gives an HA light no colour (its adapter has none)', () => {
      const view = deviceView({
        protocol: 'wifi',
        attributes: haSwitch(false),
        category: 'Lights',
      });
      expect(view.controls.some((c) => c.type === 'color')).toBe(false);
    });
  });
});

describe('deviceImageUrl', () => {
  const z2m = (model: unknown) => ({ definition: { model } });

  it("points a zigbee device at its model's picture, as the web does", () => {
    expect(deviceImageUrl('zigbee', z2m('CK-BL702-AL-01'))).toBe(
      'https://www.zigbee2mqtt.io/images/devices/CK-BL702-AL-01.png',
    );
    // Spaces, slashes and colons become dashes (zigbee2mqtt's file names).
    expect(deviceImageUrl('zigbee', z2m('E1743/E1744 :x'))).toBe(
      'https://www.zigbee2mqtt.io/images/devices/E1743-E1744--x.png',
    );
  });

  it('gives nothing for other protocols, a missing model or one that would leave the path', () => {
    expect(deviceImageUrl('hadiscovery', z2m('X'))).toBeNull();
    expect(deviceImageUrl('zigbee', {})).toBeNull();
    expect(deviceImageUrl('zigbee', null)).toBeNull();
    expect(deviceImageUrl('zigbee', z2m(42))).toBeNull();
    expect(deviceImageUrl('zigbee', z2m(''))).toBeNull();
    for (const bad of ['../../x', 'a?b', 'a#b', 'a%2e', 'x'.repeat(200)]) {
      expect(deviceImageUrl('zigbee', z2m(bad))).toBeNull();
    }
  });
});
