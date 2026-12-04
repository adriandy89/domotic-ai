import { describe, expect, it } from 'vitest';
import type { Device, DeviceExpose } from '../../store/useDevicesStore';
import type { DevicePlacement } from '../../vendor/home-layout';
import { bin, num, zigbeeDevice } from '../../test/device-fixtures';
import { DEFAULT_LIGHT_COLOR, brightestLights, lightState } from './lights';

const lightExpose = (): DeviceExpose => ({
  type: 'light',
  name: 'light',
  property: '',
  label: 'Light',
  access: 7,
  features: [
    bin('state', 'ON', 'OFF', 7),
    num('brightness', undefined, { access: 7 }),
  ],
});
const lamp = (id: string) => zigbeeDevice(id, [lightExpose()]);
const place = (deviceId: string): DevicePlacement => ({
  deviceId,
  levelId: 'l0',
  position: [0, 2.5, 0],
  mount: 'ceiling',
  rotation: 0,
});

describe('lightState', () => {
  it('is null for a device that is not a light', () => {
    const sensor = zigbeeDevice('t', [num('temperature', '°C')]);
    expect(lightState(sensor, { temperature: 20 })).toBeNull();
  });

  it('reads on/off and brightness (0–254) as intensity 0–1', () => {
    expect(lightState(lamp('a'), { state: 'ON', brightness: 127 })).toEqual({
      on: true,
      intensity: 0.5,
      color: DEFAULT_LIGHT_COLOR,
    });
    expect(lightState(lamp('a'), { state: 'OFF', brightness: 254 })?.on).toBe(
      false,
    );
    // No brightness reported: full.
    expect(lightState(lamp('a'), { state: 'ON' })?.intensity).toBe(1);
    // Junk brightness: full, never NaN.
    expect(
      lightState(lamp('a'), { state: 'ON', brightness: 'x' })?.intensity,
    ).toBe(1);
    expect(
      lightState(lamp('a'), { state: 'ON', brightness: 999 })?.intensity,
    ).toBe(1);
  });

  it('reads the colour: hex, then rgb, then colour temperature', () => {
    expect(
      lightState(lamp('a'), { state: 'ON', color: { hex: '#FF0000' } })?.color,
    ).toBe('#ff0000');
    expect(
      lightState(lamp('a'), { state: 'ON', color: { r: 0, g: 128, b: 255 } })
        ?.color,
    ).toBe('#0080ff');
    const cool = lightState(lamp('a'), { state: 'ON', color_temp: 153 })?.color;
    const warm = lightState(lamp('a'), { state: 'ON', color_temp: 500 })?.color;
    expect(cool).not.toBe(warm);
    // Not a colour: the default.
    expect(
      lightState(lamp('a'), { state: 'ON', color: { hex: 'red;}' } })?.color,
    ).toBe(DEFAULT_LIGHT_COLOR);
  });
});

describe('brightestLights', () => {
  it('returns at most `max` lit lights, brightest first', () => {
    const devices: Record<string, Device> = {};
    const data: Record<string, { data: Record<string, unknown> }> = {};
    const placements: DevicePlacement[] = [];
    for (let i = 0; i < 12; i++) {
      const id = `d${String(i).padStart(2, '0')}`;
      devices[id] = lamp(id);
      placements.push(place(id));
      // d10 and d11 are off; the rest on with growing brightness.
      data[id] = {
        data: { state: i >= 10 ? 'OFF' : 'ON', brightness: 20 * (i + 1) },
      };
    }
    const lit = brightestLights(placements, devices, data, 8);
    expect(lit).toHaveLength(8);
    expect(lit.map((l) => l.deviceId)).toEqual([
      'd09',
      'd08',
      'd07',
      'd06',
      'd05',
      'd04',
      'd03',
      'd02',
    ]);
  });

  it('skips placements of unknown devices and lights with no data', () => {
    const devices = { a: lamp('a') };
    const lit = brightestLights([place('a'), place('ghost')], devices, {}, 8);
    expect(lit).toEqual([]);
  });

  it('breaks ties by device id, so the choice is stable', () => {
    const devices = { b: lamp('b'), a: lamp('a') };
    const data = { a: { data: { state: 'ON' } }, b: { data: { state: 'ON' } } };
    const lit = brightestLights([place('b'), place('a')], devices, data, 1);
    expect(lit.map((l) => l.deviceId)).toEqual(['a']);
  });
});
