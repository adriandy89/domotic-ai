/**
 * HomeLayoutAssistantService.prepare: everything a design-assistant turn
 * must pass before any model is called, in order — role, home, AI enabled,
 * the draft (valid, with this home's devices), then the daily count (so
 * refused requests do not spend it).
 */
import { applyOps, emptyLayout } from '@app/home-layout';
import type { LayoutAssistantDto, SessionUser } from '@app/models';
import { HttpException } from '@nestjs/common';
import { of } from 'rxjs';
import {
  AI_LAYOUT_DAILY_MESSAGES,
  HomeLayoutAssistantService,
  LayoutQuotaError,
} from './layout-assistant.service';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';

function setup({
  member = true,
  ai = { enabled: true },
  used = 1,
  homeDevices = [LIGHT],
}: {
  member?: boolean;
  ai?: Record<string, unknown> | null;
  used?: number;
  homeDevices?: string[];
} = {}) {
  const db = {
    device: {
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in
            .filter((id) => homeDevices.includes(id))
            .map((id) => ({ id })),
        ),
      ),
    },
    userHome: {
      findFirst: jest.fn().mockResolvedValue(member ? { home_id: 'h1' } : null),
    },
    organization: {
      findUnique: jest.fn().mockResolvedValue({ attributes: ai ? { ai } : {} }),
    },
  };
  const cache = { incrWithExpire: jest.fn().mockResolvedValue(used) };
  const stream = jest.fn().mockReturnValue(of({ type: 'text', delta: 'a' }));
  const nats = { stream };
  const svc = new HomeLayoutAssistantService(
    db as never,
    cache as never,
    nats as never,
  );
  return { svc, db, cache, nats };
}

const user = (role = 'MANAGER') =>
  ({ id: 'u1', organization_id: 'org1', role }) as unknown as SessionUser;

const body = (over: Partial<LayoutAssistantDto> = {}): LayoutAssistantDto => ({
  message: 'Un piso de dos dormitorios',
  draft: emptyLayout('Baja') as unknown as Record<string, unknown>,
  baseVersion: 0,
  selection: ['r1'],
  levelId: 'l0',
  locale: 'es',
  deviceKinds: { [LIGHT]: 'light' },
  ...over,
});

const status = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) {
      return { status: e.getStatus(), body: e.getResponse() };
    }
    throw e;
  }
  return null;
};

describe('HomeLayoutAssistantService.prepare', () => {
  afterEach(() => jest.useRealTimers());

  it('builds the run for a manager of the home and counts the message', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-04T23:30:00Z') });
    const { svc, cache, db } = setup();
    const run = await svc.prepare('h1', user(), body());
    expect(run).toMatchObject({
      userId: 'u1',
      homeId: 'h1',
      message: 'Un piso de dos dormitorios',
      selection: ['r1'],
      levelId: 'l0',
      locale: 'es',
      deviceKinds: { [LIGHT]: 'light' },
    });
    expect(run.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(cache.incrWithExpire).toHaveBeenCalledWith(
      'ai:layout:daily:u1:2026-12-04',
      2 * 24 * 3600,
    );
    expect(db.userHome.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          user_id: 'u1',
          home_id: 'h1',
          home: { organization_id: 'org1' },
        },
      }),
    );
  });

  it('lets an ADMIN who belongs to the home in too', async () => {
    const { svc } = setup();
    await expect(
      svc.prepare('h1', user('ADMIN'), body()),
    ).resolves.toBeTruthy();
  });

  it.each(['USER', 'GUEST'])(
    'refuses a %s (403) before anything else',
    async (role) => {
      const { svc, db, cache } = setup();
      expect(await status(svc.prepare('h1', user(role), body()))).toMatchObject(
        {
          status: 403,
        },
      );
      expect(db.userHome.findFirst).not.toHaveBeenCalled();
      expect(cache.incrWithExpire).not.toHaveBeenCalled();
    },
  );

  it('refuses a home the user does not belong to (404)', async () => {
    const { svc, cache } = setup({ member: false });
    expect(await status(svc.prepare('h2', user(), body()))).toMatchObject({
      status: 404,
    });
    expect(cache.incrWithExpire).not.toHaveBeenCalled();
  });

  it.each([
    ['no AI config', null],
    ['AI switched off', { enabled: false }],
  ])('refuses an organization with %s (403 AI_DISABLED)', async (_, ai) => {
    const { svc, cache } = setup({ ai });
    expect(await status(svc.prepare('h1', user(), body()))).toMatchObject({
      status: 403,
      body: { code: 'AI_DISABLED' },
    });
    expect(cache.incrWithExpire).not.toHaveBeenCalled();
  });

  it('refuses a draft that does not validate (400), without spending a message', async () => {
    const { svc, cache } = setup();
    const res = await status(
      svc.prepare('h1', user(), body({ draft: { levels: 'x' } })),
    );
    expect(res).toMatchObject({
      status: 400,
      body: { code: 'INVALID_LAYOUT' },
    });
    expect(cache.incrWithExpire).not.toHaveBeenCalled();
  });

  it('refuses a draft with devices of another home (400), naming them', async () => {
    const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const place = (deviceId: string) => ({
      op: 'device.place' as const,
      placement: {
        deviceId,
        levelId: 'l0',
        position: [1, 2.4, 1] as [number, number, number],
        mount: 'ceiling' as const,
        rotation: 0,
      },
    });
    const draft = applyOps(emptyLayout('Baja'), [place(LIGHT), place(OTHER)])
      .doc as unknown as Record<string, unknown>;
    const { svc, cache, db } = setup();
    const res = await status(svc.prepare('h1', user(), body({ draft })));
    expect(res).toMatchObject({
      status: 400,
      body: { code: 'FOREIGN_DEVICE', deviceIds: [OTHER] },
    });
    expect(db.device.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: [LIGHT, OTHER] },
        home_id: 'h1',
        organization_id: 'org1',
      },
      select: { id: true },
    });
    expect(cache.incrWithExpire).not.toHaveBeenCalled();

    const ok = setup({ homeDevices: [LIGHT, OTHER] });
    await expect(
      ok.svc.prepare('h1', user(), body({ draft })),
    ).resolves.toBeDefined();
  });

  it(`allows the ${AI_LAYOUT_DAILY_MESSAGES}th message of the day and refuses the next`, async () => {
    jest.useFakeTimers({ now: new Date('2026-12-04T23:30:00Z') });
    await expect(
      setup({ used: AI_LAYOUT_DAILY_MESSAGES }).svc.prepare(
        'h1',
        user(),
        body(),
      ),
    ).resolves.toBeTruthy();
    const over = setup({ used: AI_LAYOUT_DAILY_MESSAGES + 1 });
    const error = await over.svc
      .prepare('h1', user(), body())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LayoutQuotaError);
    expect((error as LayoutQuotaError).retryAfterSeconds).toBe(1800);
  });

  it('refuses when the daily count cannot be kept (503)', async () => {
    const { svc } = setup({ used: -1 });
    expect(await status(svc.prepare('h1', user(), body()))).toMatchObject({
      status: 503,
    });
  });

  it('streams the turn from ai-service over NATS', () => {
    const { svc, nats } = setup();
    const run = {
      requestId: 'r',
      userId: 'u1',
      homeId: 'h1',
      message: 'm',
      draft: {},
      selection: [],
      deviceKinds: {},
    };
    svc.stream(run);
    expect(nats.stream).toHaveBeenCalledWith(
      'ai.layout.run',
      run,
      expect.objectContaining({ totalMs: expect.any(Number) as number }),
    );
  });
});
