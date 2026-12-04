/**
 * One design-assistant turn end to end inside ai-service: a real Mastra
 * agent with the layout tools, driven by a scripted model, streaming
 * step/ops/text/done chunks. The database and the org's Mastra instance
 * are fakes.
 */
jest.mock('../mastra/mastra.service', () => ({ MastraService: jest.fn() }));

import { layoutTools } from '@app/ai-tools';
import { emptyLayout, type HomeLayoutDoc } from '@app/home-layout';
import { layoutImageKey, type AssistantChunk } from '@app/models';
import { Agent } from '@mastra/core/agent';
import { Logger } from '@nestjs/common';
import { MockLanguageModelV3 } from 'ai/test';
import { firstValueFrom, toArray } from 'rxjs';
import { LayoutAssistantService } from './layout-assistant.service';
import { parseRun, turnContext } from './layout-run';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const USAGE = {
  inputTokens: { total: 120, noCache: 120, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 30, text: 30, reasoning: 0 },
};

type Part = Record<string, unknown>;
const streamOf = (parts: Part[]) =>
  new ReadableStream<Part>({
    start(c) {
      for (const p of parts) c.enqueue(p);
      c.close();
    },
  });

const toolStep = (toolName: string, input: unknown): Part[] => [
  { type: 'stream-start', warnings: [] },
  {
    type: 'tool-call',
    toolCallId: `call-${toolName}`,
    toolName,
    input: JSON.stringify(input),
  },
  {
    type: 'finish',
    finishReason: { unified: 'tool-calls', raw: undefined },
    usage: USAGE,
  },
];

const textStep = (...deltas: string[]): Part[] => [
  { type: 'stream-start', warnings: [] },
  { type: 'text-start', id: 't1' },
  ...deltas.map((delta) => ({ type: 'text-delta', id: 't1', delta })),
  { type: 'text-end', id: 't1' },
  {
    type: 'finish',
    finishReason: { unified: 'stop', raw: undefined },
    usage: USAGE,
  },
];

/** A model that answers each call with the next scripted step. */
function scripted(steps: Part[][]) {
  let i = 0;
  const signals: (AbortSignal | undefined)[] = [];
  const model = new MockLanguageModelV3({
    doStream: (options: { abortSignal?: AbortSignal }) => {
      signals.push(options.abortSignal);
      const step = steps[Math.min(i++, steps.length - 1)];
      return Promise.resolve({ stream: streamOf(step) as never });
    },
  });
  return { model, signals };
}

const architect = (model: unknown) =>
  new Agent({
    id: 'org-org1-architect',
    name: 'org-org1-architect',
    instructions: 'Design homes.',
    model: model as never,
    tools: layoutTools,
  });

const AI = {
  enabled: true,
  provider: 'openai',
  model: 'gpt-4.1-mini',
  layoutModel: 'gpt-4.1',
  apiKey: 'sk-test-1234',
};

/** A photo of a plan, as the API keeps it in Redis. */
const IMAGE = {
  mediaType: 'image/jpeg',
  data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9, 9, 9, 9, 9])
    .toString('base64')
    .repeat(4),
};

/** The plan reader: no tools, no memory, one structured answer. */
const reader = (model: unknown) =>
  new Agent({
    id: 'org-org1-plan-reader',
    name: 'org-org1-plan-reader',
    instructions: 'Read floor plans.',
    model: model as never,
  });

function setup({
  role = 'MANAGER',
  member = true,
  ai = AI,
  agent = architect(scripted([textStep('Hola')]).model),
  planReader = reader(new MockLanguageModelV3()),
  stored = IMAGE as unknown,
}: {
  role?: string;
  member?: boolean;
  ai?: Record<string, unknown>;
  agent?: unknown;
  planReader?: unknown;
  stored?: unknown;
} = {}) {
  const db = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        organization_id: 'org1',
        role,
        is_active: true,
        expiration_time: null,
        organization: { is_active: true, attributes: { ai } },
      }),
    },
    userHome: {
      findFirst: jest.fn().mockResolvedValue(member ? { home_id: 'h1' } : null),
    },
    device: {
      findMany: jest.fn().mockResolvedValue([{ id: LIGHT, name: 'Luz salón' }]),
    },
  };
  const release = jest.fn();
  const mastra = {
    getAIProviderConfig: jest.fn((c: Record<string, unknown>) =>
      c && c.apiKey ? { ...c, enabled: c.enabled !== false } : null,
    ),
    lease: jest.fn().mockResolvedValue({
      mastra: {
        getAgent: (id: string) =>
          id === 'org-org1-plan-reader' ? planReader : agent,
      },
      release,
    }),
    generationOptions: () => ({ modelSettings: { temperature: 0 } }),
    extractUsage: (r: { usage?: Record<string, number> }) => {
      const promptTokens = Number(r.usage?.inputTokens ?? 0);
      const completionTokens = Number(r.usage?.outputTokens ?? 0);
      return {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      };
    },
    recordAiUsage: jest.fn().mockResolvedValue(undefined),
  };
  const cache = { getDel: jest.fn().mockResolvedValue(stored) };
  const svc = new LayoutAssistantService(
    mastra as never,
    db as never,
    cache as never,
  );
  return { svc, db, mastra, release, cache };
}

const request = (over: Record<string, unknown> = {}) => ({
  requestId: 'req-1',
  userId: 'u1',
  homeId: 'h1',
  message: 'Añade una planta',
  draft: emptyLayout('Baja'),
  selection: [],
  levelId: 'l0',
  locale: 'es',
  deviceKinds: { [LIGHT]: 'light' },
  ...over,
});

const collect = (svc: LayoutAssistantService, req: unknown) =>
  firstValueFrom(svc.run(req).pipe(toArray()));

describe('LayoutAssistantService', () => {
  it('streams the changes the agent makes, its words and the usage', async () => {
    const { model } = scripted([
      toolStep('add_level', { name: 'Primera' }),
      textStep('He añadido ', 'la primera planta.'),
    ]);
    const { svc, mastra, release } = setup({ agent: architect(model) });
    const chunks = await collect(svc, request());

    const types = chunks.map((c) => c.type);
    expect(types[0]).toBe('step');
    expect(types[1]).toBe('ops');
    expect(types.at(-1)).toBe('done');
    const ops = chunks.find((c) => c.type === 'ops') as Extract<
      AssistantChunk,
      { type: 'ops' }
    >;
    expect(ops.ops).toEqual([expect.objectContaining({ op: 'level.add' })]);
    const text = chunks
      .filter(
        (c): c is Extract<AssistantChunk, { type: 'text' }> =>
          c.type === 'text',
      )
      .map((c) => c.delta)
      .join('');
    expect(text).toBe('He añadido la primera planta.');
    expect(chunks.at(-1)).toMatchObject({
      type: 'done',
      usage: { promptTokens: 240, completionTokens: 60 },
    });
    expect(mastra.recordAiUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org1',
        userId: 'u1',
        conversationId: 'layout:h1',
        model: 'gpt-4.1',
        toolCalls: 1,
      }),
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('tells the model when a tool fails, and streams nothing for it', async () => {
    const { model } = scripted([
      toolStep('place_device', {
        deviceId: '7e6d5c4b-3a29-4817-a6f5-e4d3c2b1a090',
        roomId: 'r1',
      }),
      textStep('Ese dispositivo no es de esta casa.'),
    ]);
    const { svc } = setup({ agent: architect(model) });
    const chunks = await collect(svc, request());
    expect(chunks.some((c) => c.type === 'ops')).toBe(false);
    expect(chunks.at(-1)?.type).toBe('done');
  });

  it.each<[string, Parameters<typeof setup>[0], unknown, string]>([
    ['a USER', { role: 'USER' }, request(), 'FORBIDDEN'],
    ['a GUEST', { role: 'GUEST' }, request(), 'FORBIDDEN'],
    ['someone outside the home', { member: false }, request(), 'NOT_FOUND'],
    [
      'an organization without AI',
      { ai: { ...AI, enabled: false } },
      request(),
      'AI_DISABLED',
    ],
    [
      'a draft that does not validate',
      {},
      request({ draft: { levels: 3 } }),
      'INVALID_LAYOUT',
    ],
    [
      'a malformed request',
      {},
      request({ selection: ['../etc'] }),
      'INVALID_LAYOUT',
    ],
  ])('refuses %s before calling the model', async (_, opts, req, code) => {
    const { svc, mastra } = setup(opts);
    const chunks = await collect(svc, req);
    expect(chunks).toEqual([
      { type: 'error', code, message: expect.any(String) as string },
    ]);
    expect(mastra.lease).not.toHaveBeenCalled();
  });

  it('ends with an error chunk when the model fails, and frees the instance', async () => {
    const model = new MockLanguageModelV3({
      doStream: () => Promise.reject(new Error('provider down')),
    });
    const { svc, mastra, release } = setup({ agent: architect(model) });
    const logged = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const chunks = await collect(svc, request());
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      code: 'ASSISTANT_FAILED',
    });
    // The provider's message is logged and recorded, not shown.
    expect(JSON.stringify(chunks)).not.toMatch(/provider down/);
    expect(mastra.recordAiUsage).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.any(String) as string }),
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('ends with a timeout, not done, when the turn runs out of time', async () => {
    const model = new MockLanguageModelV3({
      doStream: (options: { abortSignal?: AbortSignal }) =>
        new Promise((_, reject) =>
          options.abortSignal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          ),
        ),
    });
    const { svc, mastra, release } = setup({ agent: architect(model) });
    svc.timing = { turnMs: 60, keepaliveMs: 10_000 };
    const chunks = await collect(svc, request());
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      code: 'ASSISTANT_TIMEOUT',
    });
    expect(chunks.some((c) => c.type === 'done')).toBe(false);
    const [row] = mastra.recordAiUsage.mock.calls.at(-1) as [
      { error?: string },
    ];
    expect(row.error).toEqual(expect.any(String));
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('says it is alive while the model thinks', async () => {
    const answer = scripted([textStep('Listo')]).model;
    const slow = new MockLanguageModelV3({
      doStream: async (options: Parameters<typeof answer.doStream>[0]) => {
        await new Promise((r) => setTimeout(r, 120));
        return answer.doStream(options);
      },
    });
    const { svc } = setup({ agent: architect(slow) });
    svc.timing = { turnMs: 10_000, keepaliveMs: 20 };
    const chunks = await collect(svc, request());
    const done = chunks.findIndex((c) => c.type === 'done');
    expect(done).toBeGreaterThan(0);
    expect(
      chunks.slice(0, done).filter((c) => c.type === 'keepalive').length,
    ).toBeGreaterThanOrEqual(2);
    // Nothing after the end.
    expect(chunks.slice(done + 1)).toEqual([]);
  });

  it('stops the model when the caller goes away', async () => {
    let seen: AbortSignal | undefined;
    const model = new MockLanguageModelV3({
      doStream: (options: { abortSignal?: AbortSignal }) => {
        seen = options.abortSignal;
        // A model that never answers until aborted.
        return new Promise((_, reject) =>
          options.abortSignal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          ),
        );
      },
    });
    const { svc, release } = setup({ agent: architect(model) });
    const sub = svc.run(request()).subscribe();
    for (let i = 0; i < 50 && !seen; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(seen).toBeDefined();
    sub.unsubscribe();
    expect(seen?.aborted).toBe(true);
    for (let i = 0; i < 50 && !release.mock.calls.length; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('LayoutAssistantService with a photo of a plan', () => {
  /** A model that records each call's prompt and answers in turn. */
  function recorded(steps: Part[][]) {
    const prompts: unknown[] = [];
    let i = 0;
    const model = new MockLanguageModelV3({
      doStream: (options: { prompt: unknown }) => {
        prompts.push(options.prompt);
        const step = steps[Math.min(i++, steps.length - 1)];
        return Promise.resolve({ stream: streamOf(step) as never });
      },
    });
    return { model, prompts };
  }
  /** The reader's model: one structured answer (generate → doGenerate). */
  function seeingModel(answer: unknown) {
    const prompts: unknown[] = [];
    const model = new MockLanguageModelV3({
      doGenerate: (options: { prompt: unknown }) => {
        prompts.push(options.prompt);
        return Promise.resolve({
          content: [{ type: 'text', text: JSON.stringify(answer) }],
          finishReason: { unified: 'stop', raw: undefined },
          usage: USAGE,
          warnings: [],
        } as never);
      },
    });
    return { model, prompts };
  }
  const PLAN = {
    rooms: [
      { name: 'Salón', kind: 'living', area: 24, adjacentTo: ['Cocina'] },
      { name: 'Cocina', kind: 'kitchen', area: 10, adjacentTo: ['Salón'] },
    ],
    notes: 'Two rooms.',
  };
  const withImage = () =>
    request({ imageKey: layoutImageKey('req-1'), message: 'Hazla así' });

  it('reads the image once and gives the architect the plan it read, not the image', async () => {
    const seeing = seeingModel(PLAN);
    const building = recorded([textStep('Hecho.')]);
    const planReader = reader(seeing.model);
    const generate = jest.spyOn(planReader, 'generate');
    const { svc, cache, mastra } = setup({
      planReader,
      agent: architect(building.model),
    });
    const chunks = await collect(svc, withImage());

    expect(cache.getDel).toHaveBeenCalledWith(layoutImageKey('req-1'));
    expect(chunks.at(-1)).toMatchObject({ type: 'done' });
    // The reader saw the image, with no memory.
    expect(JSON.stringify(seeing.prompts[0])).toContain('image/jpeg');
    const [, options] = generate.mock.calls[0] as unknown as [unknown, object];
    expect(options).not.toHaveProperty('memory');
    // The architect got the words and the plan, never the image.
    const told = JSON.stringify(building.prompts[0]);
    expect(told).toContain('Hazla así');
    expect(told).toContain('Plan read from the attached image');
    expect(told).toContain('Cocina');
    expect(told).not.toContain(IMAGE.data.slice(0, 16));
    expect(told).not.toContain('image/jpeg');
    // Two model calls, both recorded.
    expect(mastra.recordAiUsage).toHaveBeenCalledTimes(2);
  });

  it('ends with IMAGE_EXPIRED, calling no model, when the image is gone', async () => {
    const { svc, mastra } = setup({ stored: null });
    const chunks = await collect(svc, withImage());
    expect(chunks.filter((c) => c.type !== 'keepalive')).toEqual([
      expect.objectContaining({ type: 'error', code: 'IMAGE_EXPIRED' }),
    ]);
    expect(mastra.lease).not.toHaveBeenCalled();
  });

  it('refuses what Redis holds when it is not an image', async () => {
    const { svc } = setup({ stored: { mediaType: 'text/html', data: 'x' } });
    const chunks = await collect(svc, withImage());
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      code: 'IMAGE_EXPIRED',
    });
  });

  it('ends with IMAGE_UNREADABLE when the model cannot read it, and frees the instance', async () => {
    const failing = new MockLanguageModelV3({
      doGenerate: () =>
        Promise.reject(new Error('This model does not take images')),
    });
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { svc, release, mastra } = setup({ planReader: reader(failing) });
    const chunks = await collect(svc, withImage());
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      code: 'IMAGE_UNREADABLE',
    });
    expect(release).toHaveBeenCalledTimes(1);
    // One failed call, recorded once (by the plan reader).
    expect(mastra.recordAiUsage).toHaveBeenCalledTimes(1);
  });

  it('reads nothing from Redis without an image', async () => {
    const { svc, cache } = setup();
    await collect(svc, request());
    expect(cache.getDel).not.toHaveBeenCalled();
  });
});

describe('parseRun', () => {
  it('accepts the key of its own image only', () => {
    expect(
      parseRun(request({ imageKey: layoutImageKey('req-1') }))?.imageKey,
    ).toBe(layoutImageKey('req-1'));
    expect(parseRun(request({ imageKey: 'sess:abc' }))).toBeNull();
    expect(parseRun(request({ imageKey: layoutImageKey('req-2') }))).toBeNull();
  });

  it('accepts a well-formed request', () => {
    expect(parseRun(request())).toMatchObject({
      requestId: 'req-1',
      selection: [],
      deviceKinds: { [LIGHT]: 'light' },
    });
  });

  it.each([
    ['no message', { message: '' }],
    ['a long message', { message: 'x'.repeat(2001) }],
    ['a draft that is a list', { draft: [] }],
    [
      'too many selected ids',
      { selection: Array.from({ length: 51 }, (_, i) => `i${i}`) },
    ],
    ['a strange level id', { levelId: 'L 0' }],
    ['an unknown locale', { locale: 'de' }],
    ['device kinds keyed by names', { deviceKinds: { lamp: 'light' } }],
    ['device kinds as a list', { deviceKinds: ['light'] }],
  ])('refuses %s', (_, over) => {
    expect(parseRun(request(over))).toBeNull();
  });

  it('refuses what is not an object', () => {
    expect(parseRun(null)).toBeNull();
    expect(parseRun('run')).toBeNull();
  });
});

describe('turnContext', () => {
  const doc: HomeLayoutDoc = {
    ...emptyLayout('Baja'),
    rooms: [
      {
        id: 'r1',
        levelId: 'l0',
        name: 'Salón "grande"',
        kind: 'living',
        polygon: [
          [0, 0],
          [5, 0],
          [5, 4],
          [0, 4],
        ],
        floor: 'wood',
      },
    ],
  };

  it('names the language, the level and what is selected', () => {
    const note = turnContext(
      doc,
      { selection: ['r1', 'zz'], levelId: 'l0', locale: 'es' },
      new Date('2026-12-04T10:00:00Z'),
    );
    expect(note).toContain('Today is 2026-12-04.');
    expect(note).toContain('Spanish');
    expect(note).toContain('Level on screen: l0 "Baja".');
    expect(note).toContain('r1 (room "Salón  grande ", 20 m²)');
    expect(note).not.toContain('zz');
  });

  it('says nothing about a selection it does not know', () => {
    expect(turnContext(doc, { selection: ['zz'] })).not.toMatch(/Selected/);
  });
});
