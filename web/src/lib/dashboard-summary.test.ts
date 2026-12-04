import { describe, expect, it } from 'vitest';
import {
  climateReadings,
  comfortLevel,
  comfortRange,
  greetingPeriod,
  homeSummary,
  lowBatteryDevices,
  recentlyActiveCount,
  securityIssues,
  signalSummary,
} from './dashboard-summary';
import { bin, haDevice, num, zigbeeDevice } from '../test/device-fixtures';
import type { DeviceData } from '../store/useDevicesStore';

const dataOf = (
  entries: Record<string, Record<string, unknown>>,
): Record<string, DeviceData> =>
  Object.fromEntries(
    Object.entries(entries).map(([id, data]) => [
      id,
      { device_id: id, timestamp: '2026-12-04T10:00:00Z', data },
    ]),
  );

describe('greetingPeriod', () => {
  it.each([
    [5, 'morning'],
    [11, 'morning'],
    [12, 'afternoon'],
    [19, 'afternoon'],
    [20, 'evening'],
    [23, 'evening'],
    [0, 'evening'],
    [4, 'evening'],
  ])('%i h → %s', (hour, period) => {
    expect(greetingPeriod(hour)).toBe(period);
  });
});

describe('securityIssues', () => {
  const door = zigbeeDevice('door', [bin('contact', false, true)], {
    name: 'Door',
  });
  const smoke = zigbeeDevice('smoke', [bin('smoke', true, false)], {
    name: 'Smoke',
  });
  const leak = zigbeeDevice('leak', [bin('water_leak', true, false)], {
    name: 'Leak',
  });

  it('lists open contacts, smoke and leaks, most severe first', () => {
    const issues = securityIssues(
      [door, smoke, leak],
      dataOf({
        door: { contact: false },
        smoke: { smoke: true },
        leak: { water_leak: true },
      }),
    );
    expect(issues.map((i) => [i.device.id, i.kind])).toEqual([
      ['smoke', 'smoke'],
      ['leak', 'waterLeak'],
      ['door', 'open'],
    ]);
  });

  it('is empty when everything is closed and quiet', () => {
    expect(
      securityIssues(
        [door, smoke],
        dataOf({ door: { contact: true }, smoke: { smoke: false } }),
      ),
    ).toEqual([]);
  });

  it('ignores devices that have not reported', () => {
    expect(securityIssues([door], {})).toEqual([]);
  });

  it('understands HA door and moisture sensors', () => {
    const balcony = haDevice('balcony', {
      contact: { p: 'binary_sensor', device_class: 'door' },
    });
    const sink = haDevice('sink', {
      leak: { p: 'binary_sensor', device_class: 'moisture' },
    });
    const issues = securityIssues(
      [balcony, sink],
      dataOf({ balcony: { contact: 'ON' }, sink: { leak: 'ON' } }),
    );
    expect(issues.map((i) => [i.device.id, i.kind])).toEqual([
      ['sink', 'waterLeak'],
      ['balcony', 'open'],
    ]);
  });
});

describe('comfortRange / comfortLevel', () => {
  it('uses the home range, parsing decimal strings', () => {
    expect(
      comfortRange({ comfort_min_temp: '20.5', comfort_max_temp: 23 }),
    ).toEqual({ min: 20.5, max: 23 });
  });

  it('falls back to 19–24 °C when unset or invalid', () => {
    expect(comfortRange(undefined)).toEqual({ min: 19, max: 24 });
    expect(
      comfortRange({ comfort_min_temp: null, comfort_max_temp: 'x' }),
    ).toEqual({ min: 19, max: 24 });
  });

  it('keeps a real 0 °C bound', () => {
    expect(comfortRange({ comfort_min_temp: 0, comfort_max_temp: 5 })).toEqual({
      min: 0,
      max: 5,
    });
  });

  it('falls back when the range is inverted', () => {
    expect(
      comfortRange({ comfort_min_temp: 25, comfort_max_temp: 20 }),
    ).toEqual({ min: 19, max: 24 });
  });

  it('classifies a temperature against the range', () => {
    const range = { min: 19, max: 24 };
    expect(comfortLevel(18.9, range)).toBe('cold');
    expect(comfortLevel(19, range)).toBe('comfortable');
    expect(comfortLevel(24, range)).toBe('comfortable');
    expect(comfortLevel(24.1, range)).toBe('warm');
  });
});

describe('climateReadings', () => {
  it('reads temperature and humidity with the home comfort level, by name', () => {
    const a = zigbeeDevice('a', [num('temperature'), num('humidity')], {
      name: 'Salón',
      home_id: 'h1',
    });
    const b = zigbeeDevice('b', [num('temperature')], {
      name: 'Cocina',
      home_id: 'h2',
    });
    const readings = climateReadings(
      [a, b],
      dataOf({
        a: { temperature: 21.5, humidity: 50 },
        b: { temperature: 26 },
      }),
      { h2: { comfort_min_temp: 18, comfort_max_temp: 25 } },
    );
    expect(readings).toEqual([
      expect.objectContaining({
        device: b,
        temperature: 26,
        humidity: null,
        comfort: 'warm',
      }),
      expect.objectContaining({
        device: a,
        temperature: 21.5,
        humidity: 50,
        comfort: 'comfortable',
      }),
    ]);
  });

  it('skips non-numeric temperatures', () => {
    const a = zigbeeDevice('a', [num('temperature')]);
    expect(
      climateReadings([a], dataOf({ a: { temperature: 'n/a' } }), {}),
    ).toEqual([]);
  });
});

describe('lowBatteryDevices', () => {
  it('lists devices under the threshold, emptiest first', () => {
    const devices = ['a', 'b', 'c'].map((id) =>
      zigbeeDevice(id, [num('battery')]),
    );
    const result = lowBatteryDevices(
      devices,
      dataOf({ a: { battery: 15 }, b: { battery: 5 }, c: { battery: 80 } }),
    );
    expect(result.map((r) => [r.device.id, r.battery])).toEqual([
      ['b', 5],
      ['a', 15],
    ]);
  });
});

describe('signalSummary', () => {
  it('counts levels across protocols and lists the poor ones', () => {
    const zA = zigbeeDevice('a', []);
    const zB = zigbeeDevice('b', []);
    const wifi = haDevice('w', {});
    const silent = zigbeeDevice('s', []);
    const summary = signalSummary(
      [zA, zB, wifi, silent],
      dataOf({
        a: { linkquality: 200 },
        b: { linkquality: 20 },
        w: { wifi_rssi: -90 },
      }),
    );
    expect(summary.counts).toEqual({
      excellent: 1,
      good: 0,
      fair: 0,
      poor: 2,
      unknown: 1,
    });
    expect(summary.weak.map((w) => w.device.id)).toEqual(['b', 'w']);
  });
});

describe('recentlyActiveCount', () => {
  it('counts devices that reported within the window', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    const data: Record<string, DeviceData> = {
      a: { device_id: 'a', timestamp: '2026-12-04T09:58:00Z', data: {} },
      b: { device_id: 'b', timestamp: '2026-12-04T09:40:00Z', data: {} },
      c: { device_id: 'c', timestamp: '', data: {} },
      d: { device_id: 'd', timestamp: 'garbage', data: {} },
    };
    expect(recentlyActiveCount(data, now)).toBe(1);
    expect(recentlyActiveCount(data, now, 30 * 60_000)).toBe(2);
  });
});

describe('homeSummary', () => {
  it('counts devices online and alerts, and averages temperatures', () => {
    const door = zigbeeDevice('door', [bin('contact', false, true)]);
    const t1 = zigbeeDevice('t1', [num('temperature', '°C')]);
    const t2 = zigbeeDevice('t2', [num('temperature', '°C')], {
      online: false,
    });
    expect(
      homeSummary(
        [door, t1, t2],
        dataOf({
          door: { contact: false },
          t1: { temperature: 20 },
          t2: { temperature: 23 },
        }),
      ),
    ).toEqual({ total: 3, online: 2, alerts: 1, temperature: 21.5 });
  });

  it('has no temperature without readings', () => {
    expect(homeSummary([], {})).toEqual({
      total: 0,
      online: 0,
      alerts: 0,
      temperature: null,
    });
  });
});
