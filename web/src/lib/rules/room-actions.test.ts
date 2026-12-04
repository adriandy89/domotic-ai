import { describe, expect, it } from 'vitest';
import type { DeviceExpose } from '../../store/useDevicesStore';
import { bin, num, zigbeeDevice } from '../../test/device-fixtures';
import { roomActionResults } from './room-actions';

const composite = (type: string, features: DeviceExpose[]): DeviceExpose =>
  ({
    type,
    name: type,
    property: '',
    label: type,
    access: 7,
    features,
  }) as DeviceExpose;

const LIGHT = zigbeeDevice('l1', [
  composite('light', [bin('state', 'ON', 'OFF', 7)]),
]);
const PLUG = zigbeeDevice('p1', [
  composite('switch', [bin('state', 'ON', 'OFF', 7)]),
  num('power', 'W'),
]);
const LOCK = zigbeeDevice('k1', [
  composite('lock', [bin('state', 'LOCK', 'UNLOCK', 7)]),
]);
const COVER = zigbeeDevice('c1', [
  composite('cover', [
    {
      type: 'enum',
      name: 'state',
      property: 'state',
      label: 'state',
      access: 3,
      values: ['OPEN', 'CLOSE', 'STOP'],
    } as DeviceExpose,
  ]),
]);
const SENSOR = zigbeeDevice('s1', [num('temperature', '°C')]);
const ROOM = [LIGHT, PLUG, LOCK, COVER, SENSOR];

const command = (device_id: string, attribute: string, value: unknown) => ({
  device_id,
  event: '',
  type: 'COMMAND',
  attribute,
  data: { value },
  channel: [],
});

describe('roomActionResults', () => {
  it('turns the lights on or off', () => {
    expect(roomActionResults(ROOM, 'lightsOn')).toEqual([
      command('l1', 'state', 'ON'),
    ]);
    expect(roomActionResults(ROOM, 'lightsOff')).toEqual([
      command('l1', 'state', 'OFF'),
    ]);
  });

  it('turns everything off, never a lock, an alarm or a valve', () => {
    expect(roomActionResults(ROOM, 'allOff')).toEqual([
      command('l1', 'state', 'OFF'),
      command('p1', 'state', 'OFF'),
    ]);
  });

  it('opens and closes the covers with their own values', () => {
    expect(roomActionResults(ROOM, 'coversOpen')).toEqual([
      command('c1', 'state', 'OPEN'),
    ]);
    const lower = zigbeeDevice('c2', [
      composite('cover', [
        {
          type: 'enum',
          name: 'state',
          property: 'state',
          label: 'state',
          access: 3,
          values: ['open', 'close'],
        } as DeviceExpose,
      ]),
    ]);
    expect(roomActionResults([lower], 'coversClose')).toEqual([
      command('c2', 'state', 'close'),
    ]);
  });

  it('gives nothing when no device of the room fits', () => {
    expect(roomActionResults([SENSOR, LOCK], 'lightsOn')).toEqual([]);
    expect(roomActionResults([SENSOR], 'coversOpen')).toEqual([]);
  });
});
