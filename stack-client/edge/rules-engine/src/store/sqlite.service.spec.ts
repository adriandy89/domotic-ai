import { EdgeConfig } from '../config';
import {
  DISPLAY_COMMANDS_KEPT,
  DISPLAY_REQUESTS_KEPT,
  DISPLAY_REQUESTS_TTL_MS,
  SqliteService,
} from './sqlite.service';

const config = { sqlitePath: ':memory:' } as EdgeConfig;

describe('SqliteService display commands buffer', () => {
  let db: SqliteService;
  beforeEach(() => {
    db = new SqliteService(config);
    db.onModuleInit();
  });
  afterEach(() => db.onModuleDestroy());

  const cmd = (requestId: string, executedAt: number, extra: object = {}) => ({
    requestId,
    displayId: 'd1',
    protocol: 'zigbee',
    uniqueId: 'lamp',
    command: { state: 'ON' },
    ok: true,
    executedAt,
    ...extra,
  });

  it('keeps commands oldest first until forgotten, once per request id', () => {
    db.bufferDisplayCommand(cmd('b', 2, { ok: false, code: 'INVALID_COMMAND' }));
    db.bufferDisplayCommand(cmd('a', 1));
    db.bufferDisplayCommand(cmd('a', 3));
    expect(db.pendingDisplayCommands(10)).toEqual([
      cmd('a', 1),
      cmd('b', 2, { ok: false, code: 'INVALID_COMMAND' }),
    ]);
    db.forgetDisplayCommands(['a']);
    expect(db.pendingDisplayCommands(10).map((c) => c.requestId)).toEqual(['b']);
  });

  it('drops the oldest past the bound', () => {
    for (let i = 0; i < DISPLAY_COMMANDS_KEPT + 3; i++) db.bufferDisplayCommand(cmd(`r${i}`, i));
    const left = db.pendingDisplayCommands(DISPLAY_COMMANDS_KEPT + 10);
    expect(left).toHaveLength(DISPLAY_COMMANDS_KEPT);
    expect(left[0].requestId).toBe('r3');
  });

  it('drops a row it cannot read instead of blocking the queue', () => {
    db.bufferDisplayCommand(cmd('a', 1));
    db.bufferDisplayCommand(cmd('b', 2));
    db['db'].prepare(`UPDATE display_commands_buffer SET command = '{oops' WHERE request_id = 'a'`).run();
    expect(db.pendingDisplayCommands(10).map((c) => c.requestId)).toEqual(['b']);
    expect(db.pendingDisplayCommands(10).map((c) => c.requestId)).toEqual(['b']);
  });
});

describe('SqliteService display request ids', () => {
  let db: SqliteService;
  beforeEach(() => {
    db = new SqliteService(config);
    db.onModuleInit();
  });
  afterEach(() => db.onModuleDestroy());

  it('lets a request id be taken once, for the whole window', () => {
    expect(db.claimDisplayRequest('r1', 1_000)).toBe(true);
    expect(db.claimDisplayRequest('r1', 2_000)).toBe(false);
    db.pruneDisplayRequests(1_000 + DISPLAY_REQUESTS_TTL_MS - 1);
    expect(db.claimDisplayRequest('r1', 3_000)).toBe(false);
    db.pruneDisplayRequests(1_000 + DISPLAY_REQUESTS_TTL_MS + 1);
    expect(db.claimDisplayRequest('r1', 4_000)).toBe(true);
  });

  it('keeps a bounded number, forgetting the oldest', () => {
    const insert = db['db'].prepare(`INSERT INTO display_requests_seen (request_id, at) VALUES (?, ?)`);
    db['db'].transaction(() => {
      for (let i = 0; i < DISPLAY_REQUESTS_KEPT + 2; i++) insert.run(`r${i}`, i);
    })();
    db.pruneDisplayRequests(DISPLAY_REQUESTS_KEPT + 2);
    expect(db.claimDisplayRequest('r0', 1)).toBe(true);
    expect(db.claimDisplayRequest('r2', 1)).toBe(false);
  });
});
