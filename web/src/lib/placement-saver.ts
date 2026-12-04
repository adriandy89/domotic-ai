/** Where a device sits on the floor plan (what PUT /devices/position sets). */
export interface Placement {
  show_on_map: boolean;
  x: number;
  y: number;
}

export interface PlacementSaverDeps {
  /** The placement shown now, or undefined for an unknown device. */
  read: (id: string) => Placement | undefined;
  /** Show a placement. */
  write: (id: string, placement: Placement) => void;
  /**
   * Save a placement. Resolves to what the server stored (its echo, `{}`
   * when it sends none) or null when it refuses; rejects when unreachable.
   */
  request: (
    id: string,
    placement: Placement,
  ) => Promise<Partial<Placement> | null>;
  /** A change was refused and is no longer shown. */
  onFailure: () => void;
  /** Whether there is a change to undo, after each history update. */
  onHistoryChange: (canUndo: boolean) => void;
}

interface DeviceState {
  /** What the server holds as far as we know, and the change that set it. */
  confirmed: Placement;
  confirmedSeq: number;
  /** The newest change to the device: only it may show an answer. */
  latest: number;
  /** Whether the newest change was refused. */
  refused: boolean;
  inflight: number;
  /** A change waiting for the keys to go quiet. */
  pending?: {
    before: Placement;
    after: Placement;
    seq: number;
    timer: ReturnType<typeof setTimeout>;
  };
}

interface Step {
  id: string;
  before: Placement;
}

/** The placement fields of a server echo, type-checked; nothing else. */
export function placementEcho(data: unknown): Partial<Placement> {
  if (typeof data !== 'object' || data === null) return {};
  const { show_on_map, x, y } = data as Record<string, unknown>;
  return {
    ...(typeof show_on_map === 'boolean' && { show_on_map }),
    ...(typeof x === 'number' && Number.isFinite(x) && { x }),
    ...(typeof y === 'number' && Number.isFinite(y) && { y }),
  };
}

/**
 * Saves floor-plan placements optimistically. Each change shows at once.
 * If the API refuses the newest change to a device, the device goes back to
 * what the server holds: never to an older change that was not saved.
 * An older save's answer never overwrites a newer change, even one that is
 * still waiting.
 *
 * Changes with a delay (keyboard nudges) are saved together once they go
 * quiet, as one undo step. `undo` reverts the steps one by one. A step whose
 * save failed is dropped. `undo`, `clearHistory` and `flush` first send the
 * changes still waiting.
 */
export function createPlacementSaver(deps: PlacementSaverDeps) {
  const devices = new Map<string, DeviceState>();
  let history: Step[] = [];
  let generation = 0;
  let seq = 0;

  const setHistory = (next: Step[]) => {
    history = next;
    deps.onHistoryChange(history.length > 0);
  };

  /** The device's state, starting from what is shown when first touched. */
  const track = (id: string, shown: Placement): DeviceState => {
    let state = devices.get(id);
    if (!state) {
      state = {
        confirmed: shown,
        confirmedSeq: 0,
        latest: 0,
        refused: false,
        inflight: 0,
      };
      devices.set(id, state);
    }
    return state;
  };

  /** Show `placement` as the device's newest change. */
  const claim = (id: string, state: DeviceState, placement: Placement) => {
    state.latest = ++seq;
    state.refused = false;
    deps.write(id, placement);
    return state.latest;
  };

  async function send(
    id: string,
    state: DeviceState,
    after: Placement,
    mine: number,
  ): Promise<boolean> {
    state.inflight += 1;
    let ok = false;
    try {
      const echo = await deps.request(id, after);
      if (echo) {
        ok = true;
        if (mine > state.confirmedSeq) {
          state.confirmed = { ...after, ...echo };
          state.confirmedSeq = mine;
        }
        if (state.latest === mine) deps.write(id, state.confirmed);
      }
    } catch {
      // Unreachable: the same as refused.
    }
    if (!ok && state.latest === mine) {
      state.refused = true;
      deps.write(id, state.confirmed);
    }
    state.inflight -= 1;
    if (state.inflight === 0 && !state.pending) {
      // Every answer is in. An older save may have landed after the newest
      // was refused: show what the server holds.
      if (state.refused) deps.write(id, state.confirmed);
      devices.delete(id);
    }
    if (!ok) deps.onFailure();
    return ok;
  }

  /** Send a change now, as one undo step. */
  const commit = (
    id: string,
    state: DeviceState,
    before: Placement,
    after: Placement,
    mine: number,
  ) => {
    const step = { id, before };
    setHistory([...history, step]);
    void send(id, state, after, mine).then((ok) => {
      if (!ok) setHistory(history.filter((s) => s !== step));
    });
  };

  const sendPending = (id: string, state: DeviceState) => {
    const pending = state.pending;
    if (!pending) return;
    clearTimeout(pending.timer);
    state.pending = undefined;
    commit(id, state, pending.before, pending.after, pending.seq);
  };

  /** Send every change that is still waiting. */
  function flush() {
    for (const [id, state] of [...devices]) sendPending(id, state);
  }

  function change(id: string, after: Placement, delayMs = 0) {
    const shown = deps.read(id);
    if (!shown) return;
    const state = track(id, shown);
    const waiting = state.pending;
    if (waiting) clearTimeout(waiting.timer);
    // A burst of delayed changes undoes to where it started.
    const before = waiting?.before ?? shown;
    const mine = claim(id, state, after);
    if (delayMs > 0) {
      state.pending = {
        before,
        after,
        seq: mine,
        timer: setTimeout(() => sendPending(id, state), delayMs),
      };
      return;
    }
    state.pending = undefined;
    commit(id, state, before, after, mine);
  }

  function undo() {
    flush();
    const step = history[history.length - 1];
    if (!step) return;
    setHistory(history.slice(0, -1));
    const shown = deps.read(step.id);
    if (!shown) return;
    const state = track(step.id, shown);
    const gen = generation;
    const mine = claim(step.id, state, step.before);
    void send(step.id, state, step.before, mine).then((ok) => {
      // The change is still in place: it can be undone again.
      if (!ok && gen === generation) setHistory([...history, step]);
    });
  }

  /** Send what is waiting and forget every step (leaving edit mode). */
  function clearHistory() {
    flush();
    generation += 1;
    setHistory([]);
  }

  return { change, undo, flush, clearHistory };
}
