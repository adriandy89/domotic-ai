import { describe, expect, it } from 'vitest';
import { markerState, splitPlacement } from './map-markers';
import { bin, haDevice, num, zigbeeDevice } from '../test/device-fixtures';
import type { DeviceExpose } from '../store/useDevicesStore';

const light = (): DeviceExpose => ({
  type: 'light',
  name: 'light',
  property: '',
  label: 'Light',
  access: 7,
  features: [bin('state', 'ON', 'OFF', 7)],
});

describe('markerState', () => {
  it('reports a light switch and no alert', () => {
    const lamp = zigbeeDevice('lamp', [light()]);
    expect(markerState(lamp, { state: 'ON' })).toEqual({
      offline: false,
      lowBattery: false,
      alert: null,
      toggle: true,
      reading: null,
    });
    expect(markerState(lamp, {}).toggle).toBeNull();
  });

  it('has no toggle for a sensor, and its headline reading', () => {
    const thermo = zigbeeDevice('t', [num('temperature', '°C')]);
    const state = markerState(thermo, { temperature: 21.5 });
    expect(state.toggle).toBeUndefined();
    expect(state.reading).toMatchObject({ key: 'temperature', value: 21.5 });
  });

  it('flags smoke, gas and leaks as danger and an open contact as warning', () => {
    const smoke = zigbeeDevice('s', [bin('smoke', true, false)]);
    expect(markerState(smoke, { smoke: true }).alert).toBe('danger');
    expect(markerState(smoke, { smoke: false }).alert).toBeNull();
    const door = zigbeeDevice('d', [bin('contact', false, true)]);
    expect(markerState(door, { contact: false }).alert).toBe('warning');
    expect(markerState(door, { contact: true }).alert).toBeNull();
    const leak = haDevice('l', {
      sink: { p: 'binary_sensor', device_class: 'moisture' },
    });
    expect(markerState(leak, { sink: 'ON' }).alert).toBe('danger');
  });

  it('flags a low or explicitly low battery, ignoring junk', () => {
    const sensor = zigbeeDevice('b', [num('battery', '%')]);
    expect(markerState(sensor, { battery: 12 }).lowBattery).toBe(true);
    expect(markerState(sensor, { battery: 80 }).lowBattery).toBe(false);
    expect(markerState(sensor, { battery_low: true }).lowBattery).toBe(true);
    expect(markerState(sensor, { battery: null }).lowBattery).toBe(false);
    expect(markerState(sensor, { battery: '5' }).lowBattery).toBe(false);
  });

  it('reports offline devices', () => {
    const dev = zigbeeDevice('o', [light()], { online: false });
    expect(markerState(dev, {}).offline).toBe(true);
  });
});

describe('splitPlacement', () => {
  it('splits by show_on_map and sorts by name', () => {
    const a = zigbeeDevice('a', [], { name: 'Zeta', show_on_map: true });
    const b = zigbeeDevice('b', [], { name: 'alfa', show_on_map: true });
    const c = zigbeeDevice('c', [], { name: 'Beta', show_on_map: false });
    const { placed, unplaced } = splitPlacement([a, b, c]);
    expect(placed.map((d) => d.id)).toEqual(['b', 'a']);
    expect(unplaced.map((d) => d.id)).toEqual(['c']);
  });
});
