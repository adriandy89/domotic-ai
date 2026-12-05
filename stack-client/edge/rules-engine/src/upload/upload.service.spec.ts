import { EdgeConfig } from '../config';
import type { SqliteService } from '../store/sqlite.service';
import { UploadService } from './upload.service';

const config: EdgeConfig = {
  homeUniqueId: 'home-1',
  mqttUrl: 'mqtt://localhost:1883',
  mqttClientId: 'test',
  rulesSyncTopic: 'home/id/home-1/edge/rules',
  centralApiUrl: 'https://central.example',
  edgeAuthToken: 'edge-token',
  sqlitePath: ':memory:',
  watchdogIntervalSeconds: 300,
  timezone: 'UTC',
};

const item = (requestId: string, extra: object = {}) => ({
  requestId,
  displayId: '0b6f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e11',
  protocol: 'zigbee',
  uniqueId: 'salon_lamp',
  command: { state: 'ON' },
  ok: true,
  executedAt: Date.UTC(2026, 11, 5, 10),
  ...extra,
});

function setup(pending: ReturnType<typeof item>[]) {
  const sqlite = {
    pendingDisplayCommands: jest.fn(() => pending),
    forgetDisplayCommands: jest.fn(),
  };
  const svc = new UploadService(config, sqlite as unknown as SqliteService);
  return { svc, sqlite };
}

describe('UploadService.flushDisplayCommands', () => {
  const realFetch = global.fetch;
  afterEach(() => (global.fetch = realFetch));

  it('does not throw when the buffer cannot be read (it runs from a timer)', async () => {
    const { svc, sqlite } = setup([]);
    sqlite.pendingDisplayCommands.mockImplementation(() => {
      throw new Error('SQLITE_IOERR');
    });
    global.fetch = jest.fn() as any;
    await expect(svc.flushDisplayCommands()).resolves.toBeUndefined();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('posts the buffer with the edge token and forgets what the platform settled', async () => {
    const { svc, sqlite } = setup([item('r1'), item('r2', { ok: false, code: 'INVALID_COMMAND' }), item('r3')]);
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({ accepted: ['r1'], duplicates: ['r2'], skipped: ['r3'] }),
    }));
    global.fetch = fetchMock as any;
    await svc.flushDisplayCommands();

    expect(sqlite.pendingDisplayCommands).toHaveBeenCalledWith(100);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://central.example/api/v1/edge/display-commands');
    expect(init.headers).toMatchObject({ 'X-Edge-Token': 'edge-token' });
    const body = JSON.parse(init.body as string);
    expect(body.homeUniqueId).toBe('home-1');
    expect(body.items[0]).toEqual({
      requestId: 'r1',
      displayId: '0b6f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e11',
      protocol: 'zigbee',
      uniqueId: 'salon_lamp',
      command: { state: 'ON' },
      ok: true,
      executedAt: '2026-12-05T10:00:00.000Z',
    });
    expect(body.items[1]).toMatchObject({ ok: false, code: 'INVALID_COMMAND' });
    expect(sqlite.forgetDisplayCommands).toHaveBeenCalledWith(['r1', 'r2', 'r3']);
  });

  it('keeps everything when the platform fails or is unreachable', async () => {
    const { svc, sqlite } = setup([item('r1')]);
    global.fetch = jest.fn(async () => ({ ok: false, status: 503 })) as any;
    await svc.flushDisplayCommands();
    global.fetch = jest.fn(async () => {
      throw new Error('offline');
    }) as any;
    await svc.flushDisplayCommands();
    expect(sqlite.forgetDisplayCommands).not.toHaveBeenCalled();
  });

  it('does not call out with an empty buffer or no platform', async () => {
    global.fetch = jest.fn() as any;
    await setup([]).svc.flushDisplayCommands();
    const offline = new UploadService(
      { ...config, centralApiUrl: undefined },
      { pendingDisplayCommands: jest.fn(() => [item('r1')]) } as unknown as SqliteService,
    );
    await offline.flushDisplayCommands();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
