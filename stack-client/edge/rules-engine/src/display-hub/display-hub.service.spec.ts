import { CommandService } from '../command/command.service';
import { EdgeConfig } from '../config';
import type { MqttService } from '../mqtt/mqtt.service';
import { RulesStoreService } from '../rules/rules-store.service';
import type { SqliteService } from '../store/sqlite.service';
import type {
  EdgeBundle,
  EdgeDisplay,
  EdgeDisplayDevice,
} from '../vendor/rules-evaluator';
import { DisplayHubService, MAX_STATE_BYTES, RATE_MAX } from './display-hub.service';
import { HUB_ONLINE } from './topics';

const HOME = 'home-1';
const DISPLAY = '0b6f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e11';
const OTHER_DISPLAY = '9c1f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e22';
const at = (s: string) => `home/id/${HOME}/${s}`;
const CMD = at(`edge/display/${DISPLAY}/cmd`);
const OTHER_CMD = at(`edge/display/${OTHER_DISPLAY}/cmd`);
/** What the platform lets the displays command (enabled devices of the home). */
const LISTED: EdgeDisplayDevice[] = [
  { protocol: 'zigbee', uniqueId: 'salon_lamp' },
  { protocol: 'zigbee', uniqueId: 'front_door' },
];
let n = 0;
const rid = () => `5d0a6e1f-8b7c-4d2e-a1f3-${String(++n).padStart(12, '0')}`;

const config: EdgeConfig = {
  homeUniqueId: HOME,
  mqttUrl: 'mqtt://localhost:1883',
  mqttClientId: 'test',
  rulesSyncTopic: at('edge/rules'),
  edgeAuthToken: 'secret',
  sqlitePath: ':memory:',
  watchdogIntervalSeconds: 300,
  timezone: 'UTC',
  displayHubEnabled: true,
};

const binary = (property: string, on: string, off: string) => ({
  type: 'binary',
  name: property,
  property,
  access: 7,
  value_on: on,
  value_off: off,
});
const bridgeDevices = [
  {
    friendly_name: 'salon_lamp',
    definition: { exposes: [{ type: 'light', features: [binary('state', 'ON', 'OFF')] }] },
  },
  {
    friendly_name: 'front_door',
    definition: { exposes: [{ type: 'lock', features: [binary('state', 'LOCK', 'UNLOCK')] }] },
  },
];

function bundle(
  displays: EdgeDisplay[],
  devices: EdgeBundle['devices'] = [],
  displayDevices: EdgeDisplayDevice[] | null = LISTED,
): EdgeBundle {
  return {
    homeUniqueId: HOME,
    organizationId: 'org-1',
    timezone: null,
    version: 1,
    devices,
    rules: [],
    schedules: [],
    displays,
    ...(displayDevices && { displayDevices }),
  };
}

function setup(
  opts: {
    displays?: EdgeDisplay[] | null;
    devices?: EdgeBundle['devices'];
    displayDevices?: EdgeDisplayDevice[] | null;
  } = {},
) {
  const published: { topic: string; payload: string; retain?: boolean }[] = [];
  let handler: ((t: string, p: Buffer, retained?: boolean) => void) | undefined;
  const mqtt = {
    connected: true,
    onMessage: jest.fn((h) => (handler = h)),
    onConnect: jest.fn((h) => h()),
    publish: jest.fn((topic, payload, o) => published.push({ topic, payload, retain: o?.retain })),
    publishAsync: jest.fn(async (topic, payload, o) => {
      published.push({ topic, payload, retain: o?.retain });
    }),
  };
  const claimed = new Set<string>();
  const sqlite = {
    bufferDisplayCommand: jest.fn(),
    getBundle: () => null,
    // Request ids taken for good (the hub's persistent dedupe).
    claimDisplayRequest: jest.fn((id: string) => !claimed.has(id) && !!claimed.add(id)),
    pruneDisplayRequests: jest.fn(),
  };
  const store = new RulesStoreService(sqlite as unknown as SqliteService);
  const displays =
    opts.displays === undefined
      ? [{ id: DISPLAY, allowControl: true, allowCritical: false }]
      : opts.displays;
  if (displays) {
    store.setBundle(
      bundle(
        displays,
        opts.devices,
        opts.displayDevices === undefined ? LISTED : opts.displayDevices,
      ),
    );
  }
  const commands = new CommandService(config, mqtt as unknown as MqttService);
  const hub = new DisplayHubService(
    config,
    mqtt as unknown as MqttService,
    commands,
    store,
    sqlite as unknown as SqliteService,
  );
  hub.onModuleInit();
  handler!(at('zigbee/bridge/devices'), Buffer.from(JSON.stringify(bridgeDevices)));
  const send = (body: unknown, topic = CMD, now = Date.now()) =>
    hub.command(
      hub['topics'].cmdDisplayId(topic)!,
      Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
      now,
    );
  const replies = (display = DISPLAY) =>
    published
      .filter((p) => p.topic.includes(`/edge/display/${display}/res/`))
      .map((p) => JSON.parse(p.payload));
  const deviceSets = () =>
    published
      .filter((p) => p.topic.endsWith('/set'))
      .map(({ topic, payload, retain }) => {
        if (retain) throw new Error(`a command was retained: ${topic}`);
        return { topic, payload };
      });
  return {
    hub,
    mqtt,
    sqlite,
    store,
    commands,
    published,
    handler: handler!,
    send,
    replies,
    deviceSets,
  };
}

afterEach(() => jest.useRealTimers());

describe('DisplayHubService', () => {
  it('does nothing at all unless DISPLAY_HUB_ENABLED', () => {
    const mqtt = { onMessage: jest.fn(), onConnect: jest.fn(), publish: jest.fn() };
    const hub = new DisplayHubService(
      { ...config, displayHubEnabled: false },
      mqtt as unknown as MqttService,
      {} as CommandService,
      {} as RulesStoreService,
      {} as SqliteService,
    );
    hub.onModuleInit();
    expect(mqtt.onMessage).not.toHaveBeenCalled();
    expect(mqtt.onConnect).not.toHaveBeenCalled();
    expect(mqtt.publish).not.toHaveBeenCalled();
  });

  it('says it is online, retained, on connect', () => {
    const { published } = setup();
    expect(published).toContainEqual({
      topic: at('edge/display/hub/status'),
      payload: HUB_ONLINE,
      retain: true,
    });
  });

  it('runs a command from a live display and answers it', async () => {
    const { send, replies, deviceSets, sqlite } = setup();
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(deviceSets()).toEqual([
      { topic: at('zigbee/salon_lamp/set'), payload: JSON.stringify({ state: 'ON' }) },
    ]);
    expect(replies()).toEqual([{ requestId, ok: true }]);
    expect(sqlite.bufferDisplayCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId,
        displayId: DISPLAY,
        protocol: 'zigbee',
        uniqueId: 'salon_lamp',
        command: { state: 'ON' },
        ok: true,
      }),
    );
  });

  it.each([
    ['a display not in the bundle', { displays: [{ id: OTHER_DISPLAY, allowControl: true, allowCritical: true }] }],
    ['no bundle yet', { displays: null }],
  ])('refuses %s (fail closed)', async (_, opts) => {
    const { send, replies, deviceSets, sqlite } = setup(opts as any);
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(replies()).toEqual([{ requestId, ok: false, code: 'UNKNOWN_DISPLAY' }]);
    expect(deviceSets()).toEqual([]);
    expect(sqlite.bufferDisplayCommand).not.toHaveBeenCalled();
  });

  it('never opens a lock: critical actions go through the platform until the hub has TLS', async () => {
    const denied = setup();
    const r1 = rid();
    await denied.send({ requestId: r1, protocol: 'zigbee', uniqueId: 'front_door', command: { state: 'UNLOCK' } });
    expect(denied.replies()).toEqual([{ requestId: r1, ok: false, code: 'FORBIDDEN_CRITICAL' }]);
    expect(denied.deviceSets()).toEqual([]);

    // Allowed critical actions: still not here (its password crosses the
    // LAN in clear), and it says where to go.
    const allowed = setup({ displays: [{ id: DISPLAY, allowControl: true, allowCritical: true }] });
    const r2 = rid();
    await allowed.send({ requestId: r2, protocol: 'zigbee', uniqueId: 'front_door', command: { state: 'UNLOCK' } });
    expect(allowed.replies()).toEqual([{ requestId: r2, ok: false, code: 'HUB_NO_CRITICAL' }]);
    expect(allowed.deviceSets()).toEqual([]);
    expect(allowed.sqlite.bufferDisplayCommand).not.toHaveBeenCalled();
  });

  it('refuses every command from a display without control', async () => {
    const { send, replies, deviceSets } = setup({
      displays: [{ id: DISPLAY, allowControl: false, allowCritical: true }],
    });
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(replies()).toEqual([{ requestId, ok: false, code: 'FORBIDDEN_CONTROL' }]);
    expect(deviceSets()).toEqual([]);
  });

  it('refuses a device whose actions are unknown, without critical rights', async () => {
    const { send, replies, deviceSets } = setup({
      devices: [{ id: 'd1', uniqueId: 'mystery', protocol: 'zigbee', attributes: {} }],
      displayDevices: [...LISTED, { protocol: 'zigbee', uniqueId: 'mystery' }],
    });
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'mystery', command: { state: 'ON' } });
    expect(replies()).toEqual([{ requestId, ok: false, code: 'FORBIDDEN_CRITICAL' }]);
    expect(deviceSets()).toEqual([]);
  });

  it('refuses toggles, unknown devices and actions the device does not have', async () => {
    const { send, replies, deviceSets, sqlite } = setup();
    const [a, b, c, d] = [rid(), rid(), rid(), rid()];
    await send({ requestId: a, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'TOGGLE' } });
    await send({ requestId: b, protocol: 'zigbee', uniqueId: 'nope', command: { state: 'ON' } });
    await send({ requestId: c, protocol: 'zwave', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    await send({ requestId: d, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'MAYBE' } });
    expect(replies()).toEqual([
      { requestId: a, ok: false, code: 'INVALID_COMMAND' },
      { requestId: b, ok: false, code: 'DEVICE_NOT_FOUND' },
      { requestId: c, ok: false, code: 'DEVICE_NOT_FOUND' },
      { requestId: d, ok: false, code: 'INVALID_COMMAND' },
    ]);
    expect(deviceSets()).toEqual([]);
    // Only the one that reached the device's adapter is in the audit trail.
    expect(sqlite.bufferDisplayCommand).toHaveBeenCalledTimes(1);
    expect(sqlite.bufferDisplayCommand).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: d, ok: false, code: 'INVALID_COMMAND' }),
    );
  });

  it('never publishes to a topic outside the home', async () => {
    const { send, replies, deviceSets } = setup({
      displays: [{ id: DISPLAY, allowControl: true, allowCritical: true }],
      displayDevices: [{ protocol: 'wifi', uniqueId: 'tv1' }],
      devices: [
        {
          id: 'tv',
          uniqueId: 'tv1',
          protocol: 'wifi',
          attributes: {
            source: 'hadiscovery',
            protocol: 'wifi',
            config: {
              dev: { ids: ['tv1'] },
              cmps: {
                power: {
                  p: 'switch',
                  stat_t: at('wifi/tv1/state'),
                  cmd_t: 'home/id/other-home/zigbee/door/set',
                },
              },
            },
          },
        },
      ],
    });
    const requestId = rid();
    await send({ requestId, protocol: 'wifi', uniqueId: 'tv1', command: { power: 'ON' } });
    expect(replies()).toEqual([{ requestId, ok: false, code: 'INVALID_COMMAND' }]);
    expect(deviceSets()).toEqual([]);
  });

  it('answers a retried request id with the first answer, without running it again', async () => {
    const { send, replies, deviceSets } = setup();
    const requestId = rid();
    const body = { requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } };
    await send(body);
    await send(body);
    expect(deviceSets()).toHaveLength(1);
    expect(replies()).toEqual([
      { requestId, ok: true },
      { requestId, ok: true },
    ]);
  });

  it('a duplicate delivered while the first is running gets no early answer', async () => {
    const { send, replies, deviceSets, mqtt } = setup();
    let release!: () => void;
    mqtt.publishAsync.mockImplementationOnce(
      () => new Promise<void>((r) => (release = r)),
    );
    const requestId = rid();
    const body = { requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } };
    const first = send(body);
    await send(body);
    expect(replies()).toEqual([]);
    release();
    await first;
    expect(replies()).toEqual([{ requestId, ok: true }]);
    expect(mqtt.publishAsync).toHaveBeenCalledTimes(2); // the device, then the answer
    expect(deviceSets()).toHaveLength(0); // the held publish was the device's (mocked)
  });

  it('limits how fast one display may send', async () => {
    const { send, replies } = setup();
    const now = 1_000_000;
    for (let i = 0; i < RATE_MAX + 1; i++) {
      await send({ requestId: rid(), protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } }, CMD, now);
    }
    expect(replies().filter((r) => r.code === 'RATE_LIMITED')).toHaveLength(1);
    await send({ requestId: rid(), protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'OFF' } }, CMD, now + 10_000);
    expect(replies().at(-1)).toMatchObject({ ok: true });
  });

  it('answers a malformed request it can name, and drops one it cannot', async () => {
    const { send, replies, deviceSets } = setup();
    await send('{not json');
    await send({ protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    await send({ requestId: 'not-a-uuid', protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(replies()).toEqual([]);
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: {} });
    const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, 1]));
    const r2 = rid();
    await send({ requestId: r2, protocol: 'zigbee', uniqueId: 'salon_lamp', command: many });
    expect(replies()).toEqual([
      { requestId, ok: false, code: 'INVALID_REQUEST' },
      { requestId: r2, ok: false, code: 'INVALID_REQUEST' },
    ]);
    expect(deviceSets()).toEqual([]);
  });

  it('tells the display when the broker did not take the command', async () => {
    const { send, replies, mqtt, sqlite } = setup();
    mqtt.publishAsync.mockRejectedValueOnce(new Error('connection closed'));
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(replies()).toEqual([{ requestId, ok: false, code: 'PUBLISH_FAILED' }]);
    expect(sqlite.bufferDisplayCommand).toHaveBeenCalledWith(
      expect.objectContaining({ requestId, ok: false, code: 'PUBLISH_FAILED' }),
    );
  });

  it('routes command topics to the RPC and republishes device states retained', () => {
    const { handler, published } = setup();
    handler(at('zigbee/salon_lamp'), Buffer.from('{"state":"ON"}'));
    expect(published.at(-1)).toMatchObject({
      topic: at('edge/display/state/zigbee/salon_lamp'),
      retain: true,
    });
    expect(JSON.parse(published.at(-1)!.payload)).toMatchObject({ data: { state: 'ON' }, online: null });
    // Another home's command topic is not a command (nor state).
    const before = published.length;
    handler(`home/id/other/edge/display/${DISPLAY}/cmd`, Buffer.from('{}'));
    expect(published.length).toBe(before);
  });

  // ── Review findings (2026-12-05) ─────────────────────────────────────────

  it.each([
    ['__proto__ as a key', '{"__proto__":{"state":"ON"}}'],
    ['constructor as a key', '{"constructor":1}'],
    ['a key that is not a property name', '{"state ON":1}'],
    ['a value nested too deep', JSON.stringify({ write: JSON.parse('['.repeat(20) + ']'.repeat(20)) })],
    ['a value nested thousands deep', `{"write":${'['.repeat(5000)}${']'.repeat(5000)}}`],
  ])('refuses %s without crashing the engine', async (_, command) => {
    const { send, replies, deviceSets, sqlite } = setup();
    const requestId = rid();
    await send(`{"requestId":"${requestId}","protocol":"zigbee","uniqueId":"salon_lamp","command":${command}}`);
    expect(replies()).toEqual([{ requestId, ok: false, code: 'INVALID_REQUEST' }]);
    expect(deviceSets()).toEqual([]);
    expect(sqlite.bufferDisplayCommand).not.toHaveBeenCalled();
  });

  it('refuses a prototype member as a key without crashing the engine', async () => {
    const { send, replies, deviceSets } = setup();
    const requestId = rid();
    await send(`{"requestId":"${requestId}","protocol":"zigbee","uniqueId":"salon_lamp","command":{"hasOwnProperty":1}}`);
    // A well-formed key the device does not have: the adapter says no.
    expect(replies()).toEqual([{ requestId, ok: false, code: 'INVALID_COMMAND' }]);
    expect(deviceSets()).toEqual([]);
  });

  it('answers when an adapter throws, and when the audit buffer fails', async () => {
    const { send, replies, commands, sqlite, deviceSets } = setup();
    jest.spyOn(commands, 'build').mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    const r1 = rid();
    await send({ requestId: r1, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    sqlite.bufferDisplayCommand.mockImplementationOnce(() => {
      throw new Error('SQLITE_FULL');
    });
    const r2 = rid();
    await send({ requestId: r2, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(replies()).toEqual([
      { requestId: r1, ok: false, code: 'INVALID_COMMAND' },
      { requestId: r2, ok: true },
    ]);
    expect(deviceSets()).toHaveLength(1);
  });

  it('never lets a failure escape the message handler', async () => {
    const { hub, handler } = setup();
    jest.spyOn(hub, 'command').mockRejectedValueOnce(new Error('boom'));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      handler(CMD, Buffer.from('{}'));
      await new Promise((r) => setImmediate(r));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('commands only the devices the platform lists for the displays', async () => {
    // front_door is in the local registry, but not enabled on the platform.
    const listed = setup({ displayDevices: [{ protocol: 'zigbee', uniqueId: 'salon_lamp' }] });
    const r1 = rid();
    await listed.send({ requestId: r1, protocol: 'zigbee', uniqueId: 'front_door', command: { state: 'LOCK' } });
    expect(listed.replies()).toEqual([{ requestId: r1, ok: false, code: 'DEVICE_NOT_FOUND' }]);

    // A bundle without the list (an older platform): nothing at all.
    const none = setup({ displayDevices: null });
    const r2 = rid();
    await none.send({ requestId: r2, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(none.replies()).toEqual([{ requestId: r2, ok: false, code: 'DEVICE_NOT_FOUND' }]);
    expect([...listed.deviceSets(), ...none.deviceSets()]).toEqual([]);
  });

  it('runs a request id once, even after it left the 60 s memory', async () => {
    const { send, replies, deviceSets } = setup();
    const requestId = rid();
    const body = { requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } };
    const now = 2_000_000;
    await send(body, CMD, now);
    await send({ ...body, command: { state: 'OFF' } }, CMD, now + 120_000);
    expect(deviceSets()).toHaveLength(1);
    expect(replies()).toEqual([
      { requestId, ok: true },
      { requestId, ok: false, code: 'DUPLICATE_REQUEST' },
    ]);
  });

  it('a display flooding the hub does not silence another one', async () => {
    const { send, replies, hub } = setup({
      displays: [
        { id: DISPLAY, allowControl: true, allowCritical: false },
        { id: OTHER_DISPLAY, allowControl: true, allowCritical: false },
      ],
    });
    const now = 3_000_000;
    for (let i = 0; i < 2000; i++) {
      await send({ requestId: rid(), protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } }, CMD, now);
    }
    // Only what it was allowed to run is remembered.
    expect(hub['seen'].size).toBe(RATE_MAX);
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'OFF' } }, OTHER_CMD, now);
    expect(replies(OTHER_DISPLAY)).toEqual([{ requestId, ok: true }]);
  });

  it('ignores a retained command: it would run again on every resubscription', async () => {
    const { handler, published } = setup();
    const before = published.length;
    handler(
      CMD,
      Buffer.from(JSON.stringify({ requestId: rid(), protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } })),
      true,
    );
    await new Promise((r) => setImmediate(r));
    expect(published.length).toBe(before);
  });

  it("answers on the display's own topic", async () => {
    const { send, published } = setup();
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(published.at(-1)!.topic).toBe(at(`edge/display/${DISPLAY}/res/${requestId}`));
  });

  it("never publishes a command into the hub's own topics", async () => {
    const { send, replies, published } = setup({
      displayDevices: [{ protocol: 'wifi', uniqueId: 'tv1' }],
      devices: [
        {
          id: 'tv',
          uniqueId: 'tv1',
          protocol: 'wifi',
          attributes: {
            source: 'hadiscovery',
            protocol: 'wifi',
            config: {
              dev: { ids: ['tv1'] },
              cmps: {
                power: {
                  p: 'switch',
                  stat_t: at('wifi/tv1/state'),
                  // Another display's command topic: it would run with its rights.
                  cmd_t: OTHER_CMD,
                },
              },
            },
          },
        },
      ],
    });
    const requestId = rid();
    await send({ requestId, protocol: 'wifi', uniqueId: 'tv1', command: { power: 'ON' } });
    expect(replies()).toEqual([{ requestId, ok: false, code: 'INVALID_COMMAND' }]);
    expect(published.some((p) => p.topic === OTHER_CMD)).toBe(false);
  });

  it('does not run a command while the broker is away (it would go out late)', async () => {
    const { send, replies, mqtt, deviceSets } = setup();
    mqtt.connected = false;
    const requestId = rid();
    await send({ requestId, protocol: 'zigbee', uniqueId: 'salon_lamp', command: { state: 'ON' } });
    expect(deviceSets()).toEqual([]);
    expect(replies()).toEqual([{ requestId, ok: false, code: 'PUBLISH_FAILED' }]);
  });

  it('publishes states only of listed devices, and none too large for a display', () => {
    const { handler, published } = setup({ displayDevices: [{ protocol: 'zigbee', uniqueId: 'salon_lamp' }] });
    const before = published.length;
    handler(at('zigbee/front_door'), Buffer.from('{"state":"LOCK"}'));
    expect(published.length).toBe(before);
    const big = { state: 'ON', blob: 'x'.repeat(MAX_STATE_BYTES) };
    handler(at('zigbee/salon_lamp'), Buffer.from(JSON.stringify(big)));
    expect(published.length).toBe(before);
  });

  it('does not hold the shutdown on the broker: a bounded wait, none when it is gone', async () => {
    const up = setup();
    await up.hub.onModuleDestroy();
    expect(up.mqtt.publishAsync).toHaveBeenLastCalledWith(
      at('edge/display/hub/status'),
      expect.any(String),
      { retain: true, timeoutMs: expect.any(Number) },
    );
    const gone = setup();
    gone.mqtt.connected = false;
    await gone.hub.onModuleDestroy();
    expect(gone.mqtt.publishAsync).not.toHaveBeenCalled();
  });
});
