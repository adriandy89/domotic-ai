/**
 * NatsClientService.stream(): a request answered with several replies (the
 * design assistant streams its steps). Chunks arrive in order; a silent
 * service or a run that goes on too long ends the stream with an error, and
 * leaving it releases the request.
 */
import type { ClientNats } from '@nestjs/microservices';
import { Observable, Subject, TimeoutError } from 'rxjs';
import {
  NatsClientService,
  NatsStreamDeadlineError,
} from './nats-client.service';

/** A NATS client whose request is answered by `replies`. */
function makeService() {
  const replies = new Subject<number>();
  let released = false;
  const send = jest.fn(
    () =>
      new Observable<number>((subscriber) => {
        const sub = replies.subscribe(subscriber);
        return () => {
          released = true;
          sub.unsubscribe();
        };
      }),
  );
  const client = { send } as unknown as ClientNats;
  const service = new NatsClientService(client);
  return { service, send, replies, isReleased: () => released };
}

describe('NatsClientService.stream', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('relays every reply in order and completes with the request', () => {
    const { service, send, replies } = makeService();
    const got: number[] = [];
    let done = false;
    service
      .stream<number>('ai.layout.run', { a: 1 })
      .subscribe({ next: (v) => got.push(v), complete: () => (done = true) });
    expect(send).toHaveBeenCalledWith('ai.layout.run', { a: 1 });
    replies.next(1);
    replies.next(2);
    replies.next(3);
    replies.complete();
    expect(got).toEqual([1, 2, 3]);
    expect(done).toBe(true);
  });

  it('fails when the service stays silent longer than idleMs', () => {
    const { service, replies } = makeService();
    let error: unknown;
    service
      .stream<number>('p', {}, { idleMs: 1_000, totalMs: 60_000 })
      .subscribe({
        error: (e: unknown) => {
          error = e;
        },
      });
    jest.advanceTimersByTime(900);
    replies.next(1); // a reply restarts the idle clock
    jest.advanceTimersByTime(900);
    expect(error).toBeUndefined();
    jest.advanceTimersByTime(200);
    expect(error).toBeInstanceOf(TimeoutError);
  });

  it('fails past totalMs even while replies keep coming', () => {
    const { service, replies, isReleased } = makeService();
    const got: number[] = [];
    let error: unknown;
    service
      .stream<number>('p', {}, { idleMs: 1_000, totalMs: 3_000 })
      .subscribe({
        next: (v) => got.push(v),
        error: (e: unknown) => {
          error = e;
        },
      });
    for (let i = 0; i < 5; i++) {
      jest.advanceTimersByTime(700);
      replies.next(i);
    }
    expect(error).toBeInstanceOf(NatsStreamDeadlineError);
    expect(got).toEqual([0, 1, 2, 3]);
    expect(isReleased()).toBe(true);
  });

  it('releases the request when the caller leaves', () => {
    const { service, replies, isReleased } = makeService();
    const sub = service.stream<number>('p', {}).subscribe();
    replies.next(1);
    sub.unsubscribe();
    expect(isReleased()).toBe(true);
    expect(replies.observed).toBe(false);
    // No timer is left behind to fire later.
    expect(jest.getTimerCount()).toBe(0);
  });
});
