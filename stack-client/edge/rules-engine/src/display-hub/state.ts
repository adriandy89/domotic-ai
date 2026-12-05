import {
  applyValueTemplate,
  deriveAvailability,
  deriveEntities,
  DeviceProtocol,
  HaDeviceAttributes,
  isHaProtocol,
  transformAggregateState,
} from '../vendor/protocols';
import { DeviceRegistry } from './registry';

/** What a display gets for a device: its merged data and availability. */
export interface HubDeviceState {
  data: Record<string, unknown>;
  /** null until the device has said (no availability message yet). */
  online: boolean | null;
  /** ISO-8601 UTC of the last change. */
  updatedAt: string;
}

export interface StateUpdate {
  protocol: string;
  uniqueId: string;
  state: HubDeviceState;
}

/** A device sending ever-new keys cannot grow the hub's memory without end. */
const MAX_KEYS = 200;

function text(payload: Buffer): string {
  return payload.toString().replace(/\u0000/g, '');
}

function jsonObject(raw: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** As mqtt-core: `{"state":"online"}`, or a plain `online`/`offline`. */
export function interpretAvailability(
  raw: string,
  attributes: unknown,
): boolean | undefined {
  const config = (attributes as HaDeviceAttributes | null | undefined)?.config;
  const avail = deriveAvailability(config);
  const on = avail?.payloadOnline ?? 'online';
  const off = avail?.payloadOffline ?? 'offline';
  let token = raw;
  try {
    const parsed = JSON.parse(raw);
    token =
      parsed && typeof parsed === 'object'
        ? String((parsed as Record<string, unknown>)[avail?.field ?? 'state'])
        : String(parsed);
  } catch {
    token = raw;
  }
  if (token === on) return true;
  if (token === off) return false;
  return undefined;
}

/**
 * Reads the home's raw traffic on the local broker the way mqtt-core does and
 * keeps each device's merged state, so the displays get one normalized,
 * retained message per device instead of every protocol's quirks:
 * zigbee state (`zigbee/{id}`), HA per-entity topics through their
 * value_template (Z-Wave), HA aggregate `…/{id}/state`, and availability.
 * Discovery configs feed the registry and are never taken for state.
 */
export class StateTracker {
  private readonly states = new Map<string, HubDeviceState>();
  private readonly prefix: string;

  constructor(
    private readonly homeUniqueId: string,
    private readonly registry: DeviceRegistry,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.prefix = `home/id/${homeUniqueId}/`;
  }

  /** The update to publish for this message, or null when nothing changed. */
  handle(topic: string, payload: Buffer): StateUpdate | null {
    if (!topic.startsWith(this.prefix)) return null;
    const parts = topic.split('/');
    if (parts.length < 5) return null;
    const seg = parts[3];
    if (seg === 'edge') return null;

    if (seg === 'discovery') {
      this.registry.haDiscovery(parts.slice(4), payload);
      return null;
    }
    if (parts.length === 6 && parts[5] === 'availability' && parts[4] !== 'bridge') {
      const raw = text(payload).trim();
      if (!raw) return null;
      const device = this.registry.get(seg, parts[4]);
      const online = interpretAvailability(raw, device?.attributes);
      if (online === undefined) return null;
      return this.merge(seg, parts[4], {}, online);
    }
    if (parts[4] === 'bridge') {
      if (seg === DeviceProtocol.ZIGBEE && parts.length === 6 && parts[5] === 'devices') {
        this.registry.zigbeeDevices(payload);
      }
      return null;
    }
    if (seg === DeviceProtocol.ZIGBEE) {
      if (parts.length !== 5) return null;
      const data = jsonObject(text(payload));
      return data ? this.merge(seg, parts[4], data) : null;
    }
    return this.haState(topic, parts, payload);
  }

  private haState(topic: string, parts: string[], payload: Buffer): StateUpdate | null {
    const raw = text(payload);
    const entry = this.registry.stateEntry(topic);
    if (entry) {
      let value: unknown;
      let valueJson: unknown;
      try {
        valueJson = JSON.parse(raw);
        value = valueJson;
      } catch {
        value = raw;
      }
      if (entry.valueTemplate) {
        value = applyValueTemplate(entry.valueTemplate, {
          value: raw,
          value_json: valueJson,
        });
      }
      return this.merge(entry.protocol, entry.uniqueId, { [entry.property]: value });
    }
    if (parts.length !== 6 || parts[5] !== 'state' || !isHaProtocol(parts[3])) {
      return null;
    }
    const message = jsonObject(raw);
    if (!message) return null;
    const [protocol, uniqueId] = [parts[3], parts[4]];
    const attrs = this.registry.get(protocol, uniqueId)?.attributes as
      | HaDeviceAttributes
      | undefined;
    let data = message;
    if (attrs?.source === 'hadiscovery' && attrs.config) {
      try {
        data = transformAggregateState(message, deriveEntities(attrs.config), topic, raw);
      } catch {
        data = message;
      }
    }
    return this.merge(protocol, uniqueId, data);
  }

  private merge(
    protocol: string,
    uniqueId: string,
    data: Record<string, unknown>,
    online?: boolean,
  ): StateUpdate | null {
    const k = `${protocol}\u0000${uniqueId}`;
    const prev = this.states.get(k);
    // No prototype: a key named `__proto__` is just a key.
    const next: Record<string, unknown> = Object.assign(
      Object.create(null),
      prev?.data,
    );
    for (const [name, value] of Object.entries(data)) {
      if (!(name in next) && Object.keys(next).length >= MAX_KEYS) continue;
      next[name] = value;
    }
    const nextOnline = online ?? prev?.online ?? null;
    if (
      prev &&
      prev.online === nextOnline &&
      JSON.stringify(prev.data) === JSON.stringify(next)
    ) {
      return null;
    }
    const state = {
      data: next,
      online: nextOnline,
      updatedAt: this.now().toISOString(),
    };
    this.states.set(k, state);
    return { protocol, uniqueId, state };
  }
}
