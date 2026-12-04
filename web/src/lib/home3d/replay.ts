import type { DeviceData } from '../../store/useDevicesStore';

/** `GET /homes/:id/layout/replay` (libs/models LayoutReplay). */
export interface LayoutReplay {
  from: string;
  to: string;
  deviceIds: string[];
  events: {
    deviceId: string;
    property: string;
    value: string;
    prev: string | null;
    at: string;
  }[];
  hourly: { deviceId: string; field: string; at: string; value: number }[];
  truncated: boolean;
}

const HOUR_MS = 3_600_000;

/** One property's history: change times (ms) and the value from each on. */
interface Track {
  times: number[];
  values: unknown[];
  /** The value before the first change; `undefined`: not known. */
  before: unknown;
  /** Readings: after the last hour, the live value holds. */
  until?: number;
}

/** A replay indexed for folding it at any time (see `replayData`). */
export interface PreparedReplay {
  from: number;
  to: number;
  deviceIds: string[];
  tracks: Map<string, Map<string, Track>>;
  /** Every time the scene can change (changes, hour ends), sorted. */
  edges: number[];
}

/** Logged booleans are "true"/"false"; every other state is its string. */
const parseState = (value: string): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

function track(
  tracks: Map<string, Map<string, Track>>,
  deviceId: string,
  key: string,
  before: unknown,
): Track {
  let byKey = tracks.get(deviceId);
  if (!byKey) tracks.set(deviceId, (byKey = new Map()));
  let found = byKey.get(key);
  if (!found) byKey.set(key, (found = { times: [], values: [], before }));
  return found;
}

/** Indexes a replay once: folding it is then a search per property. */
export function prepareReplay(replay: LayoutReplay): PreparedReplay {
  const tracks = new Map<string, Map<string, Track>>();
  for (const e of replay.events) {
    const t = track(
      tracks,
      e.deviceId,
      e.property,
      e.prev === null ? undefined : parseState(e.prev),
    );
    t.times.push(Date.parse(e.at));
    t.values.push(parseState(e.value));
  }
  for (const r of replay.hourly) {
    // Before the first hour, its average is the best guess there is.
    const t = track(tracks, r.deviceId, r.field, r.value);
    const start = Date.parse(r.at);
    t.times.push(start);
    t.values.push(r.value);
    t.until = start + HOUR_MS;
  }
  const edges = new Set<number>();
  for (const byKey of tracks.values()) {
    for (const t of byKey.values()) {
      for (const time of t.times) edges.add(time);
      if (t.until !== undefined) edges.add(t.until);
    }
  }
  return {
    from: Date.parse(replay.from),
    to: Date.parse(replay.to),
    deviceIds: replay.deviceIds,
    tracks,
    edges: [...edges].sort((a, b) => a - b),
  };
}

/** The index of the last time ≤ t, or -1. */
function lastAtOrBefore(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/**
 * The device data of the replayed devices at time `t` (ms), over the live
 * data: each changed property takes its value at `t`, everything else stays
 * as it is now (it did not change in the window). The live data is never
 * modified; devices outside the replay keep their live entry.
 */
export function replayData(
  replay: PreparedReplay,
  t: number,
  live: Record<string, DeviceData>,
): Record<string, DeviceData> {
  const out: Record<string, DeviceData> = { ...live };
  for (const deviceId of replay.deviceIds) {
    const byKey = replay.tracks.get(deviceId);
    if (!byKey) continue;
    const now = live[deviceId];
    const data: Record<string, unknown> = { ...now?.data };
    for (const [key, history] of byKey) {
      const i = lastAtOrBefore(history.times, t);
      if (i < 0) {
        if (history.before !== undefined) data[key] = history.before;
      } else if (history.until === undefined || t < history.until) {
        data[key] = history.values[i];
      } else if (!(key in data)) {
        // Past the last hour with no live reading: the last average.
        data[key] = history.values[i];
      }
    }
    out[deviceId] = {
      device_id: deviceId,
      timestamp: new Date(t).toISOString(),
      data,
    };
  }
  return out;
}

/**
 * The moment whose scene `t` shows: the last change or hour end at or
 * before it (the start of the window before any). Folding at it gives the
 * same data as at `t`, and it only moves when the scene does: a player
 * keyed on it redraws on changes, not on every tick.
 */
export function replayFrameTime(replay: PreparedReplay, t: number): number {
  const i = lastAtOrBefore(replay.edges, t);
  return i < 0 ? replay.from : Math.max(replay.edges[i], replay.from);
}

/** Where `t` falls in the window, 0..1. */
export function replayProgress(replay: PreparedReplay, t: number): number {
  const span = replay.to - replay.from;
  if (!Number.isFinite(t)) return 0;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (t - replay.from) / span));
}
