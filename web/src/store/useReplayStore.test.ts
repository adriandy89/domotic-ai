import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutReplay } from '../lib/home3d/replay';

const get = vi.fn();
vi.mock('../lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a) },
}));

const { useReplayStore } = await import('./useReplayStore');

const REPLAY: LayoutReplay = {
  from: '2026-12-04T00:00:00.000Z',
  to: '2026-12-05T00:00:00.000Z',
  deviceIds: ['d1'],
  events: [],
  hourly: [],
  truncated: true,
};
const FROM = Date.parse(REPLAY.from);
const TO = Date.parse(REPLAY.to);

/** A request still in flight, settled by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const store = () => useReplayStore.getState();

describe('useReplayStore', () => {
  beforeEach(() => {
    get.mockReset();
    store().close();
  });

  it('loads the last day of a home and starts at its beginning, paused', async () => {
    get.mockResolvedValue({ data: REPLAY });
    await store().open('h 1');
    expect(get).toHaveBeenCalledWith('/homes/h%201/layout/replay', {
      params: { hours: 24 },
    });
    expect(store()).toMatchObject({
      homeId: 'h 1',
      status: 'ready',
      time: FROM,
      playing: false,
      truncated: true,
    });
    expect(store().replay?.deviceIds).toEqual(['d1']);
  });

  it('drops an answer that comes after the replay was closed or moved on', async () => {
    const first = deferred<{ data: LayoutReplay }>();
    get.mockReturnValueOnce(first.promise);
    const opening = store().open('h1');
    store().close();
    first.resolve({ data: REPLAY });
    await opening;
    expect(store()).toMatchObject({ homeId: null, status: 'idle' });
  });

  it('says when the replay could not be loaded', async () => {
    get.mockRejectedValue(new Error('down'));
    await store().open('h1');
    expect(store()).toMatchObject({ homeId: 'h1', status: 'error' });
  });

  it('plays at its speed and stops at the end', async () => {
    get.mockResolvedValue({ data: REPLAY });
    await store().open('h1');
    store().setSpeed(600);
    store().play();
    store().advance(1_000);
    expect(store().time).toBe(FROM + 600_000);
    store().advance(10 ** 9);
    expect(store()).toMatchObject({ time: TO, playing: false });
    // Playing again from the end starts over.
    store().play();
    expect(store()).toMatchObject({ time: FROM, playing: true });
  });

  it('seeks within the window only', async () => {
    get.mockResolvedValue({ data: REPLAY });
    await store().open('h1');
    store().seek(TO + 5);
    expect(store().time).toBe(TO);
    store().seek(FROM - 5);
    expect(store().time).toBe(FROM);
  });
});
