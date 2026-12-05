import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  EdgeApplianceMonitor,
  EdgeBundle,
  EdgeDeviceMeta,
  EdgeDisplay,
  EdgeRule,
} from '../vendor/rules-evaluator';
import { SqliteService } from '../store/sqlite.service';

/**
 * In-memory view of the current rules bundle with lookups the engine needs.
 * Loaded from SQLite at boot and replaced by the sync service (Phase 4).
 */
const displayDeviceKey = (protocol: string, uniqueId: string) =>
  `${protocol}\u0000${uniqueId}`;

@Injectable()
export class RulesStoreService implements OnModuleInit {
  private readonly logger = new Logger(RulesStoreService.name);

  private bundle: EdgeBundle | null = null;
  private displayDevices = new Set<string>();
  private devicesById = new Map<string, EdgeDeviceMeta>();
  private devicesByUniqueId = new Map<string, EdgeDeviceMeta>();
  /** internal device id → rules that reference it in a condition. */
  private rulesByDeviceId = new Map<string, EdgeRule[]>();
  /** source plug unique_id → the active appliance monitor watching it. */
  private monitorsBySource = new Map<string, EdgeApplianceMonitor>();

  constructor(private readonly sqlite: SqliteService) {}

  onModuleInit(): void {
    const stored = this.sqlite.getBundle();
    if (stored) {
      this.setBundle(stored);
      this.logger.log(
        `Loaded bundle v${stored.version}: ${stored.rules.length} rules, ${stored.schedules.length} schedules`,
      );
    } else {
      this.logger.warn('No rules bundle yet; waiting for sync.');
    }
  }

  setBundle(bundle: EdgeBundle): void {
    this.bundle = bundle;
    this.displayDevices = new Set(
      (bundle.displayDevices ?? []).map((d) => displayDeviceKey(d.protocol, d.uniqueId)),
    );
    this.devicesById = new Map(bundle.devices.map((d) => [d.id, d]));
    this.devicesByUniqueId = new Map(
      bundle.devices.map((d) => [d.uniqueId, d]),
    );
    this.rulesByDeviceId = new Map();
    for (const rule of bundle.rules) {
      if (!rule.active) continue;
      const deviceIds = new Set(rule.conditions.map((c) => c.device_id));
      for (const id of deviceIds) {
        const list = this.rulesByDeviceId.get(id) ?? [];
        list.push(rule);
        this.rulesByDeviceId.set(id, list);
      }
    }
    this.monitorsBySource = new Map(
      (bundle.applianceMonitors ?? [])
        .filter((m) => m.active)
        .map((m) => [m.sourceDeviceUniqueId, m]),
    );
  }

  get version(): number {
    return this.bundle?.version ?? 0;
  }

  get timezone(): string | null {
    return this.bundle?.timezone ?? null;
  }

  get schedules() {
    return this.bundle?.schedules ?? [];
  }

  get rules() {
    return this.bundle?.rules ?? [];
  }

  deviceById(id: string): EdgeDeviceMeta | undefined {
    return this.devicesById.get(id);
  }

  deviceByUniqueId(uniqueId: string): EdgeDeviceMeta | undefined {
    return this.devicesByUniqueId.get(uniqueId);
  }

  /** Active rules whose conditions reference this internal device id. */
  rulesForDevice(deviceId: string): EdgeRule[] {
    return this.rulesByDeviceId.get(deviceId) ?? [];
  }

  /** The active appliance monitor watching this source plug, if any. */
  monitorForSource(sourceUniqueId: string): EdgeApplianceMonitor | undefined {
    return this.monitorsBySource.get(sourceUniqueId);
  }

  /** A live display of the home (hub mode), from the signed bundle. */
  display(id: string): EdgeDisplay | undefined {
    return this.bundle?.displays?.find((d) => d.id === id);
  }

  /**
   * Whether the home's displays may command this device through the hub: the
   * platform lists them (enabled, of the home). Without a list, none.
   */
  displayDevice(protocol: string, uniqueId: string): boolean {
    return this.displayDevices.has(displayDeviceKey(protocol, uniqueId));
  }

  get applianceMonitors(): EdgeApplianceMonitor[] {
    return this.bundle?.applianceMonitors ?? [];
  }
}
