import { CacheService } from '@app/cache';
import { DbService } from '@app/db';
import { validateLayout } from '@app/home-layout';
import {
  ASSISTANT_ERRORS,
  LAYOUT_IMAGE_TTL_S,
  layoutImageKey,
  mayEditLayout,
  type AssistantStreamItem,
  type LayoutAssistantDto,
  type LayoutAssistantRun,
  type SessionUser,
} from '@app/models';
import { NatsClientService } from '@app/nats-client';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { finalize, type Observable } from 'rxjs';
import { secondsUntilUtcMidnight } from '../ai/ai.service';

/** Messages a user may send to the design assistant per UTC day. */
export const AI_LAYOUT_DAILY_MESSAGES = 60;
/** ai-service may stay silent this long (a slow model call)… */
const IDLE_MS = 90_000;
/** …and a turn runs this long at most (ai-service stops at 5 minutes). */
const TOTAL_MS = 6 * 60_000;

/** The user has spent today's design-assistant messages. */
export class LayoutQuotaError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('Design assistant daily message limit reached');
  }
}

/**
 * The API side of the 3D editor's design assistant: checks a message
 * before any model is called (role, membership, AI enabled, the draft and
 * its devices, the daily count — in that order, so a refused message spends
 * nothing), keeps an attached image for ai-service, and streams the turn
 * from ai-service. ai-service checks the user, the home and the draft
 * again.
 */
@Injectable()
export class HomeLayoutAssistantService {
  constructor(
    private readonly db: DbService,
    private readonly cache: CacheService,
    private readonly nats: NatsClientService,
  ) {}

  async prepare(
    homeId: string,
    user: SessionUser,
    body: LayoutAssistantDto,
  ): Promise<LayoutAssistantRun> {
    if (!mayEditLayout(user?.role)) {
      throw new ForbiddenException({
        code: ASSISTANT_ERRORS.forbidden,
        message: 'Only managers can use the design assistant',
      });
    }
    if (!homeId || !user.id || !user.organization_id) {
      throw new NotFoundException('Home not found');
    }
    const member = await this.db.userHome.findFirst({
      where: {
        user_id: user.id,
        home_id: homeId,
        home: { organization_id: user.organization_id },
      },
      select: { home_id: true },
    });
    if (!member) throw new NotFoundException('Home not found');

    const org = await this.db.organization.findUnique({
      where: { id: user.organization_id },
      select: { attributes: true },
    });
    const attributes = org?.attributes as Record<string, unknown> | null;
    const ai = attributes?.['ai'] as Record<string, unknown> | undefined;
    if (!ai || ai['enabled'] !== true) {
      throw new ForbiddenException({
        code: ASSISTANT_ERRORS.disabled,
        message: 'AI is not enabled for your organization',
      });
    }

    const check = validateLayout(body.draft, { warnings: false });
    if (!check.ok) {
      throw new BadRequestException({
        code: ASSISTANT_ERRORS.invalid,
        message: 'The draft is not a valid layout',
        errors: check.errors.slice(0, 5),
      });
    }
    // As when saving: placed devices must be this home's. The editor drops
    // the placements of devices it no longer has before asking.
    const deviceIds = [...new Set(check.doc.devices.map((d) => d.deviceId))];
    if (deviceIds.length > 0) {
      const found = await this.db.device.findMany({
        where: {
          id: { in: deviceIds },
          home_id: homeId,
          organization_id: user.organization_id,
        },
        select: { id: true },
      });
      const mine = new Set(found.map((d) => d.id));
      const foreign = deviceIds.filter((id) => !mine.has(id));
      if (foreign.length > 0) {
        throw new BadRequestException({
          code: 'FOREIGN_DEVICE',
          message: 'Every placed device must belong to this home',
          deviceIds: foreign,
        });
      }
    }

    const requestId = randomUUID();
    // A photo of a plan is too big for NATS: it waits in Redis for its
    // turn, under a key ai-service reads (and deletes) once. Kept before
    // the message is counted, so a 503 here spends nothing.
    let imageKey: string | undefined;
    if (body.image) {
      imageKey = layoutImageKey(requestId);
      const stored = await this.cache.setnx(
        imageKey,
        { mediaType: body.image.mediaType, data: body.image.data },
        LAYOUT_IMAGE_TTL_S,
      );
      if (!stored) {
        throw new ServiceUnavailableException('The image could not be kept');
      }
    }

    const now = new Date();
    try {
      // Shared by every API process and kept across restarts (Redis).
      const used = await this.cache.incrWithExpire(
        `ai:layout:daily:${user.id}:${now.toISOString().slice(0, 10)}`,
        2 * 24 * 3600,
      );
      if (used < 0) {
        // No model call that cannot be counted.
        throw new ServiceUnavailableException('AI usage counter unavailable');
      }
      if (used > AI_LAYOUT_DAILY_MESSAGES) {
        throw new LayoutQuotaError(secondsUntilUtcMidnight(now));
      }
    } catch (error) {
      // A refused message leaves no image behind in the shared Redis.
      if (imageKey) await this.cache.del(imageKey);
      throw error;
    }

    return {
      requestId,
      userId: user.id,
      homeId,
      message: body.message,
      draft: body.draft,
      selection: body.selection ?? [],
      ...(body.levelId ? { levelId: body.levelId } : {}),
      ...(body.locale ? { locale: body.locale } : {}),
      deviceKinds: body.deviceKinds ?? {},
      ...(imageKey ? { imageKey } : {}),
    };
  }

  /** The turn's chunks, as ai-service sends them. */
  stream(run: LayoutAssistantRun): Observable<AssistantStreamItem> {
    const turn = this.nats.stream<AssistantStreamItem, LayoutAssistantRun>(
      'ai.layout.run',
      run,
      { idleMs: IDLE_MS, totalMs: TOTAL_MS },
    );
    const { imageKey } = run;
    if (!imageKey) return turn;
    // ai-service deletes the image when it reads it. If it never does
    // (down, timed out, the browser left first), it goes when the turn ends.
    return turn.pipe(
      finalize(() => {
        void this.cache.del(imageKey);
      }),
    );
  }
}
