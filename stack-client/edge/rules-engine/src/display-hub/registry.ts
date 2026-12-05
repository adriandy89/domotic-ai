import {
  DeviceProtocol,
  deriveEntities,
  getAdapter,
  HaDeviceAttributes,
  HaRawConfig,
} from '../vendor/protocols';

/** A device the hub can command, as the platform would store it. */
export interface HubDevice {
  protocol: string;
  uniqueId: string;
  attributes: unknown;
}

/** One HA entity's own state topic (not shared with its siblings). */
export interface HaStateEntry {
  protocol: string;
  uniqueId: string;
  property: string;
  valueTemplate?: string;
}

const key = (protocol: string, uniqueId: string) => `${protocol}\u0000${uniqueId}`;

/**
 * A concrete topic inside the home's namespace (mirrors mqtt-core's
 * `isHomeTopic`): no wildcards or NUL.
 */
export function isHomeTopic(topic: unknown, homeUniqueId: string): boolean {
  if (typeof topic !== 'string' || !homeUniqueId) return false;
  const prefix = `home/id/${homeUniqueId}/`;
  return (
    topic.length > prefix.length &&
    topic.startsWith(prefix) &&
    !/[+#\u0000]/.test(topic)
  );
}

/**
 * A topic a device lives on: inside the home, and not the engine's own
 * (`edge/…`: the rules bundle, the displays' commands and answers). A device
 * whose discovery names one of those is refused: a command to it would land
 * on another display's command topic, with that display's rights.
 */
export function isDeviceTopic(topic: unknown, homeUniqueId: string): boolean {
  return (
    isHomeTopic(topic, homeUniqueId) &&
    !(topic as string).startsWith(`home/id/${homeUniqueId}/edge/`)
  );
}

function commandTopicsOutsideHome(
  config: HaRawConfig | undefined,
  homeUniqueId: string,
): string[] {
  const topics: (string | undefined)[] = [];
  for (const e of deriveEntities(config)) {
    topics.push(e.commandTopic, e.brightnessCommandTopic);
  }
  return topics.filter(
    (t): t is string => t !== undefined && !isDeviceTopic(t, homeUniqueId),
  );
}

function parseJson(payload: Buffer): unknown {
  const text = payload.toString().replace(/\u0000/g, '');
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Every device of the home the hub can command, built like the platform's
 * registry (mqtt-core) from the retained discovery on the local broker:
 * zigbee2mqtt's `zigbee/bridge/devices` and the HA-Discovery `discovery/#`
 * configs, through the same (vendored) protocol adapters. Not only the
 * devices used by rules (those are all the bundle carries).
 */
export class DeviceRegistry {
  private readonly devices = new Map<string, HubDevice>();
  /** HA state topic → the one entity it belongs to (per-entity state). */
  private readonly haIndex = new Map<string, HaStateEntry>();
  /** Device key → the state topics it put in `haIndex`. */
  private readonly haTopicsOf = new Map<string, string[]>();

  constructor(private readonly homeUniqueId: string) {}

  get(protocol: string, uniqueId: string): HubDevice | undefined {
    return this.devices.get(key(protocol, uniqueId));
  }

  get size(): number {
    return this.devices.size;
  }

  stateEntry(topic: string): HaStateEntry | undefined {
    return this.haIndex.get(topic);
  }

  /** The retained `bridge/devices` list: the whole zigbee network. */
  zigbeeDevices(payload: Buffer): boolean {
    const list = parseJson(payload);
    if (!Array.isArray(list)) return false;
    const adapter = getAdapter(DeviceProtocol.ZIGBEE);
    for (const [k, d] of this.devices) {
      if (d.protocol === DeviceProtocol.ZIGBEE) this.devices.delete(k);
    }
    for (const item of list) {
      const found = adapter.parseDiscovery(item);
      // Zigbee state lives at `.../zigbee/{id}`: an id with `/` has no topic.
      if (!found || found.uniqueId.includes('/')) continue;
      this.devices.set(key(DeviceProtocol.ZIGBEE, found.uniqueId), {
        protocol: DeviceProtocol.ZIGBEE,
        uniqueId: found.uniqueId,
        attributes: found.attributes,
      });
    }
    return true;
  }

  /**
   * One HA-Discovery config (`discovery/<component>/…/config`), merged into
   * its device. Ignored, as on the platform, when its protocol cannot be
   * told or a command topic leaves the home.
   */
  haDiscovery(rest: string[], payload: Buffer): HubDevice | null {
    if (rest[rest.length - 1] !== 'config') return null;
    const config = parseJson(payload);
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return null;
    }
    const adapter = getAdapter(DeviceProtocol.WIFI);
    const found = adapter.parseDiscovery({ topicParts: rest, payload: config });
    if (!found?.protocol) return null;
    const k = key(found.protocol, found.uniqueId);
    const existing = this.devices.get(k);
    const attributes = adapter.mergeDiscovery
      ? adapter.mergeDiscovery(existing?.attributes, found)
      : found.attributes;
    const merged = (attributes as HaDeviceAttributes | undefined)?.config;
    if (commandTopicsOutsideHome(merged, this.homeUniqueId).length > 0) {
      return null;
    }
    const device = {
      protocol: found.protocol,
      uniqueId: found.uniqueId,
      attributes,
    };
    this.devices.set(k, device);
    this.indexStateTopics(device);
    return device;
  }

  /** As mqtt-core: an entity's own state topic; shared ones are aggregate. */
  private indexStateTopics(device: HubDevice): void {
    const k = key(device.protocol, device.uniqueId);
    for (const topic of this.haTopicsOf.get(k) ?? []) {
      const entry = this.haIndex.get(topic);
      if (entry && key(entry.protocol, entry.uniqueId) === k) {
        this.haIndex.delete(topic);
      }
    }
    const config = (device.attributes as HaDeviceAttributes | undefined)
      ?.config;
    const entities = deriveEntities(config);
    const owners = new Map<string, number>();
    for (const e of entities) {
      if (e.stateTopic) owners.set(e.stateTopic, (owners.get(e.stateTopic) ?? 0) + 1);
    }
    const mine: string[] = [];
    for (const e of entities) {
      if (!e.stateTopic || owners.get(e.stateTopic) !== 1) continue;
      if (!isDeviceTopic(e.stateTopic, this.homeUniqueId)) continue;
      this.haIndex.set(e.stateTopic, {
        protocol: device.protocol,
        uniqueId: device.uniqueId,
        property: e.property,
        valueTemplate: e.valueTemplate,
      });
      mine.push(e.stateTopic);
    }
    this.haTopicsOf.set(k, mine);
  }
}
