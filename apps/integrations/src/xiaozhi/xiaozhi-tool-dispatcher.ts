import * as toolsLib from '@app/ai-tools';
import { DbService } from '@app/db';
import {
  ACCOUNT_STATE_SELECT,
  type AccountState,
  isAccountUsable,
} from '@app/models';
import { NatsClientService } from '@app/nats-client';
import { RequestContext } from '@mastra/core/request-context';
import { Injectable, Logger } from '@nestjs/common';
import type { Role } from 'generated/prisma/enums';
import zodToJsonSchema from 'zod-to-json-schema';
import {
  errResp,
  JsonRpcRequest,
  JsonRpcResponse,
  okResp,
  RPC_ERROR,
} from './xiaozhi-jsonrpc';

const TOOL_KEYS = [
  'sensorDataTool',
  'devicesListTool',
  'deviceFullInfoTool',
  'sendDeviceCommandTool',
  'bulkSendDeviceCommandTool',
  'listLearnedIrCommandsTool',
  'sendLearnedIrCommandTool',
  'homeOverviewTool',
  'listHomesTool',
  'roomsTool',
  'weatherTool',
  'listSchedulesTool',
  'getScheduleTool',
  'createScheduleTool',
  'toggleScheduleTool',
  'deleteScheduleTool',
  'listRulesTool',
  'getRuleTool',
  'createRuleTool',
  'toggleRuleTool',
  'deleteRuleTool',
] as const;

export interface OwnerCtx {
  id: string;
  role: Role;
  organization_id: string;
  timeZone: string;
}

interface ToolListItem {
  name: string;
  description: string | undefined;
  inputSchema: unknown;
}

@Injectable()
export class XiaozhiToolDispatcher {
  private readonly logger = new Logger(XiaozhiToolDispatcher.name);
  private readonly debugIo: boolean;
  private readonly tools = new Map<string, any>();
  private readonly toolsListResult: { tools: ToolListItem[] };

  constructor(
    private readonly db: DbService,
    private readonly nats: NatsClientService,
  ) {
    this.debugIo =
      (process.env.INTEGRATIONS_DEBUG_TOOL_IO ?? 'false').toLowerCase() ===
      'true';

    for (const key of TOOL_KEYS) {
      const t = (toolsLib as Record<string, unknown>)[key];
      if (!t) {
        throw new Error(
          `XiaozhiToolDispatcher: missing tool "${key}" in @app/ai-tools`,
        );
      }
      this.tools.set((t as { id: string }).id, t);
    }

    this.toolsListResult = {
      tools: [...this.tools.values()].map((t) => ({
        name: t.id,
        description: t.description,
        inputSchema: t.inputSchema
          ? zodToJsonSchema(t.inputSchema, { target: 'jsonSchema7' })
          : { type: 'object' },
      })),
    };
  }

  /**
   * Reply shape mirrors the official xiaozhi reference client
   * (shenjingnan/xiaozhi-client src/endpoint/endpoint.ts handleMessage).
   * Xiaozhi closes the WS with 4003 "Unsupported protocol version" if
   * any other protocolVersion is declared.
   */
  handleInitialize(req: JsonRpcRequest): JsonRpcResponse {
    return okResp(req.id ?? null, {
      protocolVersion: '2024-11-05',
      capabilities: {
        tools: { listChanged: true },
        logging: {},
      },
      serverInfo: { name: 'domotic-ai', version: '1.0.0' },
    });
  }

  handleToolsList(req: JsonRpcRequest): JsonRpcResponse {
    return okResp(req.id ?? null, this.toolsListResult);
  }

  async handleToolsCall(
    req: JsonRpcRequest,
    owner: OwnerCtx,
  ): Promise<JsonRpcResponse> {
    const params = (req.params ?? {}) as {
      name?: string;
      arguments?: unknown;
    };
    const name = params.name ?? '';
    const tool = this.tools.get(name);
    if (!tool) {
      return errResp(
        req.id ?? null,
        RPC_ERROR.METHOD_NOT_FOUND,
        `Unknown tool: ${name}`,
      );
    }

    const inputArgs = params.arguments ?? {};
    let parsedArgs: unknown = inputArgs;
    if (tool.inputSchema?.safeParse) {
      const parsed = tool.inputSchema.safeParse(inputArgs);
      if (!parsed.success) {
        return errResp(
          req.id ?? null,
          RPC_ERROR.INVALID_PARAMS,
          'Invalid params',
          parsed.error.issues,
        );
      }
      parsedArgs = parsed.data;
    }

    if (this.debugIo) {
      this.logger.debug(
        `tool ${tool.id} owner=${owner.id} args=${JSON.stringify(parsedArgs)}`,
      );
    }

    // The connection keeps the owner as of connect time: check on every call
    // that they may still act, and use their current role.
    let current:
      (AccountState & { role: Role; organization_id: string }) | null;
    try {
      current = await this.db.user.findUnique({
        where: { id: owner.id },
        select: {
          ...ACCOUNT_STATE_SELECT,
          role: true,
          organization_id: true,
        },
      });
    } catch (err) {
      // Always answer the JSON-RPC call, or xiaozhi waits for its timeout.
      const message = err instanceof Error ? err.message : 'owner check failed';
      this.logger.warn(`tool ${tool.id} owner check failed: ${message}`);
      return errResp(req.id ?? null, RPC_ERROR.INTERNAL, 'Internal error');
    }
    if (
      !current ||
      !isAccountUsable(current) ||
      current.organization_id !== owner.organization_id
    ) {
      this.logger.warn(`tool ${tool.id} refused: owner ${owner.id} disabled`);
      return errResp(
        req.id ?? null,
        RPC_ERROR.INVALID_REQUEST,
        'Account disabled',
      );
    }

    const started = Date.now();
    try {
      const requestContext = new RequestContext();
      requestContext.set('userId', owner.id);
      requestContext.set('organizationId', owner.organization_id);
      requestContext.set('userRole', current.role);
      requestContext.set('timeZone', owner.timeZone);
      requestContext.set('dbService', this.db);
      requestContext.set('natsClient', this.nats);

      const result = await tool.execute(parsedArgs, { requestContext });
      const duration = Date.now() - started;
      this.logger.log(`tool ${tool.id} owner=${owner.id} ok ${duration}ms`);
      return okResp(req.id ?? null, {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        isError: false,
      });
    } catch (err) {
      const duration = Date.now() - started;
      const message = err instanceof Error ? err.message : 'tool error';
      this.logger.warn(
        `tool ${tool.id} owner=${owner.id} fail ${duration}ms: ${message}`,
      );
      // Reference (shenjingnan/xiaozhi-client) returns a JSON-RPC error
      // for tool exceptions, not a success-result with isError. Match that.
      return errResp(req.id ?? null, RPC_ERROR.INTERNAL, message, {
        toolName: tool.id,
      });
    }
  }
}
