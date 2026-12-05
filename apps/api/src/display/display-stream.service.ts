import { DbService } from '@app/db';
import { deviceView, viewDataKeys, type DisplayStreamEvent } from '@app/models';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type MessageEvent,
} from '@nestjs/common';
import {
  concatMap,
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
import { MAX_DEVICES } from './display-snapshot.service';
import { DisplayPrincipal, DisplayTokenService } from './display-token.service';

/** Open streams per display token (a display needs one; one spare to reconnect). */
export const MAX_STREAMS_PER_TOKEN = 2;
const PING_MS = 15_000;
const RECHECK_MS = 15_000;
/** The devices a stream shows are read again this often… */
const DEVICES_REFRESH_MS = 5 * 60_000;
/** …and, for a device it does not know yet, at most this often. */
const DEVICES_RETRY_MS = 5_000;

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

/** What a display shows of each device: the keys of its view. */
type DeviceKeys = Map<string, Set<string>>;

/**
 * The device part of a display event as the snapshot would show it: only
 * the values its view shows (a `sensor.data` left with none is dropped);
 * nothing of a device it does not show (disabled, another home, unknown).
 */
export function scopeDeviceEvent(
  event: DisplayStreamEvent,
  devices: DeviceKeys,
): DisplayStreamEvent | null {
  if (event.topic === 'device.availability')
    return devices.has(event.payload.deviceId) ? event : null;
  if (event.topic !== 'sensor.data') return event;
  const keys = devices.get(event.payload.deviceId);
  if (!keys) return null;
  const data = Object.fromEntries(
    Object.entries(event.payload.data).filter(([k]) => keys.has(k)),
  );
  if (Object.keys(data).length === 0) return null;
  return { topic: 'sensor.data', payload: { ...event.payload, data } };
}

const tooMany = () =>
  new HttpException(
    'Too many open streams for this display',
    HttpStatus.TOO_MANY_REQUESTS,
  );

@Injectable()
export class DisplayStreamService {
  private readonly logger = new Logger(DisplayStreamService.name);
  private readonly open = new Map<string, number>();

  constructor(
    private readonly live: LiveEventsService,
    private readonly tokens: DisplayTokenService,
    private readonly db: DbService,
  ) {}

  /** The devices the display's snapshot shows, with the keys of each view. */
  private async deviceKeys(display: DisplayPrincipal): Promise<DeviceKeys> {
    const rows = await this.db.device.findMany({
      where: {
        organization_id: display.organizationId,
        home_id: display.homeId,
        disabled: false,
      },
      orderBy: { name: 'asc' },
      take: MAX_DEVICES,
      select: { id: true, protocol: true, attributes: true, category: true },
    });
    return new Map(
      rows.map((d) => [
        d.id,
        new Set(
          viewDataKeys(
            deviceView({
              protocol: d.protocol,
              attributes: d.attributes,
              category: d.category,
            }),
          ),
        ),
      ]),
    );
  }

  /**
   * Scopes a stream's device events to what its snapshot shows. The devices
   * are read on the first device event, again after a model change, every
   * 5 minutes and (at most every 5 s) for a device not seen yet. While they
   * cannot be read, device events are dropped (fail closed).
   */
  private deviceScope(display: DisplayPrincipal) {
    let devices: DeviceKeys | null = null;
    let readAt = 0;
    let stale = false;
    return async (
      event: DisplayStreamEvent,
    ): Promise<DisplayStreamEvent | null> => {
      if (event.topic === 'display.model.changed') {
        stale = true;
        return event;
      }
      if (
        event.topic !== 'sensor.data' &&
        event.topic !== 'device.availability'
      )
        return event;
      const now = Date.now();
      const due =
        stale ||
        !devices ||
        now - readAt >= DEVICES_REFRESH_MS ||
        !devices.has(event.payload.deviceId);
      if (due && (stale || now - readAt >= DEVICES_RETRY_MS)) {
        readAt = now;
        stale = false;
        try {
          devices = await this.deviceKeys(display);
        } catch (err) {
          devices = null;
          this.logger.warn(
            `display=${display.tokenId}: devices unreadable, device events dropped: ${(err as Error).message}`,
          );
        }
      }
      return devices ? scopeDeviceEvent(event, devices) : null;
    };
  }

  /** Throws 429 before the stream starts (a proper HTTP answer). */
  assertCanOpen(display: DisplayPrincipal): void {
    if ((this.open.get(display.tokenId) ?? 0) >= MAX_STREAMS_PER_TOKEN)
      throw tooMany();
  }

  /**
   * The display's stream. Its slot is taken on subscribe and freed when it
   * ends; it ends by itself once the token is revoked, its home disabled or
   * its organization deactivated (checked every 15 s, fail closed). Device
   * events carry only what the snapshot shows (`scopeDeviceEvent`).
   */
  stream(display: DisplayPrincipal): Observable<MessageEvent> {
    const id = display.tokenId;
    return defer(() => {
      const count = this.open.get(id) ?? 0;
      if (count >= MAX_STREAMS_PER_TOKEN) return throwError(tooMany);
      this.open.set(id, count + 1);

      const scope = this.deviceScope(display);
      const events$ = this.live.events$.pipe(
        map((e) => toDisplayEvent(e, display.homeId)),
        filter((e): e is DisplayStreamEvent => e !== null),
        concatMap(scope),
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
