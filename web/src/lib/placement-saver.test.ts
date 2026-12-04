import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPlacementSaver,
  placementEcho,
  type Placement,
} from './placement-saver';

const at = (x: number, y = 50, show_on_map = true): Placement => ({
  show_on_map,
  x,
  y,
});

const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
};

/** A fake store and API whose requests settle when the test says so. */
function setup(initial: Record<string, Placement> = { a: at(0) }) {
  const store = new Map(Object.entries(initial));
  const calls: {
    id: string;
    body: Placement;
    ok: (echo?: Partial<Placement>) => Promise<void>;
    refuse: () => Promise<void>;
    fail: () => Promise<void>;
  }[] = [];
  const failures = vi.fn();
  const history = vi.fn();
  const saver = createPlacementSaver({
    read: (id) => store.get(id),
    write: (id, p) => store.set(id, { ...store.get(id)!, ...p }),
    request: (id, body) =>
      new Promise((resolve, reject) => {
        calls.push({
          id,
          body,
          // Settle, then let the promise chain run (no timers fire).
          ok: (echo = body) => (resolve(echo), settle()),
          refuse: () => (resolve(null), settle()),
          fail: () => (reject(new Error('network')), settle()),
        });
      }),
    onFailure: failures,
    onHistoryChange: history,
  });
  return { store, calls, failures, history, saver };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createPlacementSaver', () => {
  it('shows a change at once and keeps it when the API accepts it', async () => {
    const { store, calls, saver, failures } = setup();
    saver.change('a', at(10));
    expect(store.get('a')).toEqual(at(10));
    expect(calls.map((c) => c.body)).toEqual([at(10)]);
    await calls[0].ok();
    expect(store.get('a')).toEqual(at(10));
    expect(failures).not.toHaveBeenCalled();
  });

  it('applies only the placement the server echoes back', async () => {
    const { store, calls, saver } = setup();
    saver.change('a', at(10));
    await calls[0].ok({ x: 10.5 });
    expect(store.get('a')).toEqual(at(10.5));
  });

  it.each(['refuse', 'fail'] as const)(
    'rolls back and reports when the API %ss',
    async (outcome) => {
      const { store, calls, saver, failures } = setup();
      saver.change('a', at(10));
      await calls[0][outcome]();
      expect(store.get('a')).toEqual(at(0));
      expect(failures).toHaveBeenCalledTimes(1);
    },
  );

  it('ignores unknown devices', () => {
    const { calls, saver } = setup();
    saver.change('constructor', at(10));
    expect(calls).toEqual([]);
  });

  describe('overlapping saves of one device', () => {
    it('rolls back to what the server holds when both fail', async () => {
      const { store, calls, saver } = setup();
      saver.change('a', at(10));
      saver.change('a', at(20));
      await calls[0].fail();
      expect(store.get('a')).toEqual(at(20)); // the newer one is still out
      await calls[1].fail();
      expect(store.get('a')).toEqual(at(0)); // not 10: that was never saved
    });

    it('settles on the older save when only it succeeded, in any order', async () => {
      const first = setup();
      first.saver.change('a', at(10));
      first.saver.change('a', at(20));
      await first.calls[1].fail();
      await first.calls[0].ok();
      expect(first.store.get('a')).toEqual(at(10));

      const second = setup();
      second.saver.change('a', at(10));
      second.saver.change('a', at(20));
      await second.calls[0].ok();
      await second.calls[1].fail();
      expect(second.store.get('a')).toEqual(at(10));
    });

    it("never shows an older save's echo over a newer change", async () => {
      const { store, calls, saver } = setup();
      saver.change('a', at(10));
      saver.change('a', at(20));
      await calls[1].ok();
      await calls[0].ok();
      expect(store.get('a')).toEqual(at(20));
    });
  });

  describe('delayed changes (keyboard nudges)', () => {
    it('saves a burst once, when the keys go quiet', async () => {
      const { store, calls, saver } = setup();
      saver.change('a', at(1), 400);
      await vi.advanceTimersByTimeAsync(300);
      saver.change('a', at(2), 400);
      expect(store.get('a')).toEqual(at(2));
      await vi.advanceTimersByTimeAsync(300);
      expect(calls).toEqual([]);
      await vi.advanceTimersByTimeAsync(100);
      expect(calls.map((c) => c.body)).toEqual([at(2)]);
    });

    it("is not overwritten by an earlier save's answer", async () => {
      const { store, calls, saver } = setup();
      saver.change('a', at(1), 400);
      await vi.advanceTimersByTimeAsync(400);
      saver.change('a', at(2), 400); // queued while the first save is out
      await calls[0].ok();
      expect(store.get('a')).toEqual(at(2));
      saver.change('a', at(3), 400);
      await vi.advanceTimersByTimeAsync(400);
      expect(calls.map((c) => c.body)).toEqual([at(1), at(3)]);
    });

    it('is not rolled back by an earlier failed save', async () => {
      const { store, calls, saver } = setup();
      saver.change('a', at(10));
      saver.change('a', at(11), 400);
      await calls[0].fail();
      expect(store.get('a')).toEqual(at(11));
    });

    it('flushes what is still waiting', () => {
      const { calls, saver } = setup();
      saver.change('a', at(1), 400);
      saver.flush();
      expect(calls.map((c) => c.body)).toEqual([at(1)]);
    });
  });

  describe('undo', () => {
    it('reverts changes one by one', async () => {
      const { store, calls, saver, history } = setup();
      saver.change('a', at(10));
      await calls[0].ok();
      saver.change('a', at(20));
      await calls[1].ok();
      expect(history).toHaveBeenLastCalledWith(true);
      saver.undo();
      await calls[2].ok();
      expect(store.get('a')).toEqual(at(10));
      saver.undo();
      await calls[3].ok();
      expect(store.get('a')).toEqual(at(0));
      expect(history).toHaveBeenLastCalledWith(false);
      saver.undo(); // nothing left
      expect(calls).toHaveLength(4);
    });

    it('treats a nudge burst as one step back to where it started', async () => {
      const { store, calls, saver } = setup();
      saver.change('a', at(1), 400);
      saver.change('a', at(2), 400);
      saver.change('a', at(3), 400);
      await vi.advanceTimersByTimeAsync(400);
      await calls[0].ok();
      saver.undo();
      expect(store.get('a')).toEqual(at(0));
    });

    it('takes in a waiting nudge first, so it undoes that one', async () => {
      const { store, calls, saver } = setup();
      saver.change('a', at(10)); // a drag
      await calls[0].ok();
      saver.change('a', at(11), 400); // then a nudge, still waiting
      saver.undo();
      await vi.runAllTimersAsync();
      expect(calls.map((c) => c.body)).toEqual([at(10), at(11), at(10)]);
      expect(store.get('a')).toEqual(at(10));
      saver.undo();
      expect(store.get('a')).toEqual(at(0));
    });

    it('drops changes that failed from the history', async () => {
      const { calls, saver, history } = setup();
      saver.change('a', at(10));
      await calls[0].refuse();
      expect(history).toHaveBeenLastCalledWith(false);
      saver.undo();
      expect(calls).toHaveLength(1);
    });

    it('keeps the step when the undo itself fails', async () => {
      const { store, calls, saver, history } = setup();
      saver.change('a', at(10));
      await calls[0].ok();
      saver.undo();
      await calls[1].fail();
      expect(store.get('a')).toEqual(at(10));
      expect(history).toHaveBeenLastCalledWith(true);
    });
  });

  describe('clearHistory', () => {
    it('saves a waiting nudge and leaves nothing to undo', async () => {
      const { calls, saver, history } = setup();
      saver.change('a', at(1), 400);
      saver.clearHistory();
      await vi.runAllTimersAsync();
      expect(calls.map((c) => c.body)).toEqual([at(1)]);
      expect(history).toHaveBeenLastCalledWith(false);
      saver.undo();
      expect(calls).toHaveLength(1);
    });

    it('does not bring back a step whose undo fails afterwards', async () => {
      const { calls, saver, history } = setup();
      saver.change('a', at(10));
      await calls[0].ok();
      saver.undo();
      saver.clearHistory();
      await calls[1].fail();
      expect(history).toHaveBeenLastCalledWith(false);
    });
  });

  it('keeps devices independent', async () => {
    const { store, calls, saver } = setup({ a: at(0), b: at(5) });
    saver.change('a', at(10));
    saver.change('b', at(15));
    await calls[0].fail();
    await calls[1].ok();
    expect(store.get('a')).toEqual(at(0));
    expect(store.get('b')).toEqual(at(15));
  });
});

describe('placementEcho', () => {
  it('keeps only well-typed placement fields', () => {
    expect(
      placementEcho({ show_on_map: true, x: 1.5, y: 2, name: 'Lamp' }),
    ).toEqual({ show_on_map: true, x: 1.5, y: 2 });
    expect(placementEcho({ x: '3', y: Number.NaN, show_on_map: 1 })).toEqual(
      {},
    );
  });

  it.each([undefined, null, 'ok', 42])('ignores %j', (data) => {
    expect(placementEcho(data)).toEqual({});
  });
});
