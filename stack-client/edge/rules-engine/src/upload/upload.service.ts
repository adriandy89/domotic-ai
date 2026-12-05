import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { EDGE_CONFIG, EdgeConfig } from '../config';
import { SqliteService } from '../store/sqlite.service';

const UPLOAD_INTERVAL_MS = 60_000;
/** The platform takes at most this many per call (EDGE_DISPLAY_COMMANDS_MAX). */
export const DISPLAY_COMMANDS_BATCH = 100;

/**
 * Drains the local executions buffer to central when connectivity is available.
 * Idempotent on the server (dedup by home + dedup_key); both accepted and
 * duplicate keys are cleared locally so the buffer can't grow unbounded.
 */
@Injectable()
export class UploadService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UploadService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(EDGE_CONFIG) private readonly config: EdgeConfig,
    private readonly sqlite: SqliteService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(
      () =>
        this.flush().catch((e: unknown) =>
          this.logger.error(`Upload failed: ${(e as Error)?.message}`),
        ),
      UPLOAD_INTERVAL_MS,
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async flush(): Promise<void> {
    await this.flushExecutions();
    await this.flushDisplayCommands();
  }

  /**
   * Commands the display hub ran, for the platform's audit trail
   * (`source: 'display'`). Accepted, duplicate and skipped (device or display
   * unknown there: retrying cannot help) are all cleared.
   */
  async flushDisplayCommands(): Promise<void> {
    if (!this.config.centralApiUrl) return;
    let pending: ReturnType<SqliteService['pendingDisplayCommands']>;
    try {
      pending = this.sqlite.pendingDisplayCommands(DISPLAY_COMMANDS_BATCH);
    } catch (e: unknown) {
      this.logger.error(`Display commands not read: ${(e as Error)?.message}`);
      return;
    }
    if (pending.length === 0) return;
    const url = `${this.config.centralApiUrl}/api/v1/edge/display-commands`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Edge-Token': this.config.edgeAuthToken,
        },
        body: JSON.stringify({
          homeUniqueId: this.config.homeUniqueId,
          items: pending.map((c) => ({
            requestId: c.requestId,
            displayId: c.displayId,
            protocol: c.protocol,
            uniqueId: c.uniqueId,
            command: c.command,
            ok: c.ok,
            ...(c.code && { code: c.code }),
            executedAt: new Date(c.executedAt).toISOString(),
          })),
        }),
      });
      if (!res.ok) {
        this.logger.warn(`Display commands upload → HTTP ${res.status}; will retry`);
        return;
      }
      const {
        accepted = [],
        duplicates = [],
        skipped = [],
      } = (await res.json()) as {
        accepted?: string[];
        duplicates?: string[];
        skipped?: string[];
      };
      this.sqlite.forgetDisplayCommands([...accepted, ...duplicates, ...skipped]);
      this.logger.log(
        `Uploaded ${accepted.length} display command(s), ${duplicates.length} duplicate(s), ${skipped.length} skipped`,
      );
    } catch (e: any) {
      this.logger.warn(`Display commands upload failed (offline?): ${e?.message}`);
    }
  }

  async flushExecutions(): Promise<void> {
    if (!this.config.centralApiUrl) return;
    const pending = this.sqlite.pendingExecutions();
    if (pending.length === 0) return;

    const url = `${this.config.centralApiUrl}/api/v1/edge/executions`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Edge-Token': this.config.edgeAuthToken,
        },
        body: JSON.stringify({
          homeUniqueId: this.config.homeUniqueId,
          executions: pending.map((e) => ({
            dedup_key: e.dedup_key,
            rule_id: e.rule_id,
            device_id: e.device_id,
            triggered_at: e.triggered_at,
            conditions_met: e.conditions_met,
            executed: e.executed,
            results_count: e.results_count,
            source: e.source,
            error: e.error,
          })),
        }),
      });
      if (!res.ok) {
        this.logger.warn(`Upload → HTTP ${res.status}; will retry`);
        return;
      }
      const { accepted = [], duplicates = [] } = (await res.json()) as {
        accepted: string[];
        duplicates: string[];
      };
      this.sqlite.markUploaded([...accepted, ...duplicates]);
      this.logger.log(
        `Uploaded ${accepted.length} execution(s), ${duplicates.length} duplicate(s)`,
      );
    } catch (e: any) {
      this.logger.warn(`Upload failed (offline?): ${e?.message}`);
    }
  }
}
