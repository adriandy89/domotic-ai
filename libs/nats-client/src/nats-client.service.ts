import { Inject, Injectable, Logger } from '@nestjs/common';
import { ClientNats } from '@nestjs/microservices';
import {
  Observable,
  catchError,
  firstValueFrom,
  throwError,
  timeout,
} from 'rxjs';

/** A streamed request went on longer than its overall cap. */
export class NatsStreamDeadlineError extends Error {
  constructor(
    readonly pattern: string,
    readonly totalMs: number,
  ) {
    super(`NATS stream ${pattern} exceeded ${totalMs} ms`);
    this.name = 'NatsStreamDeadlineError';
  }
}

export interface NatsStreamOptions {
  /** Longest wait for the first reply and between two replies. */
  idleMs?: number;
  /** Longest the whole stream may last. */
  totalMs?: number;
}

@Injectable()
export class NatsClientService {
  private readonly logger = new Logger(NatsClientService.name);
  constructor(@Inject('NATS_SERVICE') private readonly client: ClientNats) {}

  async sendMessage<TResult = unknown, TInput = unknown>(
    pattern: string,
    payload: TInput,
  ): Promise<TResult> {
    try {
      this.logger.debug(`📤 NATS SEND [${pattern}]`);

      return await firstValueFrom(
        this.client
          .send<TResult, typeof payload>(pattern, payload)
          .pipe(timeout(60_000)),
      );
    } catch (error: any) {
      this.logger.error(`Error sending message to ${pattern}:`, error);
      throw error;
    }
  }

  /**
   * A request answered with several replies: a `@MessagePattern` handler
   * that returns an Observable sends each value on the request's inbox, and
   * they arrive here in order until it completes. A service silent for
   * `idleMs`, or a stream longer than `totalMs`, ends with an error;
   * unsubscribing stops listening (the service is not told: it must bound
   * its own work).
   */
  stream<TChunk = unknown, TInput = unknown>(
    pattern: string,
    payload: TInput,
    { idleMs = 60_000, totalMs = 5 * 60_000 }: NatsStreamOptions = {},
  ): Observable<TChunk> {
    return new Observable<TChunk>((subscriber) => {
      this.logger.debug(`📡 NATS STREAM [${pattern}]`);
      const deadline = setTimeout(
        () => subscriber.error(new NatsStreamDeadlineError(pattern, totalMs)),
        totalMs,
      );
      const replies = this.client
        .send<TChunk, TInput>(pattern, payload)
        .pipe(timeout({ each: idleMs }))
        .subscribe(subscriber);
      return () => {
        clearTimeout(deadline);
        replies.unsubscribe();
      };
    });
  }

  async emit<TInput = unknown>(
    pattern: string,
    payload: TInput,
  ): Promise<void> {
    try {
      this.logger.debug(`📢 NATS EMIT [${pattern}]`);

      await firstValueFrom(
        this.client.emit(pattern, payload).pipe(
          timeout(60_000),
          catchError((err) => {
            this.logger.error(`Error emitting event to ${pattern}:`, err);
            return throwError(() => err);
          }),
        ),
      );
    } catch (error: any) {
      this.logger.error(`Error during emit to ${pattern}:`, error);
      throw error;
    }
  }
}
