/**
 * The design assistant's chunks, written to the browser as server-sent
 * events on the POST response: one `data:` line per chunk, a heartbeat
 * comment, always one final `done` or `error`, and nothing more once the
 * browser has gone.
 */
import { NatsStreamDeadlineError } from '@app/nats-client';
import type { AssistantChunk, AssistantStreamItem } from '@app/models';
import express from 'express';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { EventEmitter } from 'node:events';
import { Subject, TimeoutError, finalize, from, throwError } from 'rxjs';
import { streamAssistant, type SseResponse } from './assistant-sse';

function fakeRes() {
  const writes: string[] = [];
  const headers: Record<string, string> = {};
  const emitter = new EventEmitter();
  const res: SseResponse & {
    ended: boolean;
    code?: number;
    emit: (event: 'close') => void;
  } = {
    ended: false,
    on(event: 'close', listener: () => void) {
      emitter.on(event, listener);
      return res;
    },
    emit(event: 'close') {
      emitter.emit(event);
    },
    status(code: number) {
      res.code = code;
      return res;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    flushHeaders: jest.fn(),
    write(chunk: string) {
      writes.push(chunk);
      return true;
    },
    end() {
      res.ended = true;
    },
  };
  const events = () =>
    writes
      .filter((w) => w.startsWith('data: '))
      .map((w) => JSON.parse(w.slice(6)) as AssistantChunk);
  return { res, writes, headers, events };
}

const chunksOf = (...chunks: AssistantChunk[]) => from(chunks);

const DONE: AssistantChunk = {
  type: 'done',
  usage: { promptTokens: 1, completionTokens: 2 },
};

describe('streamAssistant', () => {
  it('writes each chunk as an event and ends after done', () => {
    const { res, headers, events, writes } = fakeRes();
    streamAssistant(
      chunksOf(
        { type: 'step', id: 's1', label: 'Salón' },
        { type: 'text', delta: 'Hola' },
        DONE,
      ),
      res,
    );
    expect(res.code).toBe(200);
    expect(headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(headers['cache-control']).toBe('no-store, no-transform');
    expect(headers['x-accel-buffering']).toBe('no');
    expect(events().map((e) => e.type)).toEqual(['step', 'text', 'done']);
    expect(writes.every((w) => w.endsWith('\n\n'))).toBe(true);
    expect(res.ended).toBe(true);
  });

  it('drops chunks it does not know, keepalives, and anything after the end', () => {
    const { res, events, writes } = fakeRes();
    streamAssistant(
      from<AssistantStreamItem[]>([
        { type: 'keepalive' },
        { type: 'script', src: 'x' } as unknown as AssistantChunk,
        DONE,
        { type: 'text', delta: 'late' },
      ]),
      res,
    );
    expect(events().map((e) => e.type)).toEqual(['done']);
    expect(writes.join('')).not.toContain('keepalive');
  });

  it.each([
    [
      'the NATS deadline',
      new NatsStreamDeadlineError('ai.layout.run', 1),
      'ASSISTANT_TIMEOUT',
    ],
    ['a silent ai-service', new TimeoutError(), 'ASSISTANT_TIMEOUT'],
    ['any other failure', new Error('boom'), 'ASSISTANT_FAILED'],
  ])('ends with an error event on %s', (_, error, code) => {
    const { res, events } = fakeRes();
    streamAssistant(
      throwError(() => error),
      res,
    );
    expect(events()).toEqual([
      { type: 'error', code, message: expect.any(String) as string },
    ]);
    expect(JSON.stringify(events())).not.toContain('boom');
    expect(res.ended).toBe(true);
  });

  it('says so when the stream ends without a result', () => {
    const { res, events } = fakeRes();
    streamAssistant(chunksOf({ type: 'text', delta: 'a' }), res);
    expect(events().at(-1)).toMatchObject({
      type: 'error',
      code: 'ASSISTANT_FAILED',
    });
  });

  it('keeps the connection alive and stops when the browser goes', () => {
    jest.useFakeTimers();
    try {
      const { res, writes } = fakeRes();
      const chunks = new Subject<AssistantChunk>();
      streamAssistant(chunks, res, { heartbeatMs: 1000 });
      jest.advanceTimersByTime(2500);
      expect(writes.filter((w) => w === ': ping\n\n')).toHaveLength(2);
      res.emit('close');
      expect(chunks.observed).toBe(false);
      const count = writes.length;
      jest.advanceTimersByTime(5000);
      chunks.next(DONE);
      expect(writes).toHaveLength(count);
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops when a real client hangs up after the body was read', async () => {
    // Node closes the request once its body is parsed, so only the
    // response's `close` says the browser went away.
    let unsubscribed!: () => void;
    const gone = new Promise<void>((resolve) => (unsubscribed = resolve));
    const app = express();
    app.use(express.json());
    app.post('/run', async (_req, res) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      streamAssistant(
        new Subject<AssistantChunk>().pipe(finalize(unsubscribed)),
        res,
      );
    });
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    try {
      const { port } = server.address() as AddressInfo;
      await new Promise<void>((resolve, reject) => {
        const req = request(
          {
            port,
            method: 'POST',
            path: '/run',
            headers: { 'content-type': 'application/json' },
          },
          (res) => {
            res.once('data', () => undefined);
            req.destroy();
            resolve();
          },
        );
        req.on('error', (e) => (req.destroyed ? undefined : reject(e)));
        req.end(JSON.stringify({ message: 'hola' }));
      });
      await Promise.race([
        gone,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('still subscribed')), 3000),
        ),
      ]);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
