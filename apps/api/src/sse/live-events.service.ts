import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

/** An event for live streams: a topic and its payload (with recipients). */
export interface LiveEvent<T = any> {
  topic: string;
  payload: T;
}

/**
 * The API's live events (sensor data, availability, home status, layout
 * saves, user events), fed by SSEController's NATS handlers. Every stream
 * filters it for its own audience: the users' SSE and the displays'.
 */
@Injectable()
export class LiveEventsService implements OnModuleDestroy {
  private readonly subject = new Subject<LiveEvent>();
  readonly events$: Observable<LiveEvent> = this.subject.asObservable();

  publish(event: LiveEvent): void {
    this.subject.next(event);
  }

  onModuleDestroy(): void {
    this.subject.complete();
  }
}
