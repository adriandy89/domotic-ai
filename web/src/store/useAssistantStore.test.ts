import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AssistantChunk,
  AssistantRequest,
} from '../lib/home3d/assistant-stream';
import { applyOps, type LayoutOp } from '../vendor/home-layout';

/** Each call plays the next script of chunks, then resolves with `end`. */
type Script = { chunks: AssistantChunk[]; end?: unknown; hold?: boolean };
const scripts: Script[] = [];
const calls: { body: AssistantRequest; signal?: AbortSignal }[] = [];
vi.mock('../lib/home3d/assistant-stream', async (original) => ({
  ...(await original<typeof import('../lib/home3d/assistant-stream')>()),
  runAssistant: vi.fn(
    async (args: {
      body: AssistantRequest;
      signal?: AbortSignal;
      onChunk: (c: AssistantChunk) => void;
    }) => {
      calls.push({ body: args.body, signal: args.signal });
      const script = scripts.shift() ?? { chunks: [] };
      for (const c of script.chunks) args.onChunk(c);
      if (script.hold) {
        await new Promise<void>((resolve) =>
          args.signal?.addEventListener('abort', () => resolve()),
        );
        return { ok: false, error: { kind: 'cancelled' } };
      }
      return script.end ?? { ok: true };
    },
  ),
}));
vi.mock('../lib/api', () => ({
  api: { get: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: {} },
}));

const { useLayoutEditorStore } = await import('./useLayoutEditorStore');
const { useDevicesStore } = await import('./useDevicesStore');
const { useAssistantStore } = await import('./useAssistantStore');

const HOME = 'h1';
const CONTEXT = {
  selection: [],
  levelId: 'l0',
  locale: 'es' as const,
  deviceKinds: {},
};

const square = (x: number): [number, number][] => [
  [x, 0],
  [x + 4, 0],
  [x + 4, 4],
  [x, 4],
];
const addRoom = (id: string, x: number): LayoutOp => ({
  op: 'room.add',
  room: {
    id,
    levelId: 'l0',
    name: id,
    kind: 'living',
    polygon: square(x),
    floor: 'wood',
  },
  withWalls: true,
});

const stepChunks = (id: string, ops: LayoutOp[]): AssistantChunk[] => [
  { type: 'step', id, label: `Paso ${id}` },
  { type: 'ops', stepId: id, ops },
];
const DONE: AssistantChunk = {
  type: 'done',
  usage: { promptTokens: 1, completionTokens: 1 },
};

const assistant = () => useAssistantStore.getState();
const turn = () => assistant().sessions[HOME];
const editorSession = () => useLayoutEditorStore.getState().sessions[HOME]!;

describe('useAssistantStore', () => {
  beforeEach(() => {
    scripts.length = 0;
    calls.length = 0;
    useAssistantStore.setState({ sessions: {} });
    useLayoutEditorStore.setState({ sessions: {} });
    useLayoutEditorStore.getState().open(HOME, null, 'Baja');
  });

  it('streams steps as a preview, then waits for review', async () => {
    scripts.push({
      chunks: [
        ...stepChunks('s1', [addRoom('r9', 0)]),
        { type: 'text', delta: 'He creado ' },
        { type: 'text', delta: 'el salón.' },
        DONE,
      ],
    });
    await assistant().send(HOME, 'Crea un salón', CONTEXT);
    const s = turn()!;
    expect(s.phase).toBe('review');
    expect(s.steps.map((x) => x.label)).toEqual(['Paso s1']);
    expect(s.preview?.rooms.map((r) => r.id)).toEqual(['r9']);
    expect(s.messages).toEqual([
      expect.objectContaining({ role: 'user', text: 'Crea un salón' }),
      expect.objectContaining({
        role: 'assistant',
        text: 'He creado el salón.',
      }),
    ]);
    // The draft is untouched until accepted.
    expect(editorSession().doc.rooms).toEqual([]);
    expect(calls[0].body).toMatchObject({
      message: 'Crea un salón',
      baseVersion: 0,
      levelId: 'l0',
      locale: 'es',
    });
  });

  it('sends an attached plan image, and shows it in the message', async () => {
    scripts.push({ chunks: [DONE] });
    scripts.push({ chunks: [DONE] });
    const image = { mediaType: 'image/jpeg' as const, data: '/9j/4AAQ' };
    await assistant().send(HOME, 'Hazla así', CONTEXT, image);
    expect(calls[0].body.image).toEqual(image);
    expect(turn()!.messages[0]).toMatchObject({
      role: 'user',
      text: 'Hazla así',
      image: 'data:image/jpeg;base64,/9j/4AAQ',
    });
    await assistant().send(HOME, 'Y otra', CONTEXT);
    expect(calls[1].body).not.toHaveProperty('image');
  });

  it('accepts everything as one undo step, saved as the assistant', async () => {
    scripts.push({
      chunks: [
        ...stepChunks('s1', [addRoom('r9', 0)]),
        ...stepChunks('s2', [addRoom('r10', 10)]),
        DONE,
      ],
    });
    await assistant().send(HOME, 'Dos salones', CONTEXT);
    expect(assistant().accept(HOME)).toBe(true);
    const e = editorSession();
    expect(e.doc.rooms.map((r) => r.id)).toEqual(['r9', 'r10']);
    expect(e.past).toHaveLength(1);
    expect(e.source).toBe('assistant');
    expect(turn()?.phase).toBe('idle');
    useLayoutEditorStore.getState().undo(HOME);
    expect(editorSession().doc.rooms).toEqual([]);
  });

  it('leaves out an unchecked step, and discards', async () => {
    scripts.push({
      chunks: [
        ...stepChunks('s1', [addRoom('r9', 0)]),
        ...stepChunks('s2', [addRoom('r10', 10)]),
        DONE,
      ],
    });
    await assistant().send(HOME, 'Dos salones', CONTEXT);
    const [first] = turn()!.steps;
    assistant().toggleStep(HOME, first.id);
    expect(turn()?.preview?.rooms.map((r) => r.id)).toEqual(['r10']);
    assistant().discard(HOME);
    expect(turn()?.phase).toBe('idle');
    expect(turn()?.preview).toBeNull();
    expect(editorSession().doc.rooms).toEqual([]);
  });

  it('iterates on the suggestion: "adjust" sends the preview as the draft', async () => {
    scripts.push({ chunks: [...stepChunks('s1', [addRoom('r9', 0)]), DONE] });
    scripts.push({ chunks: [...stepChunks('s1', [addRoom('r10', 10)]), DONE] });
    await assistant().send(HOME, 'Un salón', CONTEXT);
    await assistant().send(HOME, 'Y otro al lado', CONTEXT);
    const draft = calls[1].body.draft as { rooms: { id: string }[] };
    expect(draft.rooms.map((r) => r.id)).toEqual(['r9']);
    const s = turn()!;
    expect(s.phase).toBe('review');
    // Steps of both turns, with ids that do not clash.
    expect(new Set(s.steps.map((x) => x.id)).size).toBe(2);
    expect(s.preview?.rooms.map((r) => r.id)).toEqual(['r9', 'r10']);
    assistant().accept(HOME);
    expect(editorSession().past).toHaveLength(1);
  });

  it('drops the steps left out when adjusting: the new turn never saw them', async () => {
    scripts.push({
      chunks: [
        ...stepChunks('s1', [addRoom('r9', 0)]),
        ...stepChunks('s2', [addRoom('r10', 10)]),
        DONE,
      ],
    });
    // Computed on a draft without r9, the next turn may reuse its id.
    scripts.push({ chunks: [...stepChunks('s1', [addRoom('r9', 20)]), DONE] });
    await assistant().send(HOME, 'Dos salones', CONTEXT);
    assistant().toggleStep(HOME, turn()!.steps[0].id);
    await assistant().send(HOME, 'Otro más allá', CONTEXT);
    const s = turn()!;
    expect(s.steps.map((x) => x.label)).toEqual(['Paso s2', 'Paso s1']);
    expect(s.excluded).toEqual([]);
    expect(s.blocked).toEqual([]);
    expect(s.preview?.rooms.map((r) => [r.id, r.polygon[0][0]])).toEqual([
      ['r10', 10],
      ['r9', 20],
    ]);
    assistant().accept(HOME);
    expect(editorSession().doc.rooms.map((r) => r.id)).toEqual(['r10', 'r9']);
  });

  it('lets a suggested room be "this", and forgets it if it goes away', async () => {
    scripts.push({ chunks: [...stepChunks('s1', [addRoom('r9', 0)]), DONE] });
    scripts.push({ chunks: [...stepChunks('s1', [addRoom('r9', 0)]), DONE] });
    const editor = useLayoutEditorStore.getState();
    await assistant().send(HOME, 'Un salón', CONTEXT);
    editor.select(HOME, { kind: 'room', id: 'r9' });
    expect(editorSession().selection).toBeNull();
    editor.select(HOME, { kind: 'room', id: 'r9' }, turn()!.preview!);
    expect(editorSession().selection).toEqual({ kind: 'room', id: 'r9' });
    assistant().discard(HOME);
    expect(editorSession().selection).toBeNull();

    await assistant().send(HOME, 'Otra vez', CONTEXT);
    editor.select(HOME, { kind: 'room', id: 'r9' }, turn()!.preview!);
    assistant().accept(HOME);
    expect(editorSession().selection).toEqual({ kind: 'room', id: 'r9' });
  });

  it('checks the suggestion again when the draft changed under it', async () => {
    scripts.push({
      chunks: [
        ...stepChunks('s1', [addRoom('r9', 0)]),
        ...stepChunks('s2', [addRoom('r10', 10)]),
        DONE,
      ],
    });
    await assistant().send(HOME, 'Dos salones', CONTEXT);
    // Someone else saved a room that takes r9's id; the clean draft follows.
    const saved = applyOps(editorSession().doc, [addRoom('r9', 30)]).doc;
    useLayoutEditorStore.getState().rebase(HOME, {
      data: saved,
      version: 2,
      updated_at: '2026-12-04T10:00:00Z',
    });
    expect(assistant().accept(HOME)).toBe(false);
    const s = turn()!;
    expect(s).toMatchObject({ phase: 'review', error: 'changed' });
    expect(s.base).toBe(editorSession().doc);
    expect(s.blocked.map((b) => b.stepId)).toEqual([turn()!.steps[0].id]);
    expect(s.preview?.rooms.map((r) => [r.id, r.polygon[0][0]])).toEqual([
      ['r9', 30],
      ['r10', 10],
    ]);
    // Reviewed on the new draft, it can be accepted.
    expect(assistant().accept(HOME)).toBe(true);
    expect(editorSession().doc.rooms.map((r) => r.id)).toEqual(['r9', 'r10']);
  });

  it('leaves out the placements of devices the home no longer has', async () => {
    const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
    const GONE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const place = (deviceId: string): LayoutOp => ({
      op: 'device.place',
      placement: {
        deviceId,
        levelId: 'l0',
        position: [1, 2.4, 1],
        mount: 'ceiling',
        rotation: 0,
      },
    });
    useLayoutEditorStore.getState().dispatch(HOME, [place(LIGHT), place(GONE)]);
    const draftOf = (i: number) =>
      calls[i].body.draft as { devices: { deviceId: string }[] };
    try {
      // Not loaded yet: nothing is dropped (the server has the last word).
      useDevicesStore.setState({ devicesByHome: {} });
      scripts.push({ chunks: [DONE] });
      await assistant().send(HOME, 'Uno', CONTEXT);
      expect(draftOf(0).devices).toHaveLength(2);

      useDevicesStore.setState({ devicesByHome: { [HOME]: [LIGHT] } });
      scripts.push({ chunks: [DONE] });
      await assistant().send(HOME, 'Dos', CONTEXT);
      expect(draftOf(1).devices.map((d) => d.deviceId)).toEqual([LIGHT]);
      // The draft itself keeps them: saving drops them.
      expect(editorSession().doc.devices).toHaveLength(2);
    } finally {
      useDevicesStore.setState({ devicesByHome: {} });
    }
  });

  it('keeps an error to show, and goes back to idle when nothing changed', async () => {
    scripts.push({
      chunks: [{ type: 'error', code: 'ASSISTANT_TIMEOUT', message: 'slow' }],
    });
    await assistant().send(HOME, 'Algo', CONTEXT);
    expect(turn()).toMatchObject({ phase: 'idle', error: 'timeout' });
    scripts.push({ chunks: [], end: { ok: false, error: { kind: 'limit' } } });
    await assistant().send(HOME, 'Otra vez', CONTEXT);
    expect(turn()).toMatchObject({ phase: 'idle', error: 'limit' });
  });

  it('cancels a run and keeps what was done so far for review', async () => {
    scripts.push({
      chunks: stepChunks('s1', [addRoom('r9', 0)]),
      hold: true,
    });
    const running = assistant().send(HOME, 'Una casa grande', CONTEXT);
    await vi.waitFor(() => expect(turn()?.steps).toHaveLength(1));
    expect(turn()?.phase).toBe('running');
    assistant().cancel(HOME);
    await running;
    expect(calls[0].signal?.aborted).toBe(true);
    expect(turn()).toMatchObject({ phase: 'review', error: null });
  });

  it('ignores a second message while one runs', async () => {
    scripts.push({ chunks: [], hold: true });
    const running = assistant().send(HOME, 'Uno', CONTEXT);
    await vi.waitFor(() => expect(turn()?.phase).toBe('running'));
    await assistant().send(HOME, 'Dos', CONTEXT);
    expect(calls).toHaveLength(1);
    assistant().cancel(HOME);
    await running;
  });
});
