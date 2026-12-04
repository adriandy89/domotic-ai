import { DbService } from '@app/db';
import { isAccountUsable, isLayoutThreadId } from '@app/models';
import { NatsClientService } from '@app/nats-client';
import { Mastra } from '@mastra/core';
import { RequestContext } from '@mastra/core/request-context';
import { PostgresStore } from '@mastra/pg';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { MastraAgentFactory } from './mastra-agent.factory';
import { AIProviderConfig } from './types';

interface CachedInstance {
  /** Creation promise: concurrent first requests share one instance. */
  mastra: Promise<Mastra>;
  lastUsed: number;
  /** Requests currently using this instance. */
  inFlight: number;
  /** Evicted/invalidated: dispose once the last in-flight request ends. */
  retired: boolean;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

@Injectable()
export class MastraService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MastraService.name);
  private readonly cache = new Map<string, CachedInstance>();
  private sweepTimer?: NodeJS.Timeout;

  constructor(
    private readonly agentFactory: MastraAgentFactory,
    private readonly dbService: DbService,
    private readonly natsClient: NatsClientService,
  ) {}

  async onModuleInit() {
    this.logger.log('Initializing Mastra service...');
    await this.initPgVector();
    this.sweepTimer = setInterval(() => {
      void this.sweepStaleInstances();
    }, SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  async onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const [orgId, entry] of this.cache.entries()) {
      this.cache.delete(orgId);
      await this.disposeEntry(entry);
    }
  }

  async initPgVector() {
    try {
      this.logger.log('🔧 Checking pgvector extension...');
      const databaseUrl = process.env.MASTRA_DATABASE_URL;
      if (!databaseUrl) {
        this.logger.warn(
          '⚠️  MASTRA_DATABASE_URL not configured. Memory features will be disabled.',
        );
        return;
      }
      const storage = new PostgresStore({
        id: 'temp-pgvector-init',
        connectionString: databaseUrl,
      });
      await storage.init();
      await storage.db.none('CREATE EXTENSION IF NOT EXISTS vector;');
      this.logger.log('✅ pgvector extension ready');
      await storage.close();
    } catch (error: any) {
      this.logger.error('❌ Error initializing pgvector:', error);
      this.logger.warn('⚠️  Continuing without memory features.');
    }
  }

  /**
   * Returns the org's cache entry with `inFlight` incremented; callers MUST
   * call `release(entry)` in a `finally`. Throws on invalid/disabled config.
   */
  private acquire(
    organizationId: string,
    aiConfig: Record<string, any>,
  ): CachedInstance {
    let entry = this.cache.get(organizationId);
    if (!entry) {
      const creating = this.createMastra(organizationId, aiConfig);
      const created: CachedInstance = {
        mastra: creating,
        lastUsed: Date.now(),
        inFlight: 0,
        retired: false,
      };
      // A failed creation must not stay cached (next request retries).
      creating.catch(() => {
        if (this.cache.get(organizationId) === created) {
          this.cache.delete(organizationId);
        }
      });
      this.cache.set(organizationId, created);
      entry = created;
    }
    entry.inFlight++;
    entry.lastUsed = Date.now();
    return entry;
  }

  /**
   * The organization's Mastra instance, held until `release()` (call it
   * once, in a `finally`): eviction waits for it. Throws on an invalid or
   * disabled config.
   */
  async lease(
    organizationId: string,
    aiConfig: Record<string, any>,
  ): Promise<{ mastra: Mastra; release: () => void }> {
    const entry = this.acquire(organizationId, aiConfig);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.release(entry);
    };
    try {
      return { mastra: await entry.mastra, release };
    } catch (error) {
      release();
      throw error;
    }
  }

  private release(entry: CachedInstance) {
    entry.inFlight--;
    entry.lastUsed = Date.now();
    if (entry.retired && entry.inFlight === 0) {
      void this.disposeEntry(entry);
    }
  }

  /** Removes the entry from the cache; pools close when no request uses it. */
  private retire(organizationId: string, entry: CachedInstance) {
    if (this.cache.get(organizationId) === entry) {
      this.cache.delete(organizationId);
    }
    entry.retired = true;
    if (entry.inFlight === 0) {
      void this.disposeEntry(entry);
    }
  }

  private async disposeEntry(entry: CachedInstance) {
    try {
      await this.closeMastraConnections(await entry.mastra);
    } catch {
      // creation failed: nothing to close
    }
  }

  private async createMastra(
    organizationId: string,
    aiConfig: Record<string, any>,
  ): Promise<Mastra> {
    const config = this.getAIProviderConfig(aiConfig);
    if (!config) {
      throw new Error(
        'AI configuration not found. Set organization attributes.ai with a provider config.',
      );
    }
    if (!config.enabled) {
      throw new Error(
        'AI is disabled for organization (attributes.ai.enabled).',
      );
    }

    const mastra = await this.agentFactory.createMastra(organizationId, config);
    this.logger.log(
      `Created Mastra instance for org ${organizationId} (cache size=${this.cache.size})`,
    );
    return mastra;
  }

  private async sweepStaleInstances() {
    const now = Date.now();
    for (const [orgId, entry] of this.cache.entries()) {
      if (entry.inFlight === 0 && now - entry.lastUsed > CACHE_TTL_MS) {
        this.logger.log(`Evicted stale Mastra instance for org ${orgId}`);
        this.retire(orgId, entry);
      }
    }
  }

  async generateResponse(
    userId: string,
    message: string,
    conversationId: string,
    timeZone?: string,
  ): Promise<string> {
    // Not a chat thread: writing to it would lock its owner out of it.
    if (isLayoutThreadId(conversationId)) {
      return 'Invalid conversation.';
    }
    const user = await this.dbService.user.findUnique({
      where: { id: userId },
      select: {
        organization_id: true,
        role: true,
        is_active: true,
        expiration_time: true,
        organization: { select: { attributes: true, is_active: true } },
      },
    });

    // Chat and Telegram act as this user: never for a disabled or expired
    // user or an inactive organization (their session or chat link may
    // outlive the change).
    if (!user || !isAccountUsable(user)) {
      return 'Your account is disabled. Please contact your administrator.';
    }

    if (!user?.organization?.attributes?.['ai']?.enabled) {
      return 'AI is not enabled for your organization. Please contact your administrator.';
    }

    const organizationId = user.organization_id;
    const rawAiConfig = user.organization.attributes['ai'];
    const aiConfig = this.getAIProviderConfig(rawAiConfig);
    if (!aiConfig) {
      return 'AI configuration is invalid. Please contact your administrator.';
    }

    const entry = this.acquire(organizationId, rawAiConfig);
    try {
      const mastra = await entry.mastra;
      const agentName = `org-${organizationId}-agent`;

      try {
        const agent = mastra.getAgent(agentName);
        if (!agent) {
          throw new Error(
            `Agent not found for organization: ${organizationId}`,
          );
        }

        this.logger.log(
          `📨 [user=${userId}] [conv=${conversationId}] "${message.substring(0, 100)}"`,
        );

        const requestContext = new RequestContext();
        requestContext.set('userId', userId);
        requestContext.set('organizationId', organizationId);
        requestContext.set('userRole', user.role);
        requestContext.set('timeZone', timeZone);
        requestContext.set('dbService', this.dbService);
        requestContext.set('natsClient', this.natsClient);

        const t0 = Date.now();
        try {
          const result = await agent.generate(message, {
            maxSteps: 8,
            memory: { thread: conversationId, resource: userId },
            requestContext,
            ...this.generationOptions(aiConfig),
            system: `Current date/time: ${new Date().toISOString()}${timeZone ? ` (user timezone: ${timeZone})` : ''}. Wait for all tool calls to complete before drafting your final reply.`,
          });

          await this.recordAiUsage({
            organizationId,
            userId,
            conversationId,
            provider: aiConfig.provider,
            model: aiConfig.model,
            usage: this.extractUsage(result),
            toolCalls: this.extractToolCalls(result),
            latencyMs: Date.now() - t0,
          });

          return result.text;
        } catch (error: any) {
          await this.recordAiUsage({
            organizationId,
            userId,
            conversationId,
            provider: aiConfig.provider,
            model: aiConfig.model,
            usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            toolCalls: 0,
            latencyMs: Date.now() - t0,
            error:
              error instanceof Error
                ? error.message.slice(0, 500)
                : 'Unknown error',
          });
          throw error;
        }
      } catch (error: any) {
        this.logger.error(
          `Failed to generate response for user ${userId}`,
          error,
        );
        return error?.message || 'Failed to generate response.';
      }
    } finally {
      this.release(entry);
    }
  }

  /** The organization's generation settings, as Mastra's options take them. */
  generationOptions(aiConfig: AIProviderConfig) {
    return {
      modelSettings: {
        temperature: aiConfig.temperature ?? 0.4,
        ...(aiConfig.maxTokens ? { maxOutputTokens: aiConfig.maxTokens } : {}),
        ...(aiConfig.topP !== undefined ? { topP: aiConfig.topP } : {}),
        ...(aiConfig.topK !== undefined ? { topK: aiConfig.topK } : {}),
        ...(aiConfig.presencePenalty !== undefined
          ? { presencePenalty: aiConfig.presencePenalty }
          : {}),
        ...(aiConfig.frequencyPenalty !== undefined
          ? { frequencyPenalty: aiConfig.frequencyPenalty }
          : {}),
        ...(aiConfig.seed !== undefined ? { seed: aiConfig.seed } : {}),
        ...(aiConfig.stopSequences
          ? { stopSequences: aiConfig.stopSequences }
          : {}),
        ...(aiConfig.maxRetries !== undefined
          ? { maxRetries: aiConfig.maxRetries }
          : {}),
      },
      providerOptions: this.buildRuntimeProviderOptions(aiConfig),
    };
  }

  extractUsage(result: unknown): {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  } {
    const u = (result as { usage?: Record<string, number> })?.usage ?? {};
    const promptTokens =
      Number(u.promptTokens ?? u.inputTokens ?? u.prompt_tokens ?? 0) || 0;
    const completionTokens =
      Number(
        u.completionTokens ?? u.outputTokens ?? u.completion_tokens ?? 0,
      ) || 0;
    const totalTokens =
      Number(u.totalTokens ?? u.total_tokens ?? 0) ||
      promptTokens + completionTokens;
    return { promptTokens, completionTokens, totalTokens };
  }

  private extractToolCalls(result: unknown): number {
    const tc = (result as { toolCalls?: unknown[] })?.toolCalls;
    if (Array.isArray(tc)) return tc.length;
    const steps = (result as { steps?: { toolCalls?: unknown[] }[] })?.steps;
    if (Array.isArray(steps)) {
      return steps.reduce(
        (acc, s) => acc + (Array.isArray(s.toolCalls) ? s.toolCalls.length : 0),
        0,
      );
    }
    return 0;
  }

  /**
   * Best-effort: record AI usage row. Never throws.
   */
  async recordAiUsage(input: {
    organizationId: string;
    userId: string;
    conversationId: string;
    provider: string;
    model: string;
    usage: {
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
    };
    toolCalls: number;
    latencyMs: number;
    error?: string;
  }): Promise<void> {
    try {
      await this.dbService.aiUsage.create({
        data: {
          organization_id: input.organizationId,
          user_id: input.userId,
          conversation_id: input.conversationId,
          provider: input.provider,
          model: input.model,
          prompt_tokens: input.usage.promptTokens,
          completion_tokens: input.usage.completionTokens,
          total_tokens: input.usage.totalTokens,
          tool_calls: input.toolCalls,
          latency_ms: input.latencyMs,
          error: input.error ?? null,
        },
      });
    } catch (err) {
      this.logger.warn(`ai_usage insert failed: ${(err as Error).message}`);
    }
  }

  /**
   * Convert our flat `providerOptions` config into Mastra's per-provider nested form.
   * Mastra's `ProviderOptions` type is `Record<string, Record<string, JSONValue>>`
   * (intersected with named provider keys), so the inner record uses `any` —
   * `unknown` would be too narrow to satisfy `JSONValue`.
   * See https://mastra.ai/models — `providerOptions: { openai: {...} }` etc.
   */
  private buildRuntimeProviderOptions(
    config: AIProviderConfig,
  ): Record<string, Record<string, any>> | undefined {
    const opts = config.providerOptions;
    if (!opts) return undefined;

    if (config.provider === 'openai') {
      const openai: Record<string, any> = {};
      if (opts.reasoningEffort) openai.reasoningEffort = opts.reasoningEffort;
      if (opts.parallelToolCalls !== undefined) {
        openai.parallelToolCalls = opts.parallelToolCalls;
      }
      return Object.keys(openai).length > 0 ? { openai } : undefined;
    }

    if (config.provider === 'google') {
      const google: Record<string, any> = {};
      if (opts.thinkingConfig) google.thinkingConfig = opts.thinkingConfig;
      if (opts.safetySettings) google.safetySettings = opts.safetySettings;
      return Object.keys(google).length > 0 ? { google } : undefined;
    }

    // OpenRouter forwards options to the underlying vendor; runtime options aren't
    // typically needed because the routing key in the model id picks the backend.
    return undefined;
  }

  private async closeMastraConnections(mastra: Mastra) {
    try {
      // Previously read `(mastra as any).stores`, which Mastra 1.x doesn't
      // have, so every eviction leaked a PostgresStore + PgVector pool.
      await this.agentFactory.dispose(mastra);
    } catch (error: any) {
      this.logger.warn('Error closing Mastra connections:', error);
    }
  }

  getAIProviderConfig(aiConfig: any): AIProviderConfig | null {
    if (!aiConfig) {
      this.logger.warn(
        'No AI configuration found in organization attributes.ai',
      );
      return null;
    }
    try {
      return this.agentFactory.validateConfig(aiConfig);
    } catch (error: any) {
      this.logger.error('Invalid AI configuration:', error);
      return null;
    }
  }

  async invalidateCache(organizationId: string): Promise<void> {
    const entry = this.cache.get(organizationId);
    if (!entry) {
      this.logger.log(
        `No cached Mastra instance to invalidate for org ${organizationId}`,
      );
      return;
    }
    this.retire(organizationId, entry);
    this.logger.log(
      `Invalidated Mastra cache for org ${organizationId} (cache size=${this.cache.size})`,
    );
  }

  getStats() {
    return {
      cacheSize: this.cache.size,
      organizations: Array.from(this.cache.keys()),
      pgvectorEnabled: !!process.env.MASTRA_DATABASE_URL,
    };
  }
}
