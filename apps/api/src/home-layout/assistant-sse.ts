import { NatsStreamDeadlineError } from '@app/nats-client';
import {
  ASSISTANT_CHUNK_TYPES,
  ASSISTANT_ERRORS,
  type AssistantChunk,
  type AssistantStreamItem,
} from '@app/models';
import { Subscription, type Observable } from 'rxjs';

/** What `streamAssistant` needs of an Express response. */
export interface SseResponse {
  status(code: number): unknown;
  setHeader(name: string, value: string): unknown;
  flushHeaders?(): void;
  write(chunk: string): boolean;
  end(): void;
  on(event: 'close', listener: () => void): unknown;
}

const isChunk = (c: unknown): c is AssistantChunk =>
  !!c &&
  typeof c === 'object' &&
  (ASSISTANT_CHUNK_TYPES as readonly unknown[]).includes(
    (c as { type?: unknown }).type,
  );

const isTimeout = (error: unknown) =>
  error instanceof NatsStreamDeadlineError ||
  (error instanceof Error && error.name === 'TimeoutError');

/**
 * Writes a design-assistant turn to the browser as server-sent events on
 * the POST response: `data: <chunk JSON>` per chunk, a `: ping` comment
 * every `heartbeatMs` so proxies keep the connection, and always exactly
 * one final `done` or `error` (a failure's details stay in the logs).
 * ai-service's keepalives only keep the NATS stream open: not sent on.
 * When the browser goes away it stops listening and writes nothing more.
 * That is the response's `close`: the request's fires as soon as its body
 * has been read.
 */
export function streamAssistant(
  chunks$: Observable<AssistantStreamItem>,
  res: SseResponse,
  { heartbeatMs = 15_000 }: { heartbeatMs?: number } = {},
): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // nginx and friends: do not buffer the stream.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let ended = false;
  let settled = false;
  // Unsubscribing it stops the stream, even before it is filled in.
  const sub = new Subscription();
  const beat = setInterval(() => {
    if (!ended) res.write(': ping\n\n');
  }, heartbeatMs);
  beat.unref?.();

  const send = (chunk: AssistantChunk) => {
    if (ended || settled) return;
    if (chunk.type === 'done' || chunk.type === 'error') settled = true;
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  };
  const stop = () => {
    if (ended) return;
    ended = true;
    clearInterval(beat);
    sub.unsubscribe();
  };
  const finish = () => {
    if (ended) return;
    stop();
    res.end();
  };

  sub.add(
    chunks$.subscribe({
      next: (chunk) => {
        if (isChunk(chunk)) send(chunk);
      },
      error: (error: unknown) => {
        send(
          isTimeout(error)
            ? {
                type: 'error',
                code: ASSISTANT_ERRORS.timeout,
                message: 'The assistant took too long',
              }
            : {
                type: 'error',
                code: ASSISTANT_ERRORS.failed,
                message: 'The assistant could not finish',
              },
        );
        finish();
      },
      complete: () => {
        send({
          type: 'error',
          code: ASSISTANT_ERRORS.failed,
          message: 'The assistant stopped without finishing',
        });
        finish();
      },
    }),
  );
  res.on('close', stop);
}
