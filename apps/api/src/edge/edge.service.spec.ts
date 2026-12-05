/**
 * EdgeService.ingestDisplayCommands — what a home's edge ran for its displays
 * (hub mode) lands in the audit once, for that home's devices and displays
 * only; what cannot be matched is skipped, never retried forever.
 */
import { BadRequestException } from '@nestjs/common';
import { EdgeService } from './edge.service';

const DISPLAY = '9e8d7c6b-5a49-4382-a1b0-c9d8e7f6a5b4';
const OTHER_DISPLAY = '9e8d7c6b-5a49-4382-a1b0-c9d8e7f6a5b5';
const item = (over: Record<string, unknown> = {}) => ({
  requestId: '0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a61',
  displayId: DISPLAY,
  protocol: 'zigbee',
  uniqueId: 'Luz salón',
  command: { state: 'ON' },
  ok: true,
  executedAt: '2026-12-05T10:01:00.000Z',
  ...over,
});

function setup() {
  const keys = new Set<string>();
  const db = {
    home: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: 'h1', organization_id: 'org1' }),
    },
    displayToken: {
      findMany: jest.fn().mockResolvedValue([{ id: DISPLAY }]),
    },
    device: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'dev1', unique_id: 'Luz salón', protocol: 'zigbee' },
        ]),
    },
    commandExecution: { create: jest.fn().mockResolvedValue({}) },
  };
  const cache = {
    setnx: jest.fn(async (k: string) => {
      if (keys.has(k)) return false;
      keys.add(k);
      return true;
    }),
    del: jest.fn(async (k: string) => void keys.delete(k)),
  };
  const config = { get: jest.fn(() => 'master') };
  const service = new EdgeService(db as any, cache as any, config as any);
  return { service, db, cache, keys };
}

describe('EdgeService.ingestDisplayCommands', () => {
  it('records a display command once, as the display', async () => {
    const { service, db } = setup();
    await expect(
      service.ingestDisplayCommands('home-u1', { items: [item()] }),
    ).resolves.toEqual({
      accepted: ['0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a61'],
      duplicates: [],
      skipped: [],
    });
    expect(db.commandExecution.create).toHaveBeenCalledWith({
      data: {
        device_id: 'dev1',
        user_id: null,
        source: 'display',
        display_token_id: DISPLAY,
        command: { state: 'ON' },
        ok: true,
        code: null,
        sent_at: new Date('2026-12-05T10:01:00.000Z'),
      },
    });
    const again = await service.ingestDisplayCommands('home-u1', {
      items: [item()],
    });
    expect(again.duplicates).toEqual(['0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a61']);
    expect(db.commandExecution.create).toHaveBeenCalledTimes(1);
  });

  it('looks devices and displays up in that home only', async () => {
    const { service, db } = setup();
    await service.ingestDisplayCommands('home-u1', { items: [item()] });
    expect(db.home.findUnique.mock.calls[0][0].where).toEqual({
      unique_id: 'home-u1',
    });
    expect(db.displayToken.findMany.mock.calls[0][0].where).toEqual({
      home_id: 'h1',
      organization_id: 'org1',
      id: { in: [DISPLAY] },
    });
    expect(db.device.findMany.mock.calls[0][0].where).toEqual({
      home_id: 'h1',
      organization_id: 'org1',
      unique_id: { in: ['Luz salón'] },
    });
  });

  it('skips an unknown device or a display of another home, without retries', async () => {
    const { service, db } = setup();
    const r = await service.ingestDisplayCommands('home-u1', {
      items: [
        item({
          requestId: '0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a62',
          uniqueId: 'ghost',
        }),
        item({
          requestId: '0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a63',
          displayId: OTHER_DISPLAY,
        }),
        item({
          requestId: '0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a64',
          protocol: 'wifi',
        }),
      ],
    });
    expect(r.accepted).toEqual([]);
    expect(r.skipped).toHaveLength(3);
    expect(db.commandExecution.create).not.toHaveBeenCalled();
    const again = await service.ingestDisplayCommands('home-u1', {
      items: [
        item({
          requestId: '0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a62',
          uniqueId: 'ghost',
        }),
      ],
    });
    expect(again.duplicates).toHaveLength(1);
  });

  it('accepts nothing for an unknown home', async () => {
    const { service, db } = setup();
    db.home.findUnique.mockResolvedValue(null);
    await expect(
      service.ingestDisplayCommands('nope', { items: [item()] }),
    ).resolves.toEqual({ accepted: [], duplicates: [], skipped: [] });
  });

  it('lets the edge retry when the database write fails', async () => {
    const { service, db, keys } = setup();
    db.commandExecution.create.mockRejectedValueOnce(new Error('db down'));
    const r = await service.ingestDisplayCommands('home-u1', {
      items: [item()],
    });
    expect(r.accepted).toEqual([]);
    expect(keys.size).toBe(0);
    const retry = await service.ingestDisplayCommands('home-u1', {
      items: [item()],
    });
    expect(retry.accepted).toHaveLength(1);
  });

  it('never dates a command in the future', async () => {
    const { service, db } = setup();
    await service.ingestDisplayCommands('home-u1', {
      items: [item({ executedAt: '2999-01-01T00:00:00.000Z' })],
    });
    const sentAt: Date =
      db.commandExecution.create.mock.calls[0][0].data.sent_at;
    expect(sentAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it.each([
    ['no items', {}],
    ['too many items', { items: Array.from({ length: 101 }, () => item()) }],
    ['a bad display id', { items: [item({ displayId: 'x' })] }],
    [
      'a code too long for the audit',
      { items: [item({ code: 'x'.repeat(41) })] },
    ],
  ])('rejects %s', async (_, body) => {
    const { service } = setup();
    await expect(
      service.ingestDisplayCommands('home-u1', body),
    ).rejects.toThrow(BadRequestException);
  });
});
