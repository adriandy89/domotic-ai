import { describe, expect, it } from 'vitest';
import { getKeyReadings, getPrimaryToggle } from './device-primary';
import { bin, haDevice, num, zigbeeDevice } from '../test/device-fixtures';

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
  });

  it('reads the value nested under a composite property', () => {
    const device = zigbeeDevice('d1', [{ ...light(), property: 'light_l1' }]);
    expect(getPrimaryToggle(device, { light_l1: { state: 'ON' } })?.isOn).toBe(
      true,
    );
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
