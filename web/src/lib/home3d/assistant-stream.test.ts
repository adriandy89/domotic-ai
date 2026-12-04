import { describe, expect, it, vi } from 'vitest';
import {
  assistantErrorKind,
  parseSse,
  runAssistant,
  type AssistantChunk,
} from './assistant-stream';

const DONE = {
  type: 'done',
  usage: { promptTokens: 1, completionTokens: 2 },
};
const event = (c: unknown) => `data: ${JSON.stringify(c)}\n\n`;

describe('parseSse', () => {
  it('reads every complete event and keeps the rest', () => {
    const text =
      event({ type: 'text', delta: 'Ho' }) + event(DONE) + 'data: {"ty';
    const { chunks, rest } = parseSse(text);
    expect(chunks).toEqual([{ type: 'text', delta: 'Ho' }, DONE]);
    expect(rest).toBe('data: {"ty');
  });

  it('skips comments, heartbeats, broken JSON and unknown chunks', () => {
    const text =
      ': ping\n\n' +
      'data: not json\n\n' +
      event({ type: 'script', src: 'x' }) +
      event({ type: 'ops', stepId: 's1', ops: 'nope' }) +
      event({ type: 'step', id: 's1', label: 'Salón' });
    expect(parseSse(text).chunks).toEqual([
      { type: 'step', id: 's1', label: 'Salón' },
    ]);
  });

  it('accepts CRLF line ends and data split over lines', () => {
    const text = 'data: {"type":"text",\r\ndata: "delta":"a"}\r\n\r\n';
    expect(parseSse(text).chunks).toEqual([{ type: 'text', delta: 'a' }]);
  });
});

/** A fetch whose body arrives in the given pieces. */
function fetchWith(pieces: string[], status = 200, json?: unknown) {
  const encoder = new TextEncoder();
  return vi.fn<typeof fetch>(async () => {
    if (status !== 200) {
      return new Response(JSON.stringify(json ?? {}), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of pieces) c.enqueue(encoder.encode(p));
        c.close();
      },
    });
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
}

const BODY = {
  message: 'Un piso',
  draft: {},
  baseVersion: 0,
  selection: [],
  locale: 'es' as const,
  deviceKinds: {},
};

describe('runAssistant', () => {
  it('posts the message with the session cookie and streams the chunks', async () => {
    const whole =
      event({ type: 'step', id: 's1', label: 'Salón 24 m²' }) +
      event({ type: 'text', delta: 'Listo' }) +
      event(DONE);
    // Cut anywhere: inside an event and inside a multi-byte character.
    const bytes = whole.indexOf('²');
    const fetchImpl = fetchWith([
      whole.slice(0, 10),
      whole.slice(10, bytes),
      whole.slice(bytes),
    ]);
    const seen: AssistantChunk[] = [];
    const res = await runAssistant({
      homeId: 'h/1',
      body: BODY,
      onChunk: (c) => seen.push(c),
      fetchImpl,
      baseUrl: 'https://api.test/api/v1',
    });
    expect(res).toEqual({ ok: true });
    expect(seen.map((c) => c.type)).toEqual(['step', 'text', 'done']);
    expect(seen[0]).toMatchObject({ label: 'Salón 24 m²' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.test/api/v1/homes/h%2F1/layout/assistant');
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(JSON.parse(String(init?.body))).toEqual(BODY);
  });

  it.each([
    [429, { code: 'AI_LAYOUT_DAILY_LIMIT' }, 'limit'],
    [429, {}, 'rateLimited'],
    [403, { code: 'AI_DISABLED' }, 'disabled'],
    [403, { code: 'FORBIDDEN' }, 'forbidden'],
    [401, {}, 'forbidden'],
    [404, {}, 'notFound'],
    [400, { code: 'INVALID_LAYOUT' }, 'invalid'],
    [413, {}, 'invalid'],
    [503, {}, 'network'],
  ])('reads an HTTP %i (%j) as %s', async (status, json, kind) => {
    const res = await runAssistant({
      homeId: 'h1',
      body: BODY,
      onChunk: () => undefined,
      fetchImpl: fetchWith([], status, json),
      baseUrl: '/api/v1',
    });
    expect(res).toEqual({ ok: false, error: { kind } });
  });

  it('reads a network failure and a cancel', async () => {
    const down = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(
      await runAssistant({
        homeId: 'h1',
        body: BODY,
        onChunk: () => undefined,
        fetchImpl: down,
        baseUrl: '/api/v1',
      }),
    ).toEqual({ ok: false, error: { kind: 'network' } });
    const aborted = vi.fn(() =>
      Promise.reject(new DOMException('Aborted', 'AbortError')),
    );
    expect(
      await runAssistant({
        homeId: 'h1',
        body: BODY,
        onChunk: () => undefined,
        fetchImpl: aborted,
        baseUrl: '/api/v1',
      }),
    ).toEqual({ ok: false, error: { kind: 'cancelled' } });
  });
});

describe('assistantErrorKind', () => {
  it('maps the codes of a stream error chunk', () => {
    expect(assistantErrorKind('AI_DISABLED')).toBe('disabled');
    expect(assistantErrorKind('ASSISTANT_TIMEOUT')).toBe('timeout');
    expect(assistantErrorKind('INVALID_LAYOUT')).toBe('invalid');
    expect(assistantErrorKind('FORBIDDEN')).toBe('forbidden');
    expect(assistantErrorKind('IMAGE_EXPIRED')).toBe('imageExpired');
    expect(assistantErrorKind('IMAGE_UNREADABLE')).toBe('imageUnreadable');
    expect(assistantErrorKind('anything')).toBe('failed');
  });
});
