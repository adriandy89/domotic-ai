import { CacheService } from '@app/cache';
import { DbService } from '@app/db';
import { buildSignedEdgeBundle, deriveEdgeToken } from '@app/edge-bundle';
import { edgeDisplayCommandUploadSchema } from '@app/models';
import { SignedEdgeBundle } from '@app/rules-evaluator';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from 'generated/prisma/client';

export interface EdgeExecutionInput {
  dedup_key: string;
  rule_id: string;
  device_id: string | null;
  triggered_at: number; // epoch ms
  conditions_met: boolean;
  executed: boolean;
  results_count: number;
  source: string;
  error: string | null;
}

export interface IngestResult {
  accepted: string[];
  duplicates: string[];
}

export interface DisplayIngestResult {
  accepted: string[];
  duplicates: string[];
  /** Not matched (device or display unknown in this home): not retried. */
  skipped: string[];
}

// 24h dedup window mirrored in Redis (fast path); the DB unique is the backstop.
const DEDUP_TTL_SECONDS = 24 * 60 * 60;

@Injectable()
export class EdgeService {
  private readonly logger = new Logger(EdgeService.name);
  private readonly masterSecret: string;

  constructor(
    private readonly db: DbService,
    private readonly cache: CacheService,
    private readonly config: ConfigService,
  ) {
    this.masterSecret = this.config.get<string>('EDGE_SIGNING_SECRET', '');
  }

  /** The per-home edge token derived from the master secret (empty if unset). */
  tokenFor(homeUniqueId: string): string {
    return this.masterSecret
      ? deriveEdgeToken(this.masterSecret, homeUniqueId)
      : '';
  }

  /** Signed offline bundle for a home (HTTP pull fallback for the edge). */
  async getSignedBundle(homeUniqueId: string): Promise<SignedEdgeBundle | null> {
    return buildSignedEdgeBundle(this.db, homeUniqueId, this.tokenFor(homeUniqueId));
  }

  /** Ingest a batch of edge executions idempotently (dedup by home + dedup_key). */
  async ingestExecutions(
    homeUniqueId: string,
    executions: EdgeExecutionInput[],
  ): Promise<IngestResult> {
    const home = await this.db.home.findUnique({
      where: { unique_id: homeUniqueId },
      select: { id: true },
    });
    if (!home) return { accepted: [], duplicates: [] };

    const accepted: string[] = [];
    const duplicates: string[] = [];

    for (const e of executions) {
      const cacheKey = `edge:dedup:${home.id}:${e.dedup_key}`;
      // Fast path: Redis set-if-not-exists within the dedup window.
      const isNew = await this.cache.setnx(cacheKey, 1, DEDUP_TTL_SECONDS);
      if (!isNew) {
        duplicates.push(e.dedup_key);
        continue;
      }
      try {
        await this.db.edgeExecution.create({
          data: {
            home_id: home.id,
            rule_id: e.rule_id,
            device_id: e.device_id,
            triggered_at: new Date(e.triggered_at),
            conditions_met: e.conditions_met,
            executed: e.executed,
            results_count: e.results_count,
            source: e.source,
            error: e.error,
            dedup_key: e.dedup_key,
          },
        });
        accepted.push(e.dedup_key);
      } catch (err: any) {
        // Unique violation → already ingested (backstop for cache misses).
        if (err?.code === 'P2002') duplicates.push(e.dedup_key);
        else {
          this.logger.error(`Ingest failed for ${e.dedup_key}: ${err?.message}`);
          // Let the edge retry later: release the cache marker.
          await this.cache.del(cacheKey);
        }
      }
    }

    return { accepted, duplicates };
  }

  /**
   * Record the commands a home's edge ran for its displays (hub mode), once
   * each (dedup by home + requestId for 24 h, in Redis only: nothing else
   * would ever repeat them). Only devices and displays of that home count;
   * an item that matches neither is skipped (and remembered as seen) so the
   * edge does not retry it forever.
   */
  async ingestDisplayCommands(
    homeUniqueId: string,
    body: unknown,
  ): Promise<DisplayIngestResult> {
    const parsed = edgeDisplayCommandUploadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: parsed.error.issues
          .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
          .join('; '),
      });
    }
    const { items } = parsed.data;
    const result: DisplayIngestResult = {
      accepted: [],
      duplicates: [],
      skipped: [],
    };
    const home = await this.db.home.findUnique({
      where: { unique_id: homeUniqueId },
      select: { id: true, organization_id: true },
    });
    if (!home || items.length === 0) return result;

    const scope = { home_id: home.id, organization_id: home.organization_id };
    const [displays, devices] = await Promise.all([
      // Revoked ones too: what a display ran before it was revoked happened.
      this.db.displayToken.findMany({
        where: {
          ...scope,
          id: { in: [...new Set(items.map((i) => i.displayId))] },
        },
        select: { id: true },
      }),
      this.db.device.findMany({
        where: {
          ...scope,
          unique_id: { in: [...new Set(items.map((i) => i.uniqueId))] },
        },
        select: { id: true, unique_id: true, protocol: true },
      }),
    ]);
    const displayIds = new Set(displays.map((d) => d.id));
    const deviceIds = new Map(
      devices.map((d) => [`${d.protocol}\u0000${d.unique_id}`, d.id]),
    );

    for (const item of items) {
      const key = `edge:display-cmd:${home.id}:${item.requestId}`;
      if (!(await this.cache.setnx(key, 1, DEDUP_TTL_SECONDS))) {
        result.duplicates.push(item.requestId);
        continue;
      }
      const deviceId = deviceIds.get(`${item.protocol}\u0000${item.uniqueId}`);
      if (!deviceId || !displayIds.has(item.displayId)) {
        this.logger.warn(
          `home ${home.id}: display command ${item.requestId} skipped (unknown ${deviceId ? 'display' : 'device'})`,
        );
        result.skipped.push(item.requestId);
        continue;
      }
      const executedAt = new Date(item.executedAt);
      try {
        await this.db.commandExecution.create({
          data: {
            device_id: deviceId,
            user_id: null,
            source: 'display',
            display_token_id: item.displayId,
            command: item.command as Prisma.InputJsonValue,
            ok: item.ok,
            code: item.code ?? null,
            // The edge's clock, never ahead of ours.
            sent_at:
              executedAt.getTime() > Date.now() ? new Date() : executedAt,
          },
        });
        result.accepted.push(item.requestId);
      } catch (err: any) {
        this.logger.error(
          `display command ${item.requestId} not recorded: ${err?.message}`,
        );
        // Let the edge retry later: release the marker.
        await this.cache.del(key);
      }
    }
    return result;
  }
}
