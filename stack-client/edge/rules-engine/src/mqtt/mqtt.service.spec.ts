import { EventEmitter } from 'node:events';
import mqtt from 'mqtt';
import { EdgeConfig } from '../config';
import { MqttService } from './mqtt.service';

const config = {
  homeUniqueId: 'home-1',
  mqttUrl: 'mqtt://localhost:1883',
  mqttClientId: 'test',
  displayHubEnabled: true,
} as EdgeConfig;

/** A fake mqtt.js client: an emitter with the calls the service makes. */
function fakeClient() {
  const client = Object.assign(new EventEmitter(), {
    connected: true,
    publishAsync: jest.fn(),
    end: jest.fn(),
  });
  return client;
}

function start(over: Partial<EdgeConfig> = {}) {
  const client = fakeClient();
  const connect = jest
    .spyOn(mqtt, 'connect')
    .mockReturnValue(client as unknown as ReturnType<typeof mqtt.connect>);
  const svc = new MqttService({ ...config, ...over });
  svc.onModuleInit();
  return { svc, client, connect };
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('MqttService', () => {
  it('tells handlers whether a message was retained', () => {
    const { svc, client } = start();
    const seen: unknown[] = [];
    svc.onMessage((topic, _payload, retained) => seen.push([topic, retained]));
    client.emit('message', 'a', Buffer.from('1'), { retain: true });
    client.emit('message', 'b', Buffer.from('2'), { retain: false });
    expect(seen).toEqual([
      ['a', true],
      ['b', false],
    ]);
  });

  it('gives up waiting for a PUBACK after the timeout', async () => {
    const { svc, client } = start();
    client.publishAsync.mockReturnValue(new Promise(() => {}));
    jest.useFakeTimers();
    const sent = svc.publishAsync('t', 'p', { timeoutMs: 2_000 });
    const failed = expect(sent).rejects.toThrow('no PUBACK within 2000 ms');
    await jest.advanceTimersByTimeAsync(2_000);
    await failed;
  });

  it('waits for the PUBACK without a timeout', async () => {
    const { svc, client } = start();
    client.publishAsync.mockResolvedValue(undefined);
    await expect(svc.publishAsync('t', 'p')).resolves.toBeUndefined();
    expect(client.publishAsync).toHaveBeenCalledWith('t', 'p', { qos: 1, retain: false });
  });

  it('with the display hub on: an LWT and a short keepalive; without it, neither', () => {
    const on = start();
    expect(on.connect.mock.calls[0][1]).toMatchObject({
      keepalive: 10,
      will: { topic: 'home/id/home-1/edge/display/hub/status', retain: true },
    });
    jest.restoreAllMocks();
    const off = start({ displayHubEnabled: false });
    const opts = off.connect.mock.calls[0][1]!;
    expect(opts).not.toHaveProperty('will');
    expect(opts).not.toHaveProperty('keepalive');
  });
});
