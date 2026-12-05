import type { DisplayStreamEvent } from '@app/models';
import {
  HttpException,
  HttpStatus,
  Injectable,
  type MessageEvent,
} from '@nestjs/common';
import {
  defer,
  filter,
  finalize,
  interval,
  map,
  merge,
  Observable,
  takeUntil,
  throwError,
} from 'rxjs';
import { LiveEvent, LiveEventsService } from '../sse/live-events.service';
import { sessionRevoked$ } from '../sse/session-revoked';
import { DisplayPrincipal, DisplayTokenService } from './display-token.service';

/** Open streams per display token (a display needs one; one spare to reconnect). */
export const MAX_STREAMS_PER_TOKEN = 2;
const PING_MS = 15_000;
const RECHECK_MS = 15_000;

/**
 * A live event as a display may see it: only its home's device and home
 * events, never user events nor the recipients; a saved layout becomes
 * `display.model.changed` (fetch the snapshot again). Null for anything else.
 */
export function toDisplayEvent(
  event: LiveEvent,
  homeId: string,
): DisplayStreamEvent | null {
  const p = event.payload as Record<string, unknown> | null;
  if (!p || p.homeId !== homeId) return null;
  switch (event.topic) {
    case 'sensor.data':
      return {
        topic: 'sensor.data',
        payload: {
          deviceId: String(p.deviceId),
          timestamp:
            p.timestamp instanceof Date
              ? p.timestamp.toISOString()
              : (p.timestamp as string | number),
          data: (p.data ?? {}) as Record<string, unknown>,
        },
      };
    case 'device.availability':
      return {
        topic: 'device.availability',
        payload: { deviceId: String(p.deviceId), online: p.online === true },
      };
    case 'home.status':
      return {
        topic: 'home.status',
        payload: { connected: p.connected === true },
      };
    case 'home.layout.updated':
      return { topic: 'display.model.changed', payload: {} };
    default:
      return null;
  }
}

const tooMany = () =>
  new HttpException(
    'Too many open streams for this display',
    HttpStatus.TOO_MANY_REQUESTS,
  );

@Injectable()
export class DisplayStreamService {
  private readonly open = new Map<string, number>();

  constructor(
    private readonly live: LiveEventsService,
    private readonly tokens: DisplayTokenService,
  ) {}

  /** Throws 429 before the stream starts (a proper HTTP answer). */
  assertCanOpen(display: DisplayPrincipal): void {
    if ((this.open.get(display.tokenId) ?? 0) >= MAX_STREAMS_PER_TOKEN)
      throw tooMany();
  }

  /**
   * The display's stream. Its slot is taken on subscribe and freed when it
   * ends; it ends by itself once the token is revoked, its home disabled or
   * its organization deactivated (checked every 15 s, fail closed).
   */
  stream(display: DisplayPrincipal): Observable<MessageEvent> {
    const id = display.tokenId;
    return defer(() => {
      const count = this.open.get(id) ?? 0;
      if (count >= MAX_STREAMS_PER_TOKEN) return throwError(tooMany);
      this.open.set(id, count + 1);

      const events$ = this.live.events$.pipe(
        map((e) => toDisplayEvent(e, display.homeId)),
        filter((e): e is DisplayStreamEvent => e !== null),
      );
      const ping$ = interval(PING_MS).pipe(
        map((): DisplayStreamEvent => ({
          topic: 'ping',
          payload: { timestamp: Date.now() },
        })),
      );
      return merge(events$, ping$).pipe(
        map((event): MessageEvent => ({
          data: JSON.stringify(event),
          type: 'message',
          id: Date.now().toString(),
          retry: 5000,
        })),
        takeUntil(
          sessionRevoked$(() => this.tokens.stillValid(id), RECHECK_MS),
        ),
        finalize(() => {
          const left = (this.open.get(id) ?? 1) - 1;
          if (left > 0) this.open.set(id, left);
          else this.open.delete(id);
        }),
      );
    });
  }
}
