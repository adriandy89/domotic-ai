import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTemplate } from '../vendor/home-layout';
import type { HomeLayoutDoc, LayoutOp } from '../vendor/home-layout';

const get = vi.fn();
const put = vi.fn();
vi.mock('../lib/api', () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
    delete: vi.fn(),
  },
}));

const { useHomeLayoutStore } = await import('./useHomeLayoutStore');
const { UNDO_LIMIT, isDirty, useLayoutEditorStore } =
  await import('./useLayoutEditorStore');

const HOME = 'h1';
const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const DOC = buildTemplate('studio');

const entry = (data: HomeLayoutDoc, version: number) => ({
  data,
  version,
  updated_at: '2026-12-04T10:00:00Z',
});

const editor = () => useLayoutEditorStore.getState();
const sessionOf = (homeId: string) => {
  const s = editor().sessions[homeId];
  if (!s) throw new Error(`No editor open for ${homeId}`);
  return s;
};
const session = () => sessionOf(HOME);

const rename = (name: string): LayoutOp => ({
  op: 'room.update',
  id: DOC.rooms[0].id,
  patch: { name },
});

const place = (deviceId: string): LayoutOp => ({
  op: 'device.place',
  placement: {
    deviceId,
    levelId: DOC.levels[0].id,
    position: [1, 2.5, 1],
    mount: 'ceiling',
    rotation: 0,
  },
});

describe('useLayoutEditorStore', () => {
  beforeEach(() => {
    get.mockReset();
    put.mockReset();
    useLayoutEditorStore.setState({ sessions: {} });
    useHomeLayoutStore.setState({
      layouts: {},
      loading: {},
      failed: {},
      saving: {},
      pending: {},
    });
  });

  it('opens the saved layout clean, or an empty one to draw', () => {
    editor().open(HOME, entry(DOC, 3), 'Ground floor');
    expect(session().doc).toBe(DOC);
    expect(session().base.version).toBe(3);
    expect(isDirty(session())).toBe(false);

    editor().open('h2', null, 'Planta baja');
    const fresh = sessionOf('h2');
    expect(fresh.base.version).toBe(0);
    expect(fresh.doc.levels[0].name).toBe('Planta baja');
    expect(fresh.doc.rooms).toEqual([]);
    expect(isDirty(fresh)).toBe(false);
  });

  it('keeps a draft when the home is opened again (in-app navigation)', () => {
    editor().open(HOME, entry(DOC, 3), 'x');
    editor().dispatch(HOME, [rename('Kept')]);
    editor().open(HOME, entry(DOC, 3), 'x');
    expect(session().doc.rooms[0].name).toBe('Kept');
    expect(isDirty(session())).toBe(true);
  });

  it('applies a batch atomically: one bad op changes nothing', () => {
    editor().open(HOME, entry(DOC, 1), 'x');
    const res = editor().dispatch(HOME, [
      rename('A'),
      { op: 'item.remove', id: 'nope' },
    ]);
    expect(res.ok).toBe(false);
    expect(res.ok ? null : res.code).toBe('NOT_FOUND');
    expect(session().doc).toBe(DOC);
    expect(session().past).toEqual([]);
  });

  it('undoes and redoes, and a new edit clears redo', () => {
    editor().open(HOME, entry(DOC, 1), 'x');
    editor().dispatch(HOME, [rename('A')]);
    editor().dispatch(HOME, [rename('B')]);
    editor().undo(HOME);
    expect(session().doc.rooms[0].name).toBe('A');
    editor().undo(HOME);
    expect(session().doc).toBe(DOC);
    expect(isDirty(session())).toBe(false); // back to what is saved
    editor().redo(HOME);
    expect(session().doc.rooms[0].name).toBe('A');
    editor().dispatch(HOME, [rename('C')]);
    expect(session().future).toEqual([]);
    editor().redo(HOME); // nothing to redo
    expect(session().doc.rooms[0].name).toBe('C');
  });

  it('keeps at most UNDO_LIMIT steps', () => {
    editor().open(HOME, entry(DOC, 1), 'x');
    for (let k = 0; k < UNDO_LIMIT + 5; k++) {
      editor().dispatch(HOME, [rename(`n${k}`)]);
    }
    expect(session().past).toHaveLength(UNDO_LIMIT);
  });

  it('shows a drag preview without making it an undo step', () => {
    editor().open(HOME, entry(DOC, 1), 'x');
    const moved = { ...DOC, rooms: [{ ...DOC.rooms[0], name: 'drag' }] };
    editor().setPreview(HOME, moved);
    expect(session().preview).toBe(moved);
    expect(session().past).toEqual([]);
    expect(isDirty(session())).toBe(false);
    editor().dispatch(HOME, [rename('dropped')]);
    expect(session().preview).toBeNull();
  });

  it('saves: the base moves, the draft is clean', async () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().dispatch(HOME, [rename('Saved')]);
    put.mockResolvedValueOnce({ data: { ok: true, version: 3 } });
    const res = await editor().save(HOME, null);
    expect(res).toEqual({ ok: true, dropped: 0 });
    expect(put).toHaveBeenCalledWith('/homes/h1/layout', {
      data: session().doc,
      baseVersion: 2,
      source: 'manual',
    });
    expect(session().base.version).toBe(3);
    expect(isDirty(session())).toBe(false);
  });

  it('drops placements of devices that left the home before saving', async () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().dispatch(HOME, [place(LIGHT), place(OTHER)]);
    put.mockResolvedValueOnce({ data: { ok: true, version: 3 } });
    const res = await editor().save(HOME, [LIGHT]);
    expect(res).toEqual({ ok: true, dropped: 1 });
    const sent = (put.mock.calls[0][1] as { data: HomeLayoutDoc }).data;
    expect(sent.devices.map((d) => d.deviceId)).toEqual([LIGHT]);
    expect(session().doc.devices).toHaveLength(1);
  });

  it('drops placements the API says left the home, and saves again once', async () => {
    // The home's device list is not known here (null): the API tells.
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().dispatch(HOME, [place(LIGHT), place(OTHER)]);
    put
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: { code: 'FOREIGN_DEVICE', deviceIds: [OTHER] },
        },
      })
      .mockResolvedValueOnce({ data: { ok: true, version: 3 } });
    const res = await editor().save(HOME, null);
    expect(res).toEqual({ ok: true, dropped: 1 });
    expect(put).toHaveBeenCalledTimes(2);
    const sent = (put.mock.calls[1][1] as { data: HomeLayoutDoc }).data;
    expect(sent.devices.map((d) => d.deviceId)).toEqual([LIGHT]);
    expect(session().doc.devices.map((d) => d.deviceId)).toEqual([LIGHT]);
    expect(isDirty(session())).toBe(false);
  });

  it('gives up after one retry when the API keeps refusing devices', async () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().dispatch(HOME, [place(LIGHT)]);
    const refuse = {
      response: {
        status: 400,
        data: { code: 'FOREIGN_DEVICE', deviceIds: [OTHER] },
      },
    };
    put.mockRejectedValueOnce(refuse);
    const res = await editor().save(HOME, null);
    // OTHER is not placed: nothing to drop, so no second attempt.
    expect(res.ok).toBe(false);
    expect(put).toHaveBeenCalledTimes(1);
    expect(session().saving).toBe(false);
  });

  it('keeps edits made while saving as a draft on the new base', async () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().dispatch(HOME, [rename('First')]);
    let reply: (v: unknown) => void = () => {};
    put.mockReturnValueOnce(new Promise((r) => (reply = r)));
    const saving = editor().save(HOME, null);
    editor().dispatch(HOME, [rename('Second')]);
    reply({ data: { ok: true, version: 3 } });
    await saving;
    expect(session().base.version).toBe(3);
    expect(session().base.doc.rooms[0].name).toBe('First');
    expect(session().doc.rooms[0].name).toBe('Second');
    expect(isDirty(session())).toBe(true);
  });

  it('ignores a newer saved layout while its own save is in flight', async () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    let reply: (v: unknown) => void = () => {};
    put.mockReturnValueOnce(new Promise((r) => (reply = r)));
    const saving = editor().save(HOME, null);
    editor().rebase(HOME, entry(buildTemplate('flat-2br'), 9));
    expect(session().base.version).toBe(2);
    reply({ data: { ok: true, version: 3 } });
    await saving;
    expect(session().base.version).toBe(3);
  });

  it('survives the editor being closed during a save', async () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().dispatch(HOME, [rename('Gone')]);
    let reply: (v: unknown) => void = () => {};
    put.mockReturnValueOnce(new Promise((r) => (reply = r)));
    const saving = editor().save(HOME, null);
    editor().close(HOME);
    reply({ data: { ok: true, version: 3 } });
    await expect(saving).resolves.toEqual({ ok: true, dropped: 0 });
    expect(editor().sessions[HOME]).toBeUndefined();
  });

  it('forgets the selection when the mode changes (Delete acts on what is shown)', () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().setMode(HOME, 'build');
    editor().select(HOME, { kind: 'room', id: DOC.rooms[0].id });
    editor().setMode(HOME, 'devices');
    expect(session().selection).toBeNull();
  });

  it('saves as manual again after a restore is undone', () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().restore(HOME, buildTemplate('flat-2br'));
    expect(session().source).toBe('restore');
    editor().undo(HOME);
    expect(session().source).toBe('manual');
    editor().redo(HOME);
    expect(session().source).toBe('restore');
  });

  it('opens the conflict on a 409, and overwrites on top of the current version', async () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().dispatch(HOME, [rename('Mine')]);
    put.mockRejectedValueOnce({
      response: { status: 409, data: { currentVersion: 4 } },
    });
    const res = await editor().save(HOME, null);
    expect(res.ok).toBe(false);
    expect(session().conflict).toEqual({ currentVersion: 4 });
    expect(isDirty(session())).toBe(true);

    put.mockResolvedValueOnce({ data: { ok: true, version: 5 } });
    await editor().resolveConflict(HOME, 'overwrite', null);
    expect(put.mock.calls[1][1]).toMatchObject({ baseVersion: 4 });
    expect(session().conflict).toBeNull();
    expect(session().base.version).toBe(5);
    expect(session().doc.rooms[0].name).toBe('Mine');
  });

  it('reloads the saved layout on a conflict, dropping the draft', async () => {
    editor().open(HOME, entry(DOC, 2), 'x');
    editor().dispatch(HOME, [rename('Mine')]);
    put.mockRejectedValueOnce({
      response: { status: 409, data: { currentVersion: 4 } },
    });
    await editor().save(HOME, null);
    const theirs = { ...DOC, rooms: [{ ...DOC.rooms[0], name: 'Theirs' }] };
    get.mockResolvedValueOnce({
      data: { layout: { data: theirs, version: 4, updated_at: 'x' } },
    });
    await editor().resolveConflict(HOME, 'reload', null);
    expect(session().doc.rooms[0].name).toBe('Theirs');
    expect(session().base.version).toBe(4);
    expect(session().conflict).toBeNull();
    expect(session().past).toEqual([]);
  });

  it('follows a newer saved layout only while clean', () => {
    editor().open(HOME, entry(DOC, 1), 'x');
    const newer = { ...DOC, rooms: [{ ...DOC.rooms[0], name: 'Newer' }] };
    editor().rebase(HOME, entry(newer, 2));
    expect(session().doc).toBe(newer);
    expect(session().base.version).toBe(2);

    editor().dispatch(HOME, [rename('Draft')]);
    editor().rebase(HOME, entry(DOC, 3));
    expect(session().doc.rooms[0].name).toBe('Draft');
    expect(session().base.version).toBe(2);
  });

  it('restores an earlier version as one undoable step, saved as a restore', async () => {
    editor().open(HOME, entry(DOC, 5), 'x');
    const older = { ...DOC, rooms: [{ ...DOC.rooms[0], name: 'Older' }] };
    editor().restore(HOME, older);
    expect(session().doc).toBe(older);
    expect(isDirty(session())).toBe(true);
    expect(session().past).toHaveLength(1);
    put.mockResolvedValueOnce({ data: { ok: true, version: 6 } });
    await editor().save(HOME, null);
    expect(put.mock.calls[0][1]).toMatchObject({ source: 'restore' });
    // The next save is a manual one again.
    editor().dispatch(HOME, [rename('After')]);
    put.mockResolvedValueOnce({ data: { ok: true, version: 7 } });
    await editor().save(HOME, null);
    expect(put.mock.calls[1][1]).toMatchObject({ source: 'manual' });
  });

  it('discards the draft back to what is saved', () => {
    editor().open(HOME, entry(DOC, 1), 'x');
    editor().dispatch(HOME, [rename('Gone')]);
    editor().select(HOME, { kind: 'room', id: DOC.rooms[0].id });
    editor().discard(HOME);
    expect(session().doc).toBe(DOC);
    expect(session().past).toEqual([]);
    expect(session().selection).toBeNull();
    expect(isDirty(session())).toBe(false);
  });

  it('remembers the kind of room the room tool draws', () => {
    editor().open(HOME, entry(DOC, 1), 'x');
    expect(session().roomKind).toBe('other');
    editor().setRoomKind(HOME, 'bedroom');
    expect(session().roomKind).toBe('bedroom');
  });

  it('keeps a draft as a new layout when the saved one is deleted elsewhere', () => {
    editor().open(HOME, entry(DOC, 4), 'x');
    editor().dispatch(HOME, [rename('Mine')]);
    editor().rebase(HOME, null);
    expect(session().doc.rooms[0].name).toBe('Mine');
    expect(session().base.version).toBe(0);
    expect(isDirty(session())).toBe(true);
  });

  it('closes a clean editor when its layout is deleted elsewhere (back to the empty state)', () => {
    editor().open(HOME, entry(DOC, 4), 'x');
    editor().setMode(HOME, 'build');
    editor().rebase(HOME, null);
    expect(editor().sessions[HOME]).toBeUndefined();
  });

  it('closes the editor of a home', () => {
    editor().open(HOME, entry(DOC, 1), 'x');
    editor().close(HOME);
    expect(editor().sessions[HOME]).toBeUndefined();
  });

  it('does nothing for a home that is not open', () => {
    expect(editor().dispatch('nope', [rename('x')]).ok).toBe(false);
    expect(() => editor().undo('nope')).not.toThrow();
  });
});
