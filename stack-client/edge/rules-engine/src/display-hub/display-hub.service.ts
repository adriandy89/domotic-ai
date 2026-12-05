import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { EDGE_CONFIG, EdgeConfig } from '../config';
import { CommandService } from '../command/command.service';
import { MqttService } from '../mqtt/mqtt.service';
import { RulesStoreService } from '../rules/rules-store.service';
import { SqliteService } from '../store/sqlite.service';
import { getAdapter, isKnownProtocol } from '../vendor/protocols';
import { commandRefusal } from '../vendor/protocols/shared/command-policy';
import type { DeviceAction } from '../vendor/protocols';
import type { EdgeDisplay } from '../vendor/rules-evaluator';
import { DeviceRegistry, isDeviceTopic } from './registry';
import { StateTracker } from './state';
import { HUB_OFFLINE, HUB_ONLINE, HubTopics, isUuid } from './topics';

/** A retried request id within this window gets the first answer back. */
export const DEDUP_MS = 60_000;
/** Per display: at most this many commands in `RATE_WINDOW_MS`. */
export const RATE_MAX = 20;
export const RATE_WINDOW_MS = 10_000;
/** As the platform (`DISPLAY_COMMAND_MAX_KEYS`). */
const MAX_KEYS = 8;
const MAX_PAYLOAD = 16 * 1024;
/**
 * How deep a command's values may nest. The adapters recurse over them
 * (`JSON.stringify` of a few thousand levels overflows the stack, and a
 * rejection nobody catches ends the engine with its offline rules).
 */
const MAX_DEPTH = 8;
/** A command key: a device property name, never a prototype member. */
const COMMAND_KEY = /^[A-Za-z0-9_-]{1,64}$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Request ids remembered at once (each display is rate-limited too). */
const MAX_SEEN = 10_000;
/** A run that never ended (a broker that never answered) is forgotten. */
const STUCK_MS = 10 * 60_000;
/**
 * States larger than this are not published: a display drops a packet over
 * 64 KiB and its session with it, and a retained one would do it forever.
 */
export const MAX_STATE_BYTES = 32 * 1024;
/** How long a command waits for the broker's PUBACK. */
const PUBLISH_WAIT_MS = 5_000;
/** Saying "offline" on the way out waits no longer: the LWT says it anyway. */
const SHUTDOWN_WAIT_MS = 2_000;
/** One warning per subject in this window: a flood must not fill the SD card. */
const WARN_EVERY_MS = 60_000;

export interface HubReply {
  requestId: string;
  ok: boolean;
  code?: string;
}

interface Request {
  requestId: string;
  protocol: string;
  uniqueId: string;
  command: Record<string, unknown>;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** A display sends absolute values: a toggle could flip twice on a retry. */
const isToggle = (v: unknown) =>
  typeof v === 'string' && v.trim().toLowerCase() === 'toggle';

/** Nested at most `left` levels (stops counting as soon as it is deeper). */
function shallow(v: unknown, left: number): boolean {
  if (v === null || typeof v !== 'object') return true;
  if (left <= 0) return false;
  const children = Array.isArray(v) ? v : Object.values(v);
  return children.every((c) => shallow(c, left - 1));
}

function actionsOf(protocol: string, attributes: unknown): DeviceAction[] {
  try {
    return getAdapter(protocol).getAvailableActions(attributes);
  } catch {
    return [];
  }
}

/**
 * The request id alone (to answer), then the whole request (or why not).
 * Everything after this trusts the shape: same limits as the platform's
 * upload, so whatever runs here can be audited there.
 */
function parseRequest(
  payload: Buffer,
): { requestId: string; request?: Request } | null {
  if (payload.length > MAX_PAYLOAD) return null;
  let body: unknown;
  try {
    body = JSON.parse(payload.toString());
  } catch {
    return null;
  }
  if (!isPlainObject(body) || !isUuid(body.requestId)) return null;
  const { requestId, protocol, uniqueId, command } = body;
  const keys = isPlainObject(command) ? Object.keys(command) : [];
  const ok =
    typeof protocol === 'string' &&
    protocol.length > 0 &&
    protocol.length <= 32 &&
    typeof uniqueId === 'string' &&
    uniqueId.length > 0 &&
    uniqueId.length <= 128 &&
    isPlainObject(command) &&
    keys.length > 0 &&
    keys.length <= MAX_KEYS &&
    keys.every((k) => COMMAND_KEY.test(k) && !RESERVED_KEYS.has(k)) &&
    Object.values(command).every((v) => shallow(v, MAX_DEPTH));
  return ok
    ? { requestId, request: { requestId, protocol, uniqueId, command } }
    : { requestId };
}

/**
 * Display hub (`DISPLAY_HUB_ENABLED=true`): the home's displays command
 * devices through the LOCAL broker, with or without internet.
 *
 * - Commands: `edge/display/{displayId}/cmd` → checked like the platform's
 *   `/display/command` (the display must be in the signed bundle, and the
 *   device in its list of what displays may command; `allowControl` enforced
 *   HERE whatever the display claims; no toggles), built by the vendored
 *   adapters, published, answered on `{displayId}/res/{requestId}` and
 *   buffered for the platform's audit trail. A request id runs once (24 h).
 * - Critical actions (locks, sirens) never run here: until the hub speaks
 *   TLS, a display's password crosses the LAN in clear. They go through the
 *   platform (HTTPS); the hub answers `HUB_NO_CRITICAL`.
 * - States: each listed device's merged, normalized state, retained on
 *   `state/{protocol}/{uniqueId}`.
 * - Health: `hub/status` retained online, with an LWT offline.
 *
 * It reads what the ingest's `home/id/{home}/+/#` subscription delivers and
 * subscribes to nothing itself: a second, overlapping subscription would get
 * every message twice. Nothing a display sends may throw out of here: an
 * unhandled rejection would end the engine, offline rules included.
 */
@Injectable()
export class DisplayHubService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DisplayHubService.name);
  private readonly topics: HubTopics;
  private readonly registry: DeviceRegistry;
  private readonly tracker: StateTracker;
  /** `displayId:requestId` → when it came, and its answer once known. */
  private readonly seen = new Map<string, { at: number; reply?: HubReply }>();
  private readonly recent = new Map<string, number[]>();
  private readonly warned = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private enabled = false;

  constructor(
    @Inject(EDGE_CONFIG) private readonly config: EdgeConfig,
    private readonly mqtt: MqttService,
    private readonly commands: CommandService,
    private readonly store: RulesStoreService,
    private readonly sqlite: SqliteService,
  ) {
    this.topics = new HubTopics(config.homeUniqueId);
    this.registry = new DeviceRegistry(config.homeUniqueId);
    this.tracker = new StateTracker(config.homeUniqueId, this.registry);
  }

  onModuleInit(): void {
    if (!this.config.displayHubEnabled) return;
    this.enabled = true;
    this.mqtt.onMessage((topic, payload, retained) =>
      this.handle(topic, payload, retained),
    );
    this.mqtt.onConnect(() =>
      this.mqtt.publish(this.topics.status, HUB_ONLINE, { retain: true }),
    );
    this.timer = setInterval(() => this.tick(Date.now()), DEDUP_MS / 2);
    this.timer.unref?.();
    this.logger.log(`Display hub on: ${this.topics.base}/#`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (!this.enabled || !this.mqtt.connected) return;
    try {
      await this.mqtt.publishAsync(this.topics.status, HUB_OFFLINE, {
        retain: true,
        timeoutMs: SHUTDOWN_WAIT_MS,
      });
    } catch {
      // The LWT says it anyway.
    }
  }

  handle(topic: string, payload: Buffer, retained = false): void {
    const displayId = this.topics.cmdDisplayId(topic);
    if (displayId) {
      if (retained) {
        // It would run again on every resubscription, months later.
        this.warn(displayId, `display ${displayId}: retained command ignored`);
        return;
      }
      this.command(displayId, payload, Date.now()).catch((e: unknown) =>
        this.logger.error(`display ${displayId}: ${(e as Error)?.message}`),
      );
      return;
    }
    const update = this.tracker.handle(topic, payload);
    if (!update) return;
    // Only what the displays may see (enabled devices of the home).
    if (!this.store.displayDevice(update.protocol, update.uniqueId)) return;
    const to = this.topics.state(update.protocol, update.uniqueId);
    if (!to) return;
    const body = JSON.stringify(update.state);
    if (Buffer.byteLength(body) > MAX_STATE_BYTES) {
      this.warn(to, `${update.uniqueId}: state too large for the displays, not published`);
      return;
    }
    this.mqtt.publish(to, body, { retain: true });
  }

  /** Answers on `{displayId}/res/{requestId}`; never rejects. */
  async command(displayId: string, payload: Buffer, now: number): Promise<void> {
    const parsed = parseRequest(payload);
    if (!parsed) {
      this.warn(displayId, `display ${displayId}: unreadable command dropped`);
      return;
    }
    const { requestId, request } = parsed;
    let reply: HubReply | null;
    try {
      reply = await this.answer(displayId, requestId, request, now);
    } catch (e: unknown) {
      this.logger.error(`display ${displayId}: ${requestId} failed: ${(e as Error)?.message}`);
      reply = { requestId, ok: false, code: 'INTERNAL' };
    }
    if (reply) await this.reply(displayId, reply);
  }

  /** The answer, or null while a copy of this request is still running. */
  private async answer(
    displayId: string,
    requestId: string,
    request: Request | undefined,
    now: number,
  ): Promise<HubReply | null> {
    const refuse = (code: string): HubReply => ({ requestId, ok: false, code });
    // Who and how fast first: only what a live display may run is remembered,
    // so one display cannot crowd out the others.
    const display = this.store.display(displayId);
    if (!display) {
      this.warn(displayId, `display ${displayId}: not a live display of this home`);
      return refuse('UNKNOWN_DISPLAY');
    }
    const key = `${displayId}:${requestId}`;
    const prior = this.seen.get(key);
    // A retry or a duplicate delivery: the first answer again, or nothing
    // while it is still on its way (that answer is coming).
    if (prior && (!prior.reply || now - prior.at < DEDUP_MS)) {
      return prior.reply ?? null;
    }
    if (!this.withinRate(displayId, now)) return refuse('RATE_LIMITED');
    if (!request) return refuse('INVALID_REQUEST');
    if (this.seen.size >= MAX_SEEN) this.prune(now);
    if (this.seen.size >= MAX_SEEN) return refuse('RATE_LIMITED');
    // Once for good, past the memory above and restarts.
    if (!this.sqlite.claimDisplayRequest(requestId, now)) {
      return refuse('DUPLICATE_REQUEST');
    }
    this.seen.set(key, { at: now });
    const reply = await this.run(displayId, display, request, now).catch(
      (e: unknown): HubReply => {
        this.logger.error(`display ${displayId}: ${requestId} failed: ${(e as Error)?.message}`);
        return refuse('INTERNAL');
      },
    );
    this.seen.set(key, { at: now, reply });
    return reply;
  }

  private async run(
    displayId: string,
    display: EdgeDisplay,
    request: Request,
    now: number,
  ): Promise<HubReply> {
    const { requestId } = request;
    const refuse = (code: string): HubReply => ({ requestId, ok: false, code });
    if (Object.values(request.command).some(isToggle)) {
      return refuse('INVALID_COMMAND');
    }
    const device = this.device(request.protocol, request.uniqueId);
    if (!device) return refuse('DEVICE_NOT_FOUND');

    // Nothing critical here, whatever the display may do through the
    // platform: its password crosses the LAN in clear (no TLS yet).
    const refusal = commandRefusal({
      mayControl: display.allowControl,
      mayCritical: false,
      actions: () => actionsOf(device.protocol, device.attributes),
      command: request.command,
    });
    if (refusal?.reason === 'NO_CONTROL') return refuse('FORBIDDEN_CONTROL');
    if (refusal) {
      return refuse(display.allowCritical ? 'HUB_NO_CRITICAL' : 'FORBIDDEN_CRITICAL');
    }

    const reply = await this.execute(displayId, requestId, device, request.command);
    try {
      this.sqlite.bufferDisplayCommand({
        requestId,
        displayId,
        protocol: device.protocol,
        uniqueId: device.uniqueId,
        command: request.command,
        ok: reply.ok,
        ...(reply.code && { code: reply.code }),
        executedAt: now,
      });
    } catch (e: unknown) {
      // It ran (or not) all the same: the display gets its answer.
      this.logger.error(`display command ${requestId} not kept for audit: ${(e as Error)?.message}`);
    }
    return reply;
  }

  private async execute(
    displayId: string,
    requestId: string,
    device: { id: string; uniqueId: string; protocol: string; attributes: unknown },
    command: Record<string, unknown>,
  ): Promise<HubReply> {
    const refuse = (code: string): HubReply => ({ requestId, ok: false, code });
    let built: ReturnType<CommandService['build']>;
    try {
      built = this.commands.build(device, command);
    } catch (e: unknown) {
      this.logger.warn(`${device.uniqueId}: command not built: ${(e as Error)?.message}`);
      return refuse('INVALID_COMMAND');
    }
    if (!built.ok) return refuse('INVALID_COMMAND');
    // Device data names the topics: never one outside this home, nor the
    // engine's own (another display's command topic).
    if (!built.messages.every((m) => isDeviceTopic(m.topic, this.config.homeUniqueId))) {
      this.logger.warn(`${device.uniqueId}: command topic outside the home refused`);
      return refuse('INVALID_COMMAND');
    }
    // mqtt.js would queue it and send it whenever the broker is back: late,
    // after the display has given up on it.
    if (!this.mqtt.connected) return refuse('PUBLISH_FAILED');
    try {
      for (const m of built.messages) {
        await this.mqtt.publishAsync(m.topic, m.payload, { timeoutMs: PUBLISH_WAIT_MS });
        // The keys only: a value may be a keypad code.
        this.logger.log(`display ${displayId} → ${m.topic} [${Object.keys(command).join(', ')}]`);
      }
      return { requestId, ok: true };
    } catch (e: unknown) {
      this.logger.error(`display command ${requestId} not published: ${(e as Error)?.message}`);
      return refuse('PUBLISH_FAILED');
    }
  }

  /**
   * A device the platform lists for the displays (enabled, of the home), with
   * its attributes from the local registry (every device the broker has
   * announced), else from the bundle.
   */
  private device(protocol: string, uniqueId: string) {
    if (!isKnownProtocol(protocol)) return undefined;
    if (!this.store.displayDevice(protocol, uniqueId)) return undefined;
    const local = this.registry.get(protocol, uniqueId);
    if (local) return { id: uniqueId, ...local };
    const bundled = this.store.deviceByUniqueId(uniqueId);
    return bundled?.protocol === protocol ? bundled : undefined;
  }

  private withinRate(displayId: string, now: number): boolean {
    const times = (this.recent.get(displayId) ?? []).filter(
      (t) => now - t < RATE_WINDOW_MS,
    );
    if (times.length >= RATE_MAX) {
      this.recent.set(displayId, times);
      return false;
    }
    times.push(now);
    this.recent.set(displayId, times);
    return true;
  }

  private async reply(displayId: string, reply: HubReply): Promise<void> {
    try {
      await this.mqtt.publishAsync(
        this.topics.res(displayId, reply.requestId),
        JSON.stringify(reply),
        { timeoutMs: PUBLISH_WAIT_MS },
      );
    } catch (e: unknown) {
      this.warn(`res:${displayId}`, `reply ${reply.requestId} not sent: ${(e as Error)?.message}`);
    }
  }

  private warn(subject: string, message: string, now = Date.now()): void {
    if (now - (this.warned.get(subject) ?? -Infinity) < WARN_EVERY_MS) return;
    this.warned.set(subject, now);
    this.logger.warn(message);
  }

  private tick(now: number): void {
    this.prune(now);
    try {
      this.sqlite.pruneDisplayRequests(now);
    } catch (e: unknown) {
      this.logger.error(`display request ids not pruned: ${(e as Error)?.message}`);
    }
  }

  prune(now: number): void {
    for (const [k, v] of this.seen) {
      const age = now - v.at;
      if ((age >= DEDUP_MS && v.reply) || age >= STUCK_MS) this.seen.delete(k);
    }
    for (const [k, times] of this.recent) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) this.recent.delete(k);
    }
    for (const [k, at] of this.warned) {
      if (now - at >= WARN_EVERY_MS) this.warned.delete(k);
    }
  }
}
