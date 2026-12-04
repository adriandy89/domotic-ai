import {
  Controller,
  Logger,
  MessageEvent,
  OnModuleDestroy,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

import { EventPattern, Payload } from '@nestjs/microservices';
import { ApiTags } from '@nestjs/swagger';
import {
  filter,
  interval,
  map,
  merge,
  Observable,
  Subject,
  takeUntil,
} from 'rxjs';
import { AuthenticatedGuard, AuthService, GetUserInfo } from '../auth';
import { NoRateLimit } from '../security/rate-limit';
import { sessionRevoked$ } from './session-revoked';
import type {
  IDeviceAvailability,
  IHomeConnectedEvent,
  ISensorData,
  IUserSensorNotification,
  SessionUser,
} from '@app/models';

/** A home's 3D layout was saved (HomeLayoutService); never carries the layout. */
interface IHomeLayoutUpdated {
  homeId: string;
  version: number;
  userIds: string[];
}

// Message interface with topic-based routing
interface IMessage<T> {
  topic: string;
  payload: T;
}

@ApiTags('SSE')
@Controller('sse')
export class SSEController implements OnModuleDestroy {
  // Unified subject for all messages with topic-based routing
  private messageSubject = new Subject<IMessage<any>>();

  // Observable that SSE clients can subscribe to
  public message$ = this.messageSubject.asObservable();

  // Observable for sending pings every 15 seconds
  private ping$: Observable<MessageEvent>;

  private readonly logger = new Logger(SSEController.name);

  constructor(private readonly authService: AuthService) {
    this.ping$ = interval(15000).pipe(
      map(() => ({
        data: JSON.stringify({
          topic: 'ping',
          payload: { timestamp: Date.now() },
        }),
        type: 'message',
        id: new Date().getTime().toString(),
      })),
    );
  }

  onModuleDestroy() {
    // Complete subjects to prevent memory leaks
    this.messageSubject.complete();
    this.logger.log(
      'SSEController: All streams and subjects cleaned up on module destroy.',
    );
  }

  // ? Unified SSE Stream --------------------------------------------------------------

  // The live sensor data: never rate limited.
  @UseGuards(AuthenticatedGuard)
  @NoRateLimit()
  @Sse('stream')
  stream(
    @GetUserInfo() user: SessionUser,
    @Req() req: Request,
  ): Observable<MessageEvent> {
    this.logger.log(`User ${user.id} connected to unified SSE stream`);
    const currentSessionId = (req as any).sessionID;

    const dataStream$ = this.message$.pipe(
      // Filter messages based on userIds in payload
      filter((message) => {
        try {
          // Permission check based on topic using userIds from payload
          let hasPermission = false;

          switch (message.topic) {
            case 'sensor.data':
              const sensorData = message.payload as ISensorData;
              // Check if user is in the userIds array
              hasPermission = sensorData.userIds?.includes(user.id) ?? false;
              break;

            case 'home.status':
              const homeStatus = message.payload as IHomeConnectedEvent;
              // Check if user is in the userIds array
              hasPermission = homeStatus.userIds?.includes(user.id) ?? false;
              break;

            case 'device.availability':
              const deviceAvailability =
                message.payload as IDeviceAvailability;
              // Check if user is in the userIds array
              hasPermission =
                deviceAvailability.userIds?.includes(user.id) ?? false;
              break;

            case 'user.sensor-notification':
              const userSensorNotification =
                message.payload as IUserSensorNotification;
              // Check if notification is for this user
              hasPermission = userSensorNotification.user.id === user.id;
              break;

            case 'home.layout.updated':
              // A saved 3D layout: the members of that home only.
              hasPermission =
                (message.payload as IHomeLayoutUpdated).userIds?.includes(
                  user.id,
                ) ?? false;
              break;

            case 'user.attributes.updated':
              const userAttributesUpdated = message.payload as {
                userId: string;
              };
              hasPermission = userAttributesUpdated.userId === user.id;
              break;

            case 'user.session.revoked':
              const sessionRevoked = message.payload as {
                userId: string;
                excludedSessionId: string;
              };
              // Only send if userId matches AND session ID is NOT the excluded one
              // We want to notify all *other* sessions
              hasPermission =
                sessionRevoked.userId === user.id &&
                sessionRevoked.excludedSessionId !== currentSessionId;
              break;

            default:
              this.logger.warn(`Unknown topic: ${message.topic}`);
              return false;
          }

          this.logger.debug(
            `STREAM: User ${user.id} permission check for topic ${message.topic}: ${hasPermission}`,
          );

          return hasPermission;
        } catch (error: any) {
          this.logger.error(
            `Permission check error for user ${user.id}:`,
            error,
          );
          return false;
        }
      }),
      map((message: IMessage<any>) => {
        // Remove sensitive fields before sending to frontend
        const { userIds, ...sanitizedPayload } = message.payload;
        return {
          data: JSON.stringify({
            topic: message.topic,
            payload: sanitizedPayload,
          }),
          id: new Date().getTime().toString(),
          retry: 5000,
          type: 'message',
        };
      }),
    );

    // Re-checked with the ping: a disabled or deleted user loses the stream.
    return merge(dataStream$, this.ping$).pipe(
      takeUntil(
        sessionRevoked$(() => this.authService.sessionAccess(user.id), 15000),
      ),
    );
  }

  // ? Event Handlers --------------------------------------------------------------

  @EventPattern('mqtt-core.sensor.data')
  async handleNewSensorData(@Payload() payload: ISensorData) {
    this.logger.log(
      `Received mqtt-core.sensor.data: ${JSON.stringify(payload)}`,
    );
    this.messageSubject.next({
      topic: 'sensor.data',
      payload,
    });
  }

  @EventPattern('mqtt-core.home.connected')
  async handleHomeStatusUpdate(
    @Payload()
    payload: IHomeConnectedEvent,
  ) {
    this.logger.log(
      `Received mqtt-core.home.connected: ${JSON.stringify(payload)}`,
    );
    this.messageSubject.next({
      topic: 'home.status',
      payload,
    });
  }

  @EventPattern('mqtt-core.device.availability')
  async handleDeviceAvailability(@Payload() payload: IDeviceAvailability) {
    this.logger.log(
      `Received mqtt-core.device.availability: ${JSON.stringify(payload)}`,
    );
    this.messageSubject.next({
      topic: 'device.availability',
      payload,
    });
  }

  @EventPattern('home.layout.updated')
  handleHomeLayoutUpdated(@Payload() payload: IHomeLayoutUpdated): void {
    this.logger.log(
      `Received home.layout.updated: home ${payload?.homeId} v${payload?.version}`,
    );
    this.messageSubject.next({
      topic: 'home.layout.updated',
      payload,
    });
  }

  @EventPattern('user.attributes.updated')
  async handleUserAttributesUpdated(@Payload() payload: { userId: string }) {
    this.logger.log(
      `Received user.attributes.updated: ${JSON.stringify(payload)}`,
    );
    this.messageSubject.next({
      topic: 'user.attributes.updated',
      payload,
    });
  }

  @EventPattern('user.session.revoked')
  async handleUserSessionRevoked(
    @Payload() payload: { userId: string; excludedSessionId: string },
  ) {
    this.logger.log(
      `Received user.session.revoked: ${JSON.stringify(payload)}`,
    );
    this.messageSubject.next({
      topic: 'user.session.revoked',
      payload,
    });
  }
}
