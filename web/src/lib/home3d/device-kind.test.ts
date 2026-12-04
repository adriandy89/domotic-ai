import { describe, expect, it } from 'vitest';
import type { DeviceExpose } from '../../store/useDevicesStore';
import { bin, haDevice, num, zigbeeDevice } from '../../test/device-fixtures';
import { deviceKind } from './device-kind';

const wrapper = (type: string, features: DeviceExpose[]): DeviceExpose => ({
  type,
  name: type,
  property: '',
  label: type,
  access: 7,
  features,
});
const enumExpose = (name: string, values: string[], access = 7) =>
  ({
    type: 'enum',
    name,
    property: name,
    label: name,
    access,
    values,
  }) as DeviceExpose;
const onOff = () => bin('state', 'ON', 'OFF', 7);

describe('deviceKind', () => {
  it('finds lights, with or without power metering', () => {
    expect(deviceKind(zigbeeDevice('a', [wrapper('light', [onOff()])]))).toBe(
      'light',
    );
    const metered = zigbeeDevice('b', [
      wrapper('light', [onOff()]),
      num('power', 'W'),
    ]);
    expect(deviceKind(metered)).toBe('light');
    expect(deviceKind(haDevice('c', { l1: { p: 'light' } }))).toBe('light');
  });

  it('tells a plug (switch + power) from a wall switch', () => {
    const plug = zigbeeDevice('p', [
      wrapper('switch', [onOff()]),
      num('power', 'W'),
    ]);
    expect(deviceKind(plug)).toBe('plug');
    expect(deviceKind(zigbeeDevice('s', [wrapper('switch', [onOff()])]))).toBe(
      'switch',
    );
    // A plain meter is a plug too.
    expect(deviceKind(zigbeeDevice('m', [num('energy', 'kWh')]))).toBe('plug');
  });

  it('finds smoke and gas detectors before their other readings', () => {
    const smoke = zigbeeDevice('s', [
      bin('smoke', true, false),
      num('temperature', '°C'),
    ]);
    expect(deviceKind(smoke)).toBe('smoke');
    expect(deviceKind(zigbeeDevice('g', [bin('gas', true, false)]))).toBe(
      'smoke',
    );
  });

  it('finds contact sensors, zigbee and HA door classes', () => {
    expect(deviceKind(zigbeeDevice('d', [bin('contact', false, true)]))).toBe(
      'contact',
    );
    const ha = haDevice('w', {
      w: { p: 'binary_sensor', device_class: 'window' },
    });
    expect(deviceKind(ha)).toBe('contact');
  });

  it('finds motion sensors even with illuminance and temperature', () => {
    const motion = zigbeeDevice('m', [
      bin('occupancy', true, false),
      num('illuminance', 'lx'),
      num('temperature', '°C'),
    ]);
    expect(deviceKind(motion)).toBe('motion');
    expect(deviceKind(zigbeeDevice('p', [bin('presence', true, false)]))).toBe(
      'motion',
    );
    const ha = haDevice('h', {
      m: { p: 'binary_sensor', device_class: 'motion' },
    });
    expect(deviceKind(ha)).toBe('motion');
  });

  it('calls a climate device that cools "ac", else a thermostat', () => {
    const trv = zigbeeDevice('t', [
      wrapper('climate', [
        num('current_heating_setpoint', '°C', { access: 7 }),
        enumExpose('system_mode', ['off', 'heat']),
      ]),
    ]);
    expect(deviceKind(trv)).toBe('thermostat');
    const ac = zigbeeDevice('a', [
      wrapper('climate', [enumExpose('system_mode', ['off', 'cool', 'heat'])]),
    ]);
    expect(deviceKind(ac)).toBe('ac');
    expect(deviceKind(haDevice('h', { c: { p: 'climate' } }))).toBe(
      'thermostat',
    );
    const named = haDevice(
      'n',
      { c: { p: 'climate' } },
      { name: 'Aire acondicionado salón' },
    );
    expect(deviceKind(named)).toBe('ac');
  });

  it('puts plain temperature/humidity sensors with thermostats', () => {
    const th = zigbeeDevice('th', [
      num('temperature', '°C'),
      num('humidity', '%'),
    ]);
    expect(deviceKind(th)).toBe('thermostat');
  });

  it('finds media devices', () => {
    const tv = zigbeeDevice('tv', [
      bin('power', true, false, 7),
      num('volume', undefined, { access: 7 }),
      enumExpose('input', ['hdmi1', 'hdmi2']),
    ]);
    expect(deviceKind(tv)).toBe('media');
  });

  it('falls back to other for anything else', () => {
    expect(deviceKind(zigbeeDevice('x', []))).toBe('other');
    expect(deviceKind(zigbeeDevice('y', [num('battery', '%')]))).toBe('other');
    const lock = zigbeeDevice('l', [
      wrapper('lock', [bin('state', 'LOCK', 'UNLOCK', 7)]),
    ]);
    expect(deviceKind(lock)).toBe('other');
  });
});
