import { DbService, memberDeviceWhere } from '@app/db';
import {
  type CommandSource as AnyCommandSource,
  NormalizeWarning,
  criticalCommandKeys,
  getAdapter,
  mayControlDevices,
  mayRunCriticalActions,
} from '@app/models';
import { NatsClientService } from '@app/nats-client';
import { createTool } from '@mastra/core/tools';
import z from 'zod';

/** The channels that run commands through these tools (not the displays). */
export type CommandSource = Exclude<AnyCommandSource, 'display'>;

export interface ExecuteOneCommandResult {
  success: boolean;
  message?: string;
  error?: string;
  code?: string;
  device?: { id: string; name: string };
  commandSent?: Record<string, unknown>;
  normalizationWarnings?: NormalizeWarning[];
  validationErrors?: unknown;
  hint?: string;
}

/**
 * Send a single command to one device. Reused by `send-device-command`
 * (1 device) and `bulk-send-device-command` (N devices).
 *
 * Pipeline: load device → derive availableActions from exposes → normalize →
 * validate → publish via NATS to mqtt-core. Never throws on validation;
 * errors are returned as `{ success: false, ... }`.
 */
export async function executeOneCommand(
  deps: {
    dbService: DbService;
    natsClient: NatsClientService;
    organizationId: string;
    userId: string;
    /**
     * The acting user's role, with the same rules as REST: USER and above
     * switch devices, GUEST only views, locks and sirens need MANAGER/ADMIN.
     * Without a role nothing is sent.
     */
    role?: string;
    /** Audit source recorded in command_executions; defaults to 'ai'. */
    source?: CommandSource;
  },
  deviceId: string,
  command: Record<string, unknown>,
): Promise<ExecuteOneCommandResult> {
  const {
    dbService,
    natsClient,
    organizationId,
    userId,
    role,
    source = 'ai',
  } = deps;

  if (!mayControlDevices(role)) {
    return {
      success: false,
      code: 'FORBIDDEN_ROLE',
      error: 'Your role can view devices but not control them.',
    };
  }

  // Only devices in a home the acting user belongs to (any role); throws
  // without an organization or user.
  const device = await dbService.device.findFirst({
    where: {
      id: deviceId,
      disabled: false,
      ...memberDeviceWhere(organizationId, userId),
    },
    select: {
      id: true,
      unique_id: true,
      name: true,
      protocol: true,
      attributes: true,
      home: { select: { unique_id: true } },
    },
  });

  if (!device) {
    return {
      success: false,
      error: 'Device not found, disabled or not in your homes',
    };
  }
  if (!device.home) {
    return { success: false, error: 'Device is not assigned to a home' };
  }

  const adapter = getAdapter(device.protocol);
  const actions = adapter.getAvailableActions(device.attributes);

  if (actions.length === 0) {
    return {
      success: false,
      error: 'Device has no controllable actions.',
    };
  }

  const { command: normalized, warnings } = adapter.normalizeCommand(
    command,
    actions,
  );
  const validation = adapter.validateCommand(normalized, actions);

  if (!validation.valid) {
    return {
      success: false,
      error: 'Command rejected: invalid for this device.',
      validationErrors: validation.errors,
      hint: 'Call get-device-full-info again to see availableActions; build the command from there.',
    };
  }

  const critical = criticalCommandKeys(normalized, actions);
  if (critical.length > 0 && !mayRunCriticalActions(role)) {
    return {
      success: false,
      code: 'FORBIDDEN_ROLE',
      error: `Only a MANAGER or ADMIN can operate locks and sirens (${critical.join(', ')} of ${device.name}).`,
    };
  }

  const result = await natsClient.sendMessage<
    { ok: boolean; code?: string; error?: string },
    {
      homeUniqueId: string;
      deviceUniqueId: string;
      organizationId: string;
      command: Record<string, unknown>;
      source: CommandSource;
      userId?: string;
    }
  >('mqtt-core.publish-command', {
    homeUniqueId: device.home.unique_id,
    deviceUniqueId: device.unique_id,
    organizationId,
    command: normalized,
    source,
    userId,
  });

  if (result?.ok) {
    return {
      success: true,
      message: `Command sent to ${device.name}.`,
      device: { id: device.id, name: device.name },
      commandSent: normalized,
      normalizationWarnings: warnings,
    };
  }

  return {
    success: false,
    error: result?.error ?? 'mqtt-core rejected the command',
    code: result?.code,
  };
}

export const sendDeviceCommandTool = createTool({
  id: 'send-device-command',
  description:
    'Send a command to a smart home device. The command is validated against the device capabilities (from get-device-full-info) before publishing. If validation fails, the tool returns success=false with errors — do NOT retry the same value, ask the user to clarify or read the constraints again.',
  inputSchema: z.object({
    deviceId: z.string().uuid().describe('The device database UUID'),
    command: z
      .record(z.any())
      .describe(
        'Property-value pairs that match availableActions from get-device-full-info. ' +
          'Examples: { "state": "ON" }, { "brightness": 127 } (range 0-254), { "color_temp": 250 } (mireds, ~150-500), { "color": { "hex": "#FF0000" } }. ' +
          'Numeric values must respect valueMin/valueMax. Enum values must be in the values[] list.',
      ),
  }),

  execute: async (inputData, context) => {
    const userId: string | undefined = context?.requestContext?.get('userId');
    const dbService: DbService | undefined =
      context?.requestContext?.get('dbService');
    const natsClient: NatsClientService | undefined =
      context?.requestContext?.get('natsClient');
    const organizationId: string | undefined =
      context?.requestContext?.get('organizationId');
    const { deviceId, command } = inputData;

    if (!userId)
      throw new Error('User ID is required for device command operations');
    if (!dbService) throw new Error('Database service not available');
    if (!natsClient) throw new Error('NATS client not available');
    if (!organizationId) throw new Error('Organization ID is required');

    try {
      return await executeOneCommand(
        {
          dbService,
          natsClient,
          organizationId,
          userId,
          role: context?.requestContext?.get('userRole'),
        },
        deviceId,
        command,
      );
    } catch (error: any) {
      console.error('[sendDeviceCommandTool] Error:', error);
      throw new Error(
        `Failed to send command: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  },
});
