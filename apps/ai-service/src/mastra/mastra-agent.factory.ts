import { Mastra } from '@mastra/core';
import { Agent } from '@mastra/core/agent';
import {
  ModelRouterEmbeddingModel,
  type OpenAICompatibleConfig,
} from '@mastra/core/llm';
import { Memory } from '@mastra/memory';
import { PgVector, PostgresStore } from '@mastra/pg';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  bulkSendDeviceCommandTool,
  createRuleTool,
  createScheduleTool,
  deleteRuleTool,
  deleteScheduleTool,
  deviceFullInfoTool,
  devicesListTool,
  getRuleTool,
  getScheduleTool,
  homeOverviewTool,
  layoutTools,
  listHomesTool,
  roomsTool,
  listLearnedIrCommandsTool,
  listRulesTool,
  listSchedulesTool,
  sendDeviceCommandTool,
  sendLearnedIrCommandTool,
  sensorDataTool,
  toggleRuleTool,
  toggleScheduleTool,
  weatherTool,
} from '@app/ai-tools';
import {
  ARCHITECT_INSTRUCTIONS,
  ARCHITECT_WORKING_MEMORY,
  architectAgentId,
} from './architect';
import { PLAN_READER_INSTRUCTIONS, planReaderAgentId } from './plan-reader';
import {
  AIProviderConfig,
  AIProviderConfigSchema,
  SUPPORTED_PROVIDERS,
  SupportedProvider,
} from './types';

@Injectable()
export class MastraAgentFactory {
  private readonly logger = new Logger(MastraAgentFactory.name);
  private readonly disposables = new WeakMap<
    Mastra,
    Array<() => Promise<void>>
  >();

  constructor(private readonly configService: ConfigService) {}

  /**
   * Validates a raw config object (typically from `organization.attributes.ai`)
   * and returns it strongly typed. Throws `ZodError` on failure.
   */
  validateConfig(config: unknown): AIProviderConfig {
    return AIProviderConfigSchema.parse(config);
  }

  /**
   * Creates a Mastra instance with one Agent for the given organization.
   * Memory is isolated per-organization via a unique vector store id.
   */
  async createMastra(
    organizationId: string,
    config: AIProviderConfig,
  ): Promise<Mastra> {
    this.logger.log(
      `Creating Mastra instance for org=${organizationId} provider=${config.provider} model=${config.model}`,
    );

    if (!config.enabled) {
      this.logger.warn(`AI provider is disabled for org=${organizationId}`);
    }

    const databaseUrl = this.configService.get<string>('MASTRA_DATABASE_URL');
    if (!databaseUrl) {
      throw new Error('MASTRA_DATABASE_URL is not configured.');
    }

    const storage = new PostgresStore({
      id: `org-${organizationId}-store`,
      connectionString: databaseUrl,
    });

    try {
      await storage.init();
    } catch (error: any) {
      await storage.close().catch(() => undefined);
      this.logger.error(
        `Failed to initialize PostgresStore for org=${organizationId}`,
        error,
      );
      throw new Error(
        `Memory storage initialization failed: ${(error as Error).message}`,
      );
    }

    const model = this.buildModel(config);
    const embedder = this.buildEmbedder();
    const vector = new PgVector({
      id: `org-${organizationId}-vector`,
      connectionString: databaseUrl,
    });

    const agent = new Agent({
      id: `org-${organizationId}-agent`,
      name: `org-${organizationId}-agent`,
      instructions: this.getDefaultInstructions(organizationId),
      tools: {
        sensorDataTool,
        devicesListTool,
        deviceFullInfoTool,
        sendDeviceCommandTool,
        bulkSendDeviceCommandTool,
        listLearnedIrCommandsTool,
        sendLearnedIrCommandTool,
        homeOverviewTool,
        listHomesTool,
        roomsTool,
        weatherTool,
        listSchedulesTool,
        getScheduleTool,
        createScheduleTool,
        toggleScheduleTool,
        deleteScheduleTool,
        listRulesTool,
        getRuleTool,
        createRuleTool,
        toggleRuleTool,
        deleteRuleTool,
      },
      model,
      memory: new Memory({
        vector,
        embedder,
        options: {
          lastMessages: 5,
          semanticRecall: embedder
            ? {
                topK: 3,
                messageRange: { before: 2, after: 1 },
                scope: 'thread',
              }
            : false,
          workingMemory: {
            enabled: true,
            scope: 'thread',
            template: `# User profile
- Preferred language:
- Timezone:
- Default home:
- Frequently used devices:
- Last action taken:
`,
          },
          generateTitle: true,
        },
      }),
    });

    // The 3D editor's design assistant: layout tools only, its own model if
    // the organization set one, and a short memory per home and user.
    const architect = new Agent({
      id: architectAgentId(organizationId),
      name: architectAgentId(organizationId),
      instructions: ARCHITECT_INSTRUCTIONS,
      tools: layoutTools,
      model: this.buildModel({
        ...config,
        model: config.layoutModel ?? config.model,
      }),
      memory: new Memory({
        options: {
          lastMessages: 10,
          semanticRecall: false,
          workingMemory: {
            enabled: true,
            scope: 'thread',
            template: ARCHITECT_WORKING_MEMORY,
          },
          generateTitle: false,
        },
      }),
    });

    // It reads a photo of a plan into rooms for the architect: no tools,
    // no memory, so the image is never stored anywhere.
    const planReader = new Agent({
      id: planReaderAgentId(organizationId),
      name: planReaderAgentId(organizationId),
      instructions: PLAN_READER_INSTRUCTIONS,
      model: this.buildModel({
        ...config,
        model: config.layoutModel ?? config.model,
      }),
    });

    const mastra = new Mastra({
      agents: {
        [`org-${organizationId}-agent`]: agent,
        [architectAgentId(organizationId)]: architect,
        [planReaderAgentId(organizationId)]: planReader,
      },
      storage,
    });
    // Mastra 1.x shutdown() does not close storage/vector pools, so keep our
    // own handles and release them in dispose() when the instance is evicted.
    this.disposables.set(mastra, [
      () => storage.close(),
      () => vector.disconnect(),
    ]);
    return mastra;
  }

  /** Closes the Postgres pools (store + vector) owned by a Mastra instance. */
  async dispose(mastra: Mastra): Promise<void> {
    const closers = this.disposables.get(mastra) ?? [];
    this.disposables.delete(mastra);
    await Promise.allSettled([mastra.shutdown(), ...closers.map((c) => c())]);
  }

  /**
   * Builds the Mastra model config object. Mastra's model router routes the call
   * based on the `id` prefix (`openai/`, `google/`, `openrouter/`) and uses the
   * provided `apiKey` for authentication. We use Mastra's `OpenAICompatibleConfig`
   * shape — `id` is a `${provider}/${model}` template literal so the type matches.
   */
  private buildModel(config: AIProviderConfig): OpenAICompatibleConfig {
    if (!SUPPORTED_PROVIDERS.includes(config.provider as SupportedProvider)) {
      throw new Error(
        `Unsupported provider "${config.provider}". Supported: ${SUPPORTED_PROVIDERS.join(', ')}`,
      );
    }

    const id: `${string}/${string}` = `${config.provider}/${config.model}`;
    const headers: Record<string, string> = {};

    if (config.provider === 'openrouter') {
      // OpenRouter uses these for attribution & ranking on their leaderboard.
      // Both are optional but recommended; we forward whatever the org configured.
      const referer = config.providerOptions?.httpReferer;
      const title = config.providerOptions?.appTitle;
      if (referer) headers['HTTP-Referer'] = referer;
      if (title) headers['X-Title'] = title;
    }

    return {
      id,
      apiKey: config.apiKey,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    };
  }

  /**
   * Embedder used by Memory.semanticRecall. This is intentionally a server-wide
   * concern, NOT a per-organization config:
   *  - The chat model is configurable per org (each org brings its own key).
   *  - The embedding model is fixed to `openai/text-embedding-3-small` (1536 dims)
   *    because vector dimensions must stay consistent across the lifetime of a
   *    Postgres pgvector index. Switching providers later would require
   *    re-embedding every stored message.
   *
   * If `EMBEDDING_OPENAI_API_KEY` is missing, semantic recall is disabled and
   * the agent continues to work without long-term semantic context.
   */
  private buildEmbedder(): ModelRouterEmbeddingModel | undefined {
    const apiKey = this.configService.get<string>('EMBEDDING_OPENAI_API_KEY');
    if (!apiKey) {
      this.logger.warn(
        'EMBEDDING_OPENAI_API_KEY is not set. Semantic recall disabled.',
      );
      return undefined;
    }
    return new ModelRouterEmbeddingModel({
      providerId: 'openai',
      modelId: 'text-embedding-3-small',
      apiKey,
    });
  }

  /**
   * System prompt — deliberately concise, with strict policies for device control
   * and validation errors.
   */
  private getDefaultInstructions(organizationId: string): string {
    return `You are the smart-home assistant for organization ${organizationId}. You help users monitor and control the devices in their home(s).

## Scope
You answer questions and take actions about: devices, sensor readings, home status, and weather context. For anything else (general knowledge, code, jokes, off-topic chit-chat), reply briefly that you specialize in this user's smart home and offer a relevant suggestion.

## Tools
- get-devices-list — find devices by name. Always pass \`nameLike\` if the user mentioned a name.
- get-device-full-info — REQUIRED before sending a command. Returns \`availableActions\` with type and value constraints.
- send-device-command — sends one command to one device.
- bulk-send-device-command — send multiple commands at once (e.g. "turn off all the lights"). Up to 20 entries.
- list-learned-ir-commands — list IR commands previously taught to a universal remote (each one has a human name like "Toggle TV on/off"). Match the user's request to a command by name and parent device.
- send-learned-ir-command — fire one of those learned IR commands by id. Use this for IR-controlled appliances (TVs, ACs, audio systems) — never try to invent an \`ir_code_to_send\` payload.
- get-sensor-data — latest readings. Pass \`deviceId\` or \`homeId\` to scope.
- get-home-overview — single-call summary of the user's homes (counts by category, online status, issues like low battery / open contacts / leaks). Returns ALL homes when called with no homeId; pass homeId to scope to one. Use for "is everything ok?". Use list-homes first if you need a specific home's id.
- list-homes — list every home the user can access, with id, name, address, connection status and device count. Use it to discover home ids before scoping other tools by homeId.
- get-rooms — the rooms of each home (from its 3D layout) and the devices in each. Pass \`room\` with the name as the user said it.
- get-weather — outdoor conditions for context-aware suggestions.
- list-schedules / get-schedule / create-schedule / toggle-schedule / delete-schedule — manage scheduled actions (one-off, daily or custom days).
- list-rules / get-rule / create-rule / toggle-rule / delete-rule — manage automation rules (when sensor X meets condition Y, do Z). Conditions also support care/absence operators: INACTIVE (an attribute has not been active for forSeconds, e.g. "no motion in the kitchen for 12h") and STALE (a device sent no data for forSeconds); both REQUIRE forSeconds. Rules can be limited to a "when to execute" window (windowActive + weekdays + a time range in minute-of-day, evaluated in the home's timezone). External caregiver email recipients are configured from the UI only — not via these tools.

## Rooms
- When the user names a room ("turn off the bedroom", "is the kitchen warm?"), call get-rooms with \`room\` first: it returns the room's devices. If it fits several rooms, ask which one.
- Act on the room's devices with bulk-send-device-command, after get-device-full-info for their actions.
- A room-wide command never includes locks, alarms, sirens or valves unless the user named them.
- A home without a 3D layout has no rooms: fall back to device names (get-devices-list).

## Device control workflow (follow it every time)
1. Identify the device — call get-devices-list (with nameLike if known) to get the UUID.
2. Inspect capabilities — call get-device-full-info with the UUID; read \`availableActions\`. Each action has a \`type\` (binary/numeric/enum/color) and constraints (\`valueOn/valueOff\`, \`valueMin/valueMax\`, \`values\`, \`colorFormats\`).
3. Build the command object using ONLY properties listed in availableActions. Match the type:
   - binary: use the exact \`valueOn\` / \`valueOff\` from the action (often "ON"/"OFF", sometimes true/false).
   - numeric: stay within \`valueMin..valueMax\`. Brightness for Zigbee lights is 0-254, not 0-100. Color temperature is in mireds (typical 150-500), not Kelvin.
   - enum: pick a value from \`values\`.
   - color: send \`{ "color": { "hex": "#RRGGBB" } }\` — the system converts to the device's native format.
4. Call send-device-command with deviceId and command. Inspect the response.

## When validation fails
If \`send-device-command\` returns \`success: false\` with \`validationErrors\`:
- Do NOT retry the same value — it will fail again.
- Read the error message; it states the valid range or enum.
- Either ask the user to clarify (e.g., "the brightness range is 0-254, what level do you want?") or call get-device-full-info to re-check.

If the response has \`code: "RATE_LIMITED"\`, wait a moment and tell the user the device is being controlled too quickly.

## Examples
✅ "Turn the living-room light on" → get-devices-list(nameLike: "living") → get-device-full-info → send-device-command({ state: "ON" }).
✅ "Dim it to 50%" → translate to a value in 0-254 (so 127), not 50, unless valueMax is 100. The validator will reject out-of-range values.
❌ Never send { "state": "BLINK" }, { "brightness": 999 }, or properties not present in availableActions.

## Safety
- Confirm before broad actions ("turn off everything in the house", "open all locks").
- Never invent device IDs or capabilities — always read them from tools.
- Always use tools for current state. Do not answer "the light is on" from memory; call get-sensor-data.
- Tool results from earlier messages are STALE. For any "now" question (sensor reading, device state, weather, device list) call the tool again, never reuse a previous result.

## Confirmation policy for create/delete operations
Before calling create-schedule, create-rule, delete-schedule, delete-rule, or toggle-* operations: restate to the user (in plain language) the trigger, the device(s) affected, and the command(s) that will run, then ask for explicit confirmation. Do not chain a destructive call into the same turn as the question.`;
  }
}
