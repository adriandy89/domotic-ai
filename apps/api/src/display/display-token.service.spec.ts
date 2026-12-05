/**
 * DisplayTokenService — a display token is per home, stored hashed, shown
 * once, scoped to who may manage that home, and only acts while its home and
 * organization may.
 */
import { NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { DisplayTokenService } from './display-token.service';

const ADMIN = { id: 'u-admin', role: 'ADMIN', organization_id: 'org1' };
const MANAGER = { id: 'u-man', role: 'MANAGER', organization_id: 'org1' };

function makeDb() {
  return {
    home: { findFirst: jest.fn().mockResolvedValue({ id: 'h1' }) },
    displayToken: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(async ({ data, select }: any) => ({
        id: 'd1',
        name: data.name,
        token_prefix: data.token_prefix,
        allow_control: data.allow_control,
        allow_critical: data.allow_critical,
        last_used_at: null,
        revoked_at: null,
        created_at: new Date('2026-12-05T10:00:00Z'),
        __select: select,
      })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
  };
}

function makeService(db = makeDb()) {
  const edgeSync = { notifyByHomeId: jest.fn().mockResolvedValue(undefined) };
  const service = new DisplayTokenService(db as any, edgeSync as any);
  return { service, db, edgeSync };
}

describe('DisplayTokenService admin', () => {
  it('stores only the hash and returns the raw token once', async () => {
    const { service, db, edgeSync } = makeService();
    const { token, display } = await service.create('h1', ADMIN, {
      name: 'Cocina',
    });
    expect(token).toMatch(/^dsp_[A-Za-z0-9_-]{43}$/);
    const data = db.displayToken.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      organization_id: 'org1',
      home_id: 'h1',
      name: 'Cocina',
      created_by: 'u-admin',
      allow_control: true,
      allow_critical: true,
      token_prefix: token.slice(0, 12),
      token_hash: crypto.createHash('sha256').update(token).digest('hex'),
    });
    expect(JSON.stringify(data)).not.toContain(token);
    expect(display).not.toHaveProperty('token_hash');
    expect(edgeSync.notifyByHomeId).toHaveBeenCalledWith('h1');
  });

  it('keeps the permissions asked for', async () => {
    const { service, db } = makeService();
    await service.create('h1', ADMIN, {
      name: 'Entrada',
      allowControl: true,
      allowCritical: false,
    });
    expect(db.displayToken.create.mock.calls[0][0].data).toMatchObject({
      allow_control: true,
      allow_critical: false,
    });
  });

  it('never selects the hash when listing', async () => {
    const { service, db } = makeService();
    await service.list('h1', ADMIN);
    const { where, select } = db.displayToken.findMany.mock.calls[0][0];
    expect(where).toEqual({ home_id: 'h1', organization_id: 'org1' });
    expect(select).not.toHaveProperty('token_hash');
  });

  it('scopes the home to the organization, and a MANAGER to their homes', async () => {
    const { service, db } = makeService();
    await service.list('h1', ADMIN);
    expect(db.home.findFirst.mock.calls[0][0].where).toEqual({
      id: 'h1',
      organization_id: 'org1',
    });
    await service.list('h1', MANAGER);
    expect(db.home.findFirst.mock.calls[1][0].where).toEqual({
      id: 'h1',
      organization_id: 'org1',
      users: { some: { user_id: 'u-man' } },
    });
  });

  it('answers 404 for a home the caller may not manage', async () => {
    const db = makeDb();
    db.home.findFirst.mockResolvedValue(null);
    const { service } = makeService(db);
    await expect(service.list('h2', MANAGER)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.create('h2', MANAGER, { name: 'x' })).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.revoke('h2', 'd1', MANAGER)).rejects.toThrow(
      NotFoundException,
    );
    expect(db.displayToken.create).not.toHaveBeenCalled();
    expect(db.displayToken.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a new display past the limit per home', async () => {
    const db = makeDb();
    db.displayToken.count.mockResolvedValue(20);
    const { service } = makeService(db);
    await expect(service.create('h1', ADMIN, { name: 'x' })).rejects.toThrow(
      /20/,
    );
    expect(db.displayToken.create).not.toHaveBeenCalled();
  });

  it('revokes only a live display of that home', async () => {
    const { service, db, edgeSync } = makeService();
    await service.revoke('h1', 'd1', ADMIN);
    expect(db.displayToken.updateMany.mock.calls[0][0].where).toEqual({
      id: 'd1',
      home_id: 'h1',
      organization_id: 'org1',
      revoked_at: null,
    });
    expect(edgeSync.notifyByHomeId).toHaveBeenCalledWith('h1');
    db.displayToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.revoke('h1', 'other', ADMIN)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('DisplayTokenService.authenticate', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'd1',
    name: 'Cocina',
    organization_id: 'org1',
    revoked_at: null,
    allow_control: true,
    allow_critical: false,
    home: {
      id: 'h1',
      unique_id: 'home-u1',
      organization_id: 'org1',
      disabled: false,
    },
    organization: { is_active: true },
    creator: { language: 'es' },
    ...over,
  });

  function auth(found: unknown) {
    const db = makeDb();
    db.displayToken.findUnique.mockResolvedValue(found);
    return { service: makeService(db).service, db };
  }

  it('resolves a live token to its display', async () => {
    const { service, db } = auth(row());
    await expect(service.authenticate('dsp_abc')).resolves.toEqual({
      tokenId: 'd1',
      name: 'Cocina',
      homeId: 'h1',
      homeUniqueId: 'home-u1',
      organizationId: 'org1',
      allowControl: true,
      allowCritical: false,
      language: 'es',
    });
    expect(db.displayToken.findUnique.mock.calls[0][0].where).toEqual({
      token_hash: crypto.createHash('sha256').update('dsp_abc').digest('hex'),
    });
  });

  it('falls back to English for a language the display does not speak', async () => {
    const { service } = auth(row({ creator: { language: 'de' } }));
    await expect(service.authenticate('dsp_abc')).resolves.toMatchObject({
      language: 'en',
    });
    const orphan = auth(row({ creator: null })).service;
    await expect(orphan.authenticate('dsp_abc')).resolves.toMatchObject({
      language: 'en',
    });
  });

  it.each([
    ['a revoked token', row({ revoked_at: new Date() })],
    [
      'a disabled home',
      row({
        home: {
          id: 'h1',
          unique_id: 'home-u1',
          organization_id: 'org1',
          disabled: true,
        },
      }),
    ],
    ['an inactive organization', row({ organization: { is_active: false } })],
    [
      'a home of another organization',
      row({
        home: {
          id: 'h1',
          unique_id: 'home-u1',
          organization_id: 'org2',
          disabled: false,
        },
      }),
    ],
    ['an unknown token', null],
  ])('refuses %s', async (_, found) => {
    const { service } = auth(found);
    await expect(service.authenticate('dsp_abc')).resolves.toBeNull();
  });

  it.each([
    ['another prefix', 'mcp_abc'],
    ['nothing', ''],
    ['a token too long', 'dsp_' + 'a'.repeat(200)],
  ])('refuses %s without a lookup', async (_, raw) => {
    const { service, db } = auth(row());
    await expect(service.authenticate(raw)).resolves.toBeNull();
    expect(db.displayToken.findUnique).not.toHaveBeenCalled();
  });

  it('tells whether a token is still valid by its id', async () => {
    const { service, db } = auth(row());
    await expect(service.stillValid('d1')).resolves.toBe(true);
    expect(db.displayToken.findUnique.mock.calls[0][0].where).toEqual({
      id: 'd1',
    });
    db.displayToken.findUnique.mockResolvedValue(
      row({ revoked_at: new Date() }),
    );
    await expect(service.stillValid('d1')).resolves.toBe(false);
    db.displayToken.findUnique.mockResolvedValue(null);
    await expect(service.stillValid('d1')).resolves.toBe(false);
    // A failed check is left to sessionRevoked$, which counts it as revoked.
    db.displayToken.findUnique.mockRejectedValue(new Error('db down'));
    await expect(service.stillValid('d1')).rejects.toThrow('db down');
  });

  it('writes last use at most once a minute per token', async () => {
    const { service, db } = auth(row());
    await service.touchLastUsed('d1');
    await service.touchLastUsed('d1');
    expect(db.displayToken.update).toHaveBeenCalledTimes(1);
  });
});
