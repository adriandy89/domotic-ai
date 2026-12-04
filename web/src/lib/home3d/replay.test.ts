import { describe, expect, it } from 'vitest';
import type { DeviceData } from '../../store/useDevicesStore';
import {
  prepareReplay,
  replayData,
  replayFrameTime,
  replayProgress,
  type LayoutReplay,
} from './replay';

const LAMP = 'lamp';
const DOOR = 'door';
const SENSOR = 'sensor';
const OTHER = 'other';
const at = (hh: number, mm = 0) =>
  `2026-12-04T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000Z`;
const ms = (hh: number, mm = 0) => Date.parse(at(hh, mm));

const replay: LayoutReplay = {
  from: at(0),
  to: at(12),
  deviceIds: [LAMP, DOOR, SENSOR],
  events: [
    { deviceId: LAMP, property: 'state', value: 'ON', prev: 'OFF', at: at(2) },
    {
      deviceId: DOOR,
      property: 'contact',
      value: 'false',
      prev: 'true',
      at: at(3),
    },
    { deviceId: LAMP, property: 'state', value: 'OFF', prev: 'ON', at: at(5) },
    {
      deviceId: DOOR,
      property: 'contact',
      value: 'true',
      prev: 'false',
      at: at(6),
    },
  ],
  hourly: [
    { deviceId: SENSOR, field: 'temperature', at: at(1), value: 19 },
    { deviceId: SENSOR, field: 'temperature', at: at(4), value: 22.5 },
  ],
  truncated: false,
};

const live: Record<string, DeviceData> = {
  [LAMP]: {
    device_id: LAMP,
    timestamp: at(12),
    data: { state: 'OFF', brightness: 200, linkquality: 90 },
  },
  [DOOR]: { device_id: DOOR, timestamp: at(12), data: { contact: true } },
  [SENSOR]: {
    device_id: SENSOR,
    timestamp: at(12),
    data: { temperature: 23.1, humidity: 40 },
  },
  [OTHER]: { device_id: OTHER, timestamp: at(12), data: { state: 'ON' } },
};

const fold = (t: number) => replayData(prepareReplay(replay), t, live);

describe('replayData', () => {
  it('starts from the state before the first change of each property', () => {
    const data = fold(ms(1));
    expect(data[LAMP]?.data.state).toBe('OFF');
    // Logged booleans come back as booleans.
    expect(data[DOOR]?.data.contact).toBe(true);
  });

  it('applies every change up to the moment shown', () => {
    expect(fold(ms(2))[LAMP]?.data.state).toBe('ON');
    expect(fold(ms(3, 30))[DOOR]?.data.contact).toBe(false);
    expect(fold(ms(5))[LAMP]?.data.state).toBe('OFF');
    expect(fold(ms(7))[DOOR]?.data.contact).toBe(true);
  });

  it('shows the hourly average of the hour, the first one before it', () => {
    expect(fold(ms(0, 30))[SENSOR]?.data.temperature).toBe(19);
    expect(fold(ms(1, 59))[SENSOR]?.data.temperature).toBe(19);
    expect(fold(ms(4, 10))[SENSOR]?.data.temperature).toBe(22.5);
    // Past the last aggregated hour: the live reading.
    expect(fold(ms(11))[SENSOR]?.data.temperature).toBe(23.1);
  });

  it('keeps what never changed as it is now', () => {
    const data = fold(ms(3));
    expect(data[LAMP]?.data.brightness).toBe(200);
    expect(data[LAMP]?.data.linkquality).toBe(90);
    expect(data[SENSOR]?.data.humidity).toBe(40);
  });

  it('leaves devices outside the replay as they are, and never edits the live data', () => {
    const before = JSON.stringify(live);
    const data = fold(ms(3));
    expect(data[OTHER]).toBe(live[OTHER]);
    expect(JSON.stringify(live)).toBe(before);
  });

  it('gives a device with no live data the replayed state only', () => {
    const data = replayData(prepareReplay(replay), ms(3), {});
    expect(data[LAMP]?.data).toEqual({ state: 'ON' });
    expect(data[SENSOR]?.data).toEqual({ temperature: 19 });
  });

  it('knows nothing before a first change with no state before it', () => {
    const r: LayoutReplay = {
      ...replay,
      events: [
        {
          deviceId: LAMP,
          property: 'state',
          value: 'ON',
          prev: null,
          at: at(2),
        },
      ],
    };
    const prepared = prepareReplay(r);
    expect(replayData(prepared, ms(1), {})[LAMP]?.data.state).toBeUndefined();
    expect(replayData(prepared, ms(2), {})[LAMP]?.data.state).toBe('ON');
  });
});

describe('replayFrameTime', () => {
  const prepared = prepareReplay(replay);

  it('is the start of the window before anything changes', () => {
    expect(replayFrameTime(prepared, ms(0, 30))).toBe(ms(0));
  });

  it('is the last change or hour edge at or before the moment', () => {
    expect(replayFrameTime(prepared, ms(1, 30))).toBe(ms(1));
    expect(replayFrameTime(prepared, ms(2))).toBe(ms(2));
    expect(replayFrameTime(prepared, ms(2, 59))).toBe(ms(2));
    // The 01:00 reading holds until 02:00, the 04:00 one until 05:00.
    expect(replayFrameTime(prepared, ms(4, 30))).toBe(ms(4));
    expect(replayFrameTime(prepared, ms(11))).toBe(ms(6));
  });

  it('gives the same scene as the moment itself, so a tick that changes nothing redraws nothing', () => {
    for (let t = ms(0); t <= ms(12); t += 7 * 60_000) {
      const frame = replayFrameTime(prepared, t);
      expect(frame).toBeLessThanOrEqual(t);
      const a = replayData(prepared, t, live);
      const b = replayData(prepared, frame, live);
      for (const id of [LAMP, DOOR, SENSOR, OTHER]) {
        expect(b[id].data).toEqual(a[id].data);
      }
    }
  });
});

describe('replayProgress', () => {
  it('maps a time to 0..1 of the window, clamped', () => {
    const p = prepareReplay(replay);
    expect(replayProgress(p, ms(0))).toBe(0);
    expect(replayProgress(p, ms(6))).toBe(0.5);
    expect(replayProgress(p, ms(13))).toBe(1);
    expect(replayProgress(p, ms(0) - 3_600_000)).toBe(0);
    expect(replayProgress(p, Number.NaN)).toBe(0);
  });
});
