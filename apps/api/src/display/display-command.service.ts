import { CacheService } from '@app/cache';
import { DbService } from '@app/db';
import {
  commandRefusal,
  displayCommandRequestSchema,
  getAdapter,
  type DeviceAction,
  type DisplayCommandResponse,
} from '@app/models';
import { NatsClientService } from '@app/nats-client';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { DisplayPrincipal } from './display-token.service';

/** A retried request id within this window gets the first answer back. */
const DEDUP_TTL_SECONDS = 60;

type Stored = { pending: true } | { result: DisplayCommandResponse };

/** mqtt-core's answer to `mqtt-core.publish-command`. */
interface PublishResult {
  ok: boolean;
  code?: string;
  error?: string;
}

function actionsOf(protocol: string, attributes: unknown): DeviceAction[] {
  try {
    return getAdapter(protocol).getAvailableActions(attributes);
  } catch {
    return [];
  }
}

/** A display sends absolute values: a toggle could flip twice on a retry. */
const isToggle = (value: unknown) =>
  typeof value === 'string' && value.trim().toLowerCase() === 'toggle';

/**
 * Commands from a display: its home's devices only, within its permissions,
 * with the same fail-closed rule as the REST API (`commandRefusal`), then
 * mqtt-core validates and publishes them as `source: 'display'`.
 */
@Injectable()
export class DisplayCommandService {
  private readonly logger = new Logger(DisplayCommandService.name);

  constructor(
    private readonly db: DbService,
    private readonly cache: CacheService,
    private readonly nats: NatsClientService,
  ) {}

  async execute(
    display: DisplayPrincipal,
    body: unknown,
  ): Promise<DisplayCommandResponse> {
    const parsed = displayCommandRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: parsed.error.issues
          .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
          .join('; '),
      });
    }
    const { requestId, deviceId, command } = parsed.data;

    const key = `display:cmd:${display.tokenId}:${requestId}`;
    const fresh = await this.cache.setnx<Stored>(
      key,
      { pending: true },
      DEDUP_TTL_SECONDS,
    );
    if (!fresh) {
      const prior = await this.cache.get<Stored>(key);
      if (prior && 'result' in prior) return prior.result;
      if (prior && 'pending' in prior) {
        return {
          requestId,
          ok: false,
          code: 'IN_PROGRESS',
          error: 'This request is still being handled',
        };
      }
      // Redis unavailable: go on without the dedup. The values are absolute,
      // so sending one twice changes nothing.
      this.logger.warn(`display ${display.tokenId}: command dedup unavailable`);
    }

    let result: DisplayCommandResponse;
    try {
      result = await this.run(display, requestId, deviceId, command);
    } catch (err) {
      this.logger.error(
        `display ${display.tokenId}: command ${requestId} failed: ${(err as Error).message}`,
      );
      // Not sent, or not known to be: let the display retry the same request.
      await this.cache.del(key);
      return {
        requestId,
        ok: false,
        code: 'PUBLISH_FAILED',
        error: 'The command could not be sent',
      };
    }
    await this.cache.set<Stored>(key, { result }, DEDUP_TTL_SECONDS);
    return result;
  }

  private async run(
    display: DisplayPrincipal,
    requestId: string,
    deviceId: string,
    command: Record<string, unknown>,
  ): Promise<DisplayCommandResponse> {
    const refuse = (code: string, error: string): DisplayCommandResponse => ({
      requestId,
      ok: false,
      code,
      error,
    });

    if (Object.values(command).some(isToggle)) {
      return refuse(
        'INVALID_COMMAND',
        'A display sends absolute values (ON/OFF), never a toggle',
      );
    }
    const device = await this.db.device.findFirst({
      where: {
        id: deviceId,
        organization_id: display.organizationId,
        home_id: display.homeId,
        disabled: false,
      },
      select: { unique_id: true, name: true, protocol: true, attributes: true },
    });
    if (!device) {
      return refuse(
        'DEVICE_NOT_FOUND',
        'Device not found, disabled or not in this home',
      );
    }

    const refusal = commandRefusal({
      mayControl: display.allowControl,
      mayCritical: display.allowCritical,
      actions: () => actionsOf(device.protocol, device.attributes),
      command,
    });
    if (refusal?.reason === 'NO_CONTROL') {
      return refuse(
        'FORBIDDEN_CONTROL',
        'This display may not control devices',
      );
    }
    if (refusal?.reason === 'UNKNOWN_ACTIONS') {
      return refuse(
        'FORBIDDEN_CRITICAL',
        `This display may not control ${device.name}: its actions are not known`,
      );
    }
    if (refusal?.reason === 'CRITICAL') {
      return refuse(
        'FORBIDDEN_CRITICAL',
        `This display may not operate locks and sirens (${refusal.keys.join(', ')} of ${device.name})`,
      );
    }

    const published = await this.nats.sendMessage<
      PublishResult,
      {
        homeUniqueId: string;
        deviceUniqueId: string;
        organizationId: string;
        command: Record<string, unknown>;
        source: 'display';
        displayTokenId: string;
      }
    >('mqtt-core.publish-command', {
      homeUniqueId: display.homeUniqueId,
      deviceUniqueId: device.unique_id,
      organizationId: display.organizationId,
      command,
      source: 'display',
      displayTokenId: display.tokenId,
    });
    const result: DisplayCommandResponse = {
      requestId,
      ok: published.ok === true,
    };
    if (published.code) result.code = published.code;
    if (published.error) result.error = published.error;
    return result;
  }
}
