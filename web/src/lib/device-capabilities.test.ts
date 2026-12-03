import { describe, expect, it } from 'vitest';
import { lqiToSignal, rssiToSignal } from './device-capabilities';

describe('lqiToSignal (zigbee link quality 0-255)', () => {
  it.each([
    [200, 'excellent', 4],
    [150, 'excellent', 4],
    [149, 'good', 3],
    [80, 'good', 3],
    [79, 'fair', 2],
    [40, 'fair', 2],
    [39, 'poor', 1],
    [0, 'poor', 1],
  ])('lqi %i → %s (%i bars)', (lqi, level, bars) => {
    expect(lqiToSignal(lqi)).toMatchObject({ level, bars, value: lqi });
  });

  it('reports unknown when the device never sent a value', () => {
    expect(lqiToSignal(undefined)).toMatchObject({ level: 'unknown', bars: 0 });
  });
});

describe('rssiToSignal (wifi dBm, closer to 0 is better)', () => {
  it.each([
    [-50, 'excellent', 4],
    [-60, 'excellent', 4],
    [-65, 'good', 3],
    [-75, 'fair', 2],
    [-90, 'poor', 1],
  ])('rssi %i → %s (%i bars)', (rssi, level, bars) => {
    expect(rssiToSignal(rssi)).toMatchObject({
      level,
      bars,
      value: `${rssi}dBm`,
    });
  });

  it('reports unknown without a reading', () => {
    expect(rssiToSignal(undefined)).toMatchObject({
      level: 'unknown',
      bars: 0,
    });
  });
});
