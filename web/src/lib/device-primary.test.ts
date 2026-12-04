import { describe, expect, it } from 'vitest';
import {
  binaryState,
  getKeyReadings,
  getPrimaryToggle,
} from './device-primary';
import { bin, haDevice, num, zigbeeDevice } from '../test/device-fixtures';
import type { DeviceExpose } from '../store/useDevicesStore';

const light = (features = [bin('state', 'ON', 'OFF', 7)]) => ({
  type: 'light',
  name: 'light',
  property: '',
  label: 'Light',
  access: 7,
  features,
});

describe('getPrimaryToggle', () => {
  it('finds the state switch nested in a zigbee light', () => {
    const device = zigbeeDevice('d1', [light(), num('linkquality')]);
    expect(getPrimaryToggle(device, { state: 'ON' })).toEqual({
      property: 'state',
      valueOn: 'ON',
      valueOff: 'OFF',
      isOn: true,
    });
    expect(getPrimaryToggle(device, { state: 'OFF' })?.isOn).toBe(false);
  });

  it('reports an unknown state as null', () => {
    const device = zigbeeDevice('d1', [light()]);
    expect(getPrimaryToggle(device, {})?.isOn).toBeNull();
    // Neither its on nor its off payload: unknown too, not "off".
    expect(getPrimaryToggle(device, { state: 'on' })?.isOn).toBeNull();
  });

  it('returns null when the state is nested under a wrapper property', () => {
    // It is read from `light_l1.state` but would be written as `state`.
    const device = zigbeeDevice('d1', [{ ...light(), property: 'light_l1' }]);
    expect(getPrimaryToggle(device, { light_l1: { state: 'ON' } })).toBeNull();
  });

  it('ignores settable binaries that are not the main state (child lock…)', () => {
    const device = zigbeeDevice('d1', [bin('child_lock', 'LOCK', 'UNLOCK', 7)]);
    expect(getPrimaryToggle(device, {})).toBeNull();
  });

  it('returns null for a multi-gang switch (ambiguous)', () => {
    const device = zigbeeDevice('d1', [
      bin('state', 'ON', 'OFF', 7),
      { ...bin('state', 'ON', 'OFF', 7), property: 'state_l2' },
    ]);
    expect(getPrimaryToggle(device, {})).toBeNull();
  });

  it('never offers a lock as a quick toggle', () => {
    const device = zigbeeDevice('d1', [
      {
        type: 'lock',
        name: 'lock',
        property: '',
        label: 'Lock',
        access: 7,
        features: [bin('state', 'LOCK', 'UNLOCK', 7)],
      },
    ]);
    expect(getPrimaryToggle(device, { state: 'LOCK' })).toBeNull();
  });

  it('ignores read-only binaries', () => {
    const device = zigbeeDevice('d1', [bin('state', 'ON', 'OFF', 1)]);
    expect(getPrimaryToggle(device, {})).toBeNull();
  });

  it('uses an HA-discovery switch regardless of its object id', () => {
    const device = haDevice('d2', { relay: { p: 'switch' } });
    expect(getPrimaryToggle(device, { relay: 'ON' })).toEqual({
      property: 'relay',
      valueOn: 'ON',
      valueOff: 'OFF',
      isOn: true,
    });
  });

  it('skips an HA lock', () => {
    const device = haDevice('d2', { door: { p: 'lock' } });
    expect(getPrimaryToggle(device, {})).toBeNull();
  });

  it.each([
    ['ON/OFF payloads', { front: { p: 'lock', pl_on: 'ON', pl_off: 'OFF' } }],
    ['boolean payloads', { entry: { p: 'lock', pl_on: true, pl_off: false } }],
    ['lowercase payloads', { entry: { p: 'lock', pl_on: 'lock' } }],
  ])('never offers an HA lock with %s', (_, cmps) => {
    expect(getPrimaryToggle(haDevice('d2', cmps), {})).toBeNull();
  });

  it.each([
    'siren',
    'alarm',
    'garage_door',
    'gate',
    'arm_away',
    'alarma',
    'Sirène',
    'Portón',
    'cerradura',
  ])('never offers an HA relay named %s', (objectId) => {
    const device = haDevice('d2', { [objectId]: { p: 'switch' } });
    expect(getPrimaryToggle(device, {})).toBeNull();
  });

  it('checks the component label too, and only whole short words', () => {
    const labelled = haDevice('d2', {
      relay: { p: 'switch', name: 'Front door' },
    });
    expect(getPrimaryToggle(labelled, {})).toBeNull();
    const outdoor = haDevice('d2', { outdoor_light: { p: 'light' } });
    expect(getPrimaryToggle(outdoor, {})?.property).toBe('outdoor_light');
  });

  describe("judges a generic relay by the device's own words", () => {
    const relay = {
      type: 'switch',
      name: 'switch',
      property: '',
      label: 'Switch',
      access: 7,
      features: [bin('state', 'ON', 'OFF', 7)],
    };

    it.each([
      ['its name', { name: 'Puerta garaje' }],
      ['its name (en)', { name: 'Water valve' }],
      ['its description', { name: 'Relé 1', description: 'Abre el portón' }],
      ['its category', { name: 'Relé 1', category: 'gate' }],
    ])('refuses a zigbee relay named by %s', (_, extra) => {
      const device = zigbeeDevice('d1', [relay], extra);
      expect(getPrimaryToggle(device, { state: 'OFF' })).toBeNull();
    });

    it('refuses a relay whose model is a garage opener', () => {
      const device = zigbeeDevice('d1', [bin('state', 'ON', 'OFF', 7)]);
      const definition = device.attributes.definition!;
      device.attributes.definition = {
        ...definition,
        description: 'Garage door opener',
      };
      expect(getPrimaryToggle(device, {})).toBeNull();
    });

    it('refuses an HA switch on a device named for a gate', () => {
      const device = haDevice(
        'd2',
        { relay: { p: 'switch' } },
        {
          name: 'Portail entrée',
        },
      );
      expect(getPrimaryToggle(device, {})).toBeNull();
    });

    it('keeps the toggle of a light, whatever the room is called', () => {
      const zigbee = zigbeeDevice('d1', [light()], { name: 'Luz garaje' });
      expect(getPrimaryToggle(zigbee, {})?.property).toBe('state');
      const ha = haDevice(
        'd2',
        { lamp: { p: 'light' } },
        {
          name: 'Garage light',
        },
      );
      expect(getPrimaryToggle(ha, {})?.property).toBe('lamp');
    });

    it('keeps the toggle of an ordinary plug', () => {
      const device = zigbeeDevice('d1', [relay], { name: 'Enchufe salón' });
      expect(getPrimaryToggle(device, {})?.property).toBe('state');
    });
  });

  it('never offers the state of a zigbee lock, whatever its values', () => {
    const device = zigbeeDevice('d1', [
      {
        type: 'lock',
        name: 'door_lock',
        property: '',
        label: 'Door lock',
        access: 7,
        features: [bin('state', 'ON', 'OFF', 7)],
      },
    ]);
    expect(getPrimaryToggle(device, { state: 'ON' })).toBeNull();
  });

  it('tolerates a malformed expose without a name', () => {
    const nameless = { ...bin('state', 'ON', 'OFF', 7), name: undefined };
    const device = zigbeeDevice('d1', [
      nameless as unknown as DeviceExpose,
      bin('state', 'ON', 'OFF', 7),
    ]);
    expect(() => getPrimaryToggle(device, { state: 'ON' })).not.toThrow();
  });
});

describe('getKeyReadings', () => {
  it('orders temperature before humidity and skips diagnostics', () => {
    const device = zigbeeDevice('d1', [
      num('humidity', '%'),
      num('temperature', '°C'),
      num('battery', '%'),
      num('linkquality'),
    ]);
    const readings = getKeyReadings(device, {
      humidity: 52,
      temperature: 21.6,
      battery: 80,
      linkquality: 100,
    });
    expect(readings.map((r) => r.key)).toEqual(['temperature', 'humidity']);
    expect(readings[0]).toMatchObject({
      kind: 'numeric',
      value: 21.6,
      unit: '°C',
    });
  });

  it('skips readings without a value', () => {
    const device = zigbeeDevice('d1', [num('temperature', '°C')]);
    expect(getKeyReadings(device, {})).toEqual([]);
  });

  it('follows the expose semantics for a contact (value_on=false means open)', () => {
    const device = zigbeeDevice('d1', [bin('contact', false, true)]);
    expect(getKeyReadings(device, { contact: false })[0]).toMatchObject({
      kind: 'binary',
      key: 'contact',
      active: true,
    });
    expect(getKeyReadings(device, { contact: true })[0]).toMatchObject({
      active: false,
    });
  });

  it('matches HA sensors by device class', () => {
    const device = haDevice('d2', {
      t: {
        p: 'sensor',
        device_class: 'temperature',
        unit_of_measurement: '°C',
      },
    });
    expect(getKeyReadings(device, { t: '21.5' })).toEqual([]);
    expect(getKeyReadings(device, { t: 21.5 })[0]).toMatchObject({
      key: 'temperature',
      value: 21.5,
    });
  });

  it('reads HA door, motion and moisture classes as contact, occupancy, leak', () => {
    const device = haDevice('d2', {
      sink: { p: 'binary_sensor', device_class: 'moisture' },
      hall: { p: 'binary_sensor', device_class: 'motion' },
      balcony: { p: 'binary_sensor', device_class: 'door' },
    });
    const on = { balcony: 'ON', hall: 'ON', sink: 'ON' };
    expect(getKeyReadings(device, on)).toEqual([
      { kind: 'binary', key: 'contact', property: 'balcony', active: true },
      { kind: 'binary', key: 'occupancy', property: 'hall', active: true },
      { kind: 'binary', key: 'water_leak', property: 'sink', active: true },
    ]);
    const off = { balcony: 'OFF', hall: 'OFF', sink: 'OFF' };
    expect(
      getKeyReadings(device, off).map((r) => r.kind === 'binary' && r.active),
    ).toEqual([false, false, false]);
  });

  it('limits the number of readings', () => {
    const device = zigbeeDevice('d1', [
      num('temperature'),
      num('humidity'),
      num('pressure'),
    ]);
    expect(
      getKeyReadings(device, { temperature: 1, humidity: 2, pressure: 3 }, 2),
    ).toHaveLength(2);
  });
});

describe('binaryState', () => {
  it('follows the declared payloads', () => {
    const contact = bin('contact', false, true);
    expect(binaryState(contact, false)).toBe(true);
    expect(binaryState(contact, true)).toBe(false);
    expect(binaryState(contact, 'OPEN')).toBeNull();
  });

  it('accepts true/ON and false/OFF when payloads are not declared', () => {
    const plain = {
      ...bin('state', 'x', 'y'),
      value_on: undefined,
      value_off: undefined,
    };
    expect(binaryState(plain, true)).toBe(true);
    expect(binaryState(plain, 'ON')).toBe(true);
    expect(binaryState(plain, false)).toBe(false);
    expect(binaryState(plain, 'OFF')).toBe(false);
    expect(binaryState(plain, undefined)).toBeNull();
    expect(binaryState(plain, null)).toBeNull();
  });
});
