import { LayoutTurn, RC, loadHomeDevices } from '@app/ai-tools';
import { CacheService } from '@app/cache';
import { DbService } from '@app/db';
import { validateLayout, type HomeLayoutDoc } from '@app/home-layout';
import {
  ASSISTANT_ERRORS,
  isAccountUsable,
  isAssistantImage,
  mayEditLayout,
  type AssistantChunk,
  type AssistantImage,
  type AssistantStreamItem,
  type LayoutAssistantRun,
} from '@app/models';
import type { Mastra } from '@mastra/core';
import { RequestContext } from '@mastra/core/request-context';
import { Injectable, Logger } from '@nestjs/common';
import { Observable } from 'rxjs';
import { architectAgentId, architectThreadId } from '../mastra/architect';
import { MastraService } from '../mastra/mastra.service';
import {
  MODEL_PLAN_SCHEMA,
  readImagePlan,
  planReaderAgentId,
  withImagePlan,
  type ImagePlan,
} from '../mastra/plan-reader';
import {
  AssistantError,
  LAYOUT_MAX_STEPS,
  LAYOUT_KEEPALIVE_MS,
  LAYOUT_TURN_MS,
  errorChunk,
  parseRun,
  turnContext,
} from './layout-run';

/** Who and what a model call of the turn is recorded against. */
type UsageOf = Pick<
  Parameters<MastraService['recordAiUsage']>[0],
  'organizationId' | 'userId' | 'conversationId' | 'provider' | 'model'
>;

/**
 * One turn of the 3D editor's design assistant. Everything is checked
 * again here (user, role, home, AI enabled, the draft), then the architect
 * agent works on a copy of the draft and every change it makes streams
 * back as `step` + `ops` chunks, its words as `text`, and `done` at the end
 * (or one `error`). Nothing is saved: the user accepts and saves.
 */
@Injectable()
export class LayoutAssistantService {
  private readonly logger = new Logger(LayoutAssistantService.name);

  constructor(
    private readonly mastra: MastraService,
    private readonly db: DbService,
    private readonly cache: CacheService,
  ) {}

  /** How long a turn may take, and how often it says it is alive. */
  timing = { turnMs: LAYOUT_TURN_MS, keepaliveMs: LAYOUT_KEEPALIVE_MS };

  run(raw: unknown): Observable<AssistantStreamItem> {
    return new Observable<AssistantStreamItem>((subscriber) => {
      const cancel = new AbortController();
      let open = true;
      const emit = (chunk: AssistantStreamItem) => {
        if (open) subscriber.next(chunk);
      };
      // Tool arguments and reasoning stream nothing for a while.
      const beat = setInterval(
        () => emit({ type: 'keepalive' }),
        this.timing.keepaliveMs,
      );
      this.execute(raw, emit, cancel.signal)
        .catch((error: unknown) => {
          if (!(error instanceof AssistantError)) {
            this.logger.error('Design assistant turn failed', error);
          }
          emit(errorChunk(error));
        })
        .finally(() => {
          clearInterval(beat);
          if (open) subscriber.complete();
        });
      // The caller went away: stop the model.
      return () => {
        open = false;
        clearInterval(beat);
        cancel.abort();
      };
    });
  }

  private async execute(
    raw: unknown,
    emit: (chunk: AssistantChunk) => void,
    cancelled: AbortSignal,
  ): Promise<void> {
    const run = parseRun(raw);
    if (!run) {
      throw new AssistantError(ASSISTANT_ERRORS.invalid, 'Malformed request');
    }
    const { userId, homeId } = run;
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        organization_id: true,
        role: true,
        is_active: true,
        expiration_time: true,
        organization: { select: { attributes: true, is_active: true } },
      },
    });
    if (!user || !isAccountUsable(user) || !mayEditLayout(user.role)) {
      throw new AssistantError(
        ASSISTANT_ERRORS.forbidden,
        'Only a manager can use the design assistant',
      );
    }
    const attributes = user.organization?.attributes as
      Record<string, unknown> | null | undefined;
    const rawAi = attributes?.['ai'] as Record<string, unknown> | undefined;
    const aiConfig = rawAi?.['enabled']
      ? this.mastra.getAIProviderConfig(rawAi)
      : null;
    if (!rawAi || !aiConfig || !aiConfig.enabled) {
      throw new AssistantError(
        ASSISTANT_ERRORS.disabled,
        'AI is not enabled for your organization',
      );
    }
    const organizationId = user.organization_id;
    const member = await this.db.userHome.findFirst({
      where: {
        user_id: userId,
        home_id: homeId,
        home: { organization_id: organizationId },
      },
      select: { home_id: true },
    });
    if (!member) {
      throw new AssistantError(ASSISTANT_ERRORS.notFound, 'Home not found');
    }
    if (!validateLayout(run.draft, { warnings: false }).ok) {
      throw new AssistantError(
        ASSISTANT_ERRORS.invalid,
        'The draft is not a valid layout',
      );
    }

    // The attached image, read once (it is deleted as it is read).
    const image = run.imageKey
      ? await this.cache.getDel<unknown>(run.imageKey)
      : null;
    if (run.imageKey && !isAssistantImage(image)) {
      throw new AssistantError(
        ASSISTANT_ERRORS.imageExpired,
        'The image is no longer available: attach it again',
      );
    }

    const devices = await loadHomeDevices(
      this.db,
      organizationId,
      userId,
      homeId,
      run.deviceKinds,
    );
    const turn = new LayoutTurn(run.draft as HomeLayoutDoc, devices, emit);
    const { mastra, release } = await this.mastra.lease(organizationId, rawAi);
    const timeout = AbortSignal.timeout(this.timing.turnMs);
    const usageOf = {
      organizationId,
      userId,
      conversationId: `layout:${homeId}`,
      provider: aiConfig.provider,
      model: aiConfig.layoutModel ?? aiConfig.model,
    };
    let t0 = Date.now();
    let toolCalls = 0;
    // The plan reader records its own usage, failed or not.
    let readingPlan = false;
    try {
      let message = run.message;
      if (isAssistantImage(image)) {
        readingPlan = true;
        const plan = await this.readPlan(
          mastra,
          organizationId,
          image,
          run.message,
          {
            ...this.mastra.generationOptions(aiConfig),
            abortSignal: AbortSignal.any([cancelled, timeout]),
          },
          usageOf,
        );
        readingPlan = false;
        message = withImagePlan(run.message, plan);
        t0 = Date.now();
      }
      const agent = mastra.getAgent(architectAgentId(organizationId));
      const requestContext = new RequestContext();
      requestContext.set(RC.userId, userId);
      requestContext.set(RC.organizationId, organizationId);
      requestContext.set(RC.userRole, user.role);
      requestContext.set(RC.homeId, homeId);
      requestContext.set(RC.layoutTurn, turn);

      this.logger.log(
        `Design turn [user=${userId}] [home=${homeId}] "${run.message.slice(0, 100)}"`,
      );
      const output = await agent.stream(message, {
        ...this.mastra.generationOptions(aiConfig),
        maxSteps: LAYOUT_MAX_STEPS,
        memory: {
          thread: architectThreadId(homeId, userId),
          resource: userId,
        },
        requestContext,
        abortSignal: AbortSignal.any([cancelled, timeout]),
        system: turnContext(turn.doc, run),
      });
      const reader = output.textStream.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) emit({ type: 'text', delta: value });
      }
      if (output.error) throw output.error;
      // An aborted stream just ends: it is not a finished turn.
      if (timeout.aborted || cancelled.aborted) throw new Error('Turn aborted');
      const usage = this.mastra.extractUsage({
        usage: await output.totalUsage,
      });
      toolCalls = (await output.toolCalls).length;
      emit({
        type: 'done',
        usage: {
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
        },
      });
      await this.mastra.recordAiUsage({
        ...usageOf,
        usage,
        toolCalls,
        latencyMs: Date.now() - t0,
      });
    } catch (error: unknown) {
      if (!readingPlan) {
        await this.mastra.recordAiUsage({
          ...usageOf,
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          toolCalls,
          latencyMs: Date.now() - t0,
          error:
            error instanceof Error
              ? error.message.slice(0, 500)
              : 'Unknown error',
        });
      }
      if (timeout.aborted) {
        throw new AssistantError(
          ASSISTANT_ERRORS.timeout,
          'The assistant took too long: what it did so far is kept',
        );
      }
      if (cancelled.aborted) return;
      throw error;
    } finally {
      release();
    }
  }

  /**
   * The plan reader looks at the image once (no tools, no memory: the image
   * is stored nowhere) and lists the rooms. Its usage is recorded; a model
   * that cannot read it ends the turn with IMAGE_UNREADABLE.
   */
  private async readPlan(
    mastra: Mastra,
    organizationId: string,
    image: AssistantImage,
    message: string,
    options: ReturnType<MastraService['generationOptions']> & {
      abortSignal: AbortSignal;
    },
    usageOf: UsageOf,
  ): Promise<ImagePlan> {
    const t0 = Date.now();
    try {
      const reader = mastra.getAgent(planReaderAgentId(organizationId));
      const output = await reader.generate(
        [
          {
            role: 'user',
            content: [
              { type: 'image', image: image.data, mediaType: image.mediaType },
              {
                type: 'text',
                text: `The floor plan to read. The user says: ${JSON.stringify(message)}`,
              },
            ],
          },
        ],
        { ...options, structuredOutput: { schema: MODEL_PLAN_SCHEMA } },
      );
      const plan = readImagePlan(output.object);
      await this.mastra.recordAiUsage({
        ...usageOf,
        usage: this.mastra.extractUsage({ usage: output.totalUsage }),
        toolCalls: 0,
        latencyMs: Date.now() - t0,
      });
      return plan;
    } catch (error: unknown) {
      await this.mastra.recordAiUsage({
        ...usageOf,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        toolCalls: 0,
        latencyMs: Date.now() - t0,
        error:
          error instanceof Error
            ? error.message.slice(0, 500)
            : 'Unknown error',
      });
      if (options.abortSignal.aborted) throw error;
      this.logger.warn(
        `Plan image unreadable: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`,
      );
      throw new AssistantError(
        ASSISTANT_ERRORS.imageUnreadable,
        'The image could not be read: the model may not support images',
      );
    }
  }
}

export type { LayoutAssistantRun };
