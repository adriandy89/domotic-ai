import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTemplate } from '../vendor/home-layout';

const get = vi.fn();
const put = vi.fn();
const del = vi.fn();
vi.mock('../lib/api', () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
    delete: (...a: unknown[]) => del(...a),
  },
}));

const { useHomeLayoutStore } = await import('./useHomeLayoutStore');

const DOC = buildTemplate('studio');
const HOME = 'h1';

const layout = (version: number) => ({
  data: { layout: { data: DOC, version, updated_at: '2026-12-04T10:00:00Z' } },
});

/** A promise to settle by hand: a request still in flight. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const store = () => useHomeLayoutStore.getState();
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('useHomeLayoutStore', () => {
  beforeEach(() => {
    get.mockReset();
    put.mockReset();
    del.mockReset();
    useHomeLayoutStore.setState({
      layouts: {},
      loading: {},
      failed: {},
      saving: {},
      pending: {},
    });
  });

  it('loads a layout the engine accepts', async () => {
    get.mockResolvedValue(layout(3));
    await store().fetchLayout(HOME);
    expect(store().layouts[HOME]?.version).toBe(3);
    expect(store().failed[HOME]).toBe(false);
  });

  it('never holds a layout the engine refuses (fail closed)', async () => {
    get.mockResolvedValue({
      data: {
        layout: { data: { nope: 1 }, version: 1, updated_at: 'x' },
      },
    });
    await store().fetchLayout(HOME);
    expect(store().layouts[HOME]).toBeUndefined();
    expect(store().failed[HOME]).toBe(true);
  });

  it('does not load a home nobody opened when told of a new version', () => {
    store().invalidate(HOME, 2);
    expect(get).not.toHaveBeenCalled();
  });

  it('reloads an open home that holds an older version', async () => {
    get.mockResolvedValue(layout(1));
    await store().fetchLayout(HOME);
    get.mockResolvedValue(layout(2));
    store().invalidate(HOME, 2);
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect(store().layouts[HOME]?.version).toBe(2);
  });

  it('reloads after a load that was in flight when a newer version came', async () => {
    const first = deferred<ReturnType<typeof layout>>();
    get.mockReturnValueOnce(first.promise);
    const loading = store().fetchLayout(HOME);
    store().invalidate(HOME, 2); // Saved while the first GET was running.
    expect(get).toHaveBeenCalledTimes(1);
    get.mockResolvedValueOnce(layout(2));
    first.resolve(layout(1)); // That GET read the old version.
    await loading;
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect(store().layouts[HOME]?.version).toBe(2);
  });

  it('reloads when a layout is deleted and made again while a load runs', async () => {
    const first = deferred<{ data: { layout: unknown } }>();
    get.mockReturnValueOnce(first.promise);
    const loading = store().fetchLayout(HOME);
    store().invalidate(HOME, 0); // Reset elsewhere…
    store().invalidate(HOME, 1); // …and set up again.
    get.mockResolvedValueOnce(layout(1));
    first.resolve({ data: { layout: null } }); // Read between the two.
    await loading;
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect(store().layouts[HOME]?.version).toBe(1);
  });

  it('does not reload when the load in flight already got that version', async () => {
    const first = deferred<ReturnType<typeof layout>>();
    get.mockReturnValueOnce(first.promise);
    const loading = store().fetchLayout(HOME);
    store().invalidate(HOME, 2);
    first.resolve(layout(2));
    await loading;
    await flush();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('waits for its own save instead of reloading for it', async () => {
    get.mockResolvedValue(layout(1));
    await store().fetchLayout(HOME);
    const saved = deferred<{ data: { ok: true; version: number } }>();
    put.mockReturnValueOnce(saved.promise);
    const saving = store().saveLayout(HOME, DOC, 1);
    expect(store().saving[HOME]).toBe(true);
    store().invalidate(HOME, 2); // Our own save, announced before its reply.
    saved.resolve({ data: { ok: true, version: 2 } });
    await expect(saving).resolves.toEqual({ ok: true, version: 2 });
    await flush();
    expect(store().saving[HOME]).toBe(false);
    expect(get).toHaveBeenCalledTimes(1);
    expect(store().layouts[HOME]?.version).toBe(2);
  });

  it('reloads after a save when someone else saved a newer one meanwhile', async () => {
    get.mockResolvedValue(layout(1));
    await store().fetchLayout(HOME);
    const saved = deferred<{ data: { ok: true; version: number } }>();
    put.mockReturnValueOnce(saved.promise);
    const saving = store().saveLayout(HOME, DOC, 1);
    store().invalidate(HOME, 3);
    get.mockResolvedValue(layout(3));
    saved.resolve({ data: { ok: true, version: 2 } });
    await saving;
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect(store().layouts[HOME]?.version).toBe(3);
  });

  it('clears the saving flag when the save fails', async () => {
    put.mockRejectedValueOnce(new Error('network'));
    const result = await store().saveLayout(HOME, DOC, 0);
    expect(result.ok).toBe(false);
    expect(store().saving[HOME]).toBe(false);
  });

  it('sends where a version came from', async () => {
    put.mockResolvedValueOnce({ data: { ok: true, version: 1 } });
    await store().saveLayout(HOME, DOC, 0, 'template');
    expect(put).toHaveBeenCalledWith('/homes/h1/layout', {
      data: DOC,
      baseVersion: 0,
      source: 'template',
    });
  });

  it('deletes the version it holds, and then holds none', async () => {
    get.mockResolvedValue(layout(4));
    await store().fetchLayout(HOME);
    del.mockResolvedValueOnce({ data: { ok: true } });
    await expect(store().deleteLayout(HOME, 4)).resolves.toEqual({ ok: true });
    expect(del).toHaveBeenCalledWith('/homes/h1/layout', {
      params: { baseVersion: 4 },
    });
    expect(store().layouts[HOME]).toBeNull();
    expect(store().saving[HOME]).toBe(false);
  });

  it('keeps the layout when the delete loses a race (409)', async () => {
    get.mockResolvedValue(layout(4));
    await store().fetchLayout(HOME);
    del.mockRejectedValueOnce({
      response: { status: 409, data: { currentVersion: 5 } },
    });
    await expect(store().deleteLayout(HOME, 4)).resolves.toEqual({
      ok: false,
      error: { kind: 'conflict', currentVersion: 5 },
    });
    expect(store().layouts[HOME]?.version).toBe(4);
  });

  it('reloads a home whose layout was deleted elsewhere (version 0)', async () => {
    get.mockResolvedValueOnce(layout(4));
    await store().fetchLayout(HOME);
    get.mockResolvedValueOnce({ data: { layout: null } });
    store().invalidate(HOME, 0);
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect(store().layouts[HOME]).toBeNull();
    // Nothing held, nothing to reload.
    store().invalidate(HOME, 0);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('lists the saved versions', async () => {
    const list = [
      { version: 2, source: 'manual', created_at: 'x', author: 'Ana' },
    ];
    get.mockResolvedValueOnce({ data: { revisions: list } });
    await expect(store().fetchRevisions(HOME)).resolves.toEqual(list);
    expect(get).toHaveBeenCalledWith('/homes/h1/layout/revisions');
    get.mockRejectedValueOnce(new Error('network'));
    await expect(store().fetchRevisions(HOME)).resolves.toBeNull();
  });

  it('opens a saved version only if the engine accepts it (fail closed)', async () => {
    get.mockResolvedValueOnce({
      data: { data: DOC, version: 2, created_at: 'x' },
    });
    await expect(store().fetchRevision(HOME, 2)).resolves.toEqual(DOC);
    expect(get).toHaveBeenCalledWith('/homes/h1/layout/revisions/2');
    get.mockResolvedValueOnce({
      data: { data: { nope: true }, version: 1, created_at: 'x' },
    });
    await expect(store().fetchRevision(HOME, 1)).resolves.toBeNull();
  });
});
