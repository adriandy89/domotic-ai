/**
 * API rate limits: per signed-in user or (with TRUST_PROXY) per client IP,
 * never on NATS handlers nor on the machine-to-machine and data routes —
 * sensor ingestion must never be slowed down by them.
 */
import {
  Controller,
  ExecutionContext,
  Get,
  INestApplication,
  UseFilters,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule, type ThrottlerStorage } from '@nestjs/throttler';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { AlexaDirectiveController } from '../alexa/directives/alexa-directive.controller';
import { AlexaOAuthController } from '../alexa/oauth/alexa-oauth.controller';
import { OAuthCallbackFilter } from '../auth/oauth-callback.filter';
import { DeviceController } from '../device/device.controller';
import { HomeLayoutController } from '../home-layout/home-layout.controller';
import { EdgeController } from '../edge/edge.controller';
import { TelegramController } from '../notification/telegram.controller';
import { PricingController } from '../pricing/pricing.controller';
import { ReportsController } from '../reports/reports.controller';
import { SSEController } from '../sse/sse.controller';
import {
  AppThrottlerGuard,
  NoRateLimit,
  parseTrustProxy,
  RateLimit,
  rateLimitTracker,
  THROTTLERS,
} from './rate-limit';

describe('parseTrustProxy', () => {
  it.each([undefined, '', '   '])('is undefined when unset (%j)', (raw) => {
    expect(parseTrustProxy(raw)).toBeUndefined();
  });

  it.each([
    ['1', 1],
    ['0', 0],
    [' 2 ', 2],
    ['3', 3],
  ])('reads a number of proxies (%j)', (raw, hops) => {
    expect(parseTrustProxy(raw)).toBe(hops);
  });

  it('reads proxy addresses and subnets', () => {
    expect(
      parseTrustProxy('10.0.0.0/8, 172.18.0.2,loopback,fd00::/8,::1'),
    ).toEqual(['10.0.0.0/8', '172.18.0.2', 'loopback', 'fd00::/8', '::1']);
  });

  it.each([
    'true', // trusts any X-Forwarded-For: a client could pick its own IP
    'proxy.example.com',
    '10.0.0.0/33',
    '10.0.0.0/8/1',
    '10.0.0.1,',
    '-1',
    '1.5',
    '4', // more hops than any real setup: clients could pick their IP
    '0.0.0.0/0',
    '::/0',
    '10.0.0.0/7',
  ])('refuses %j', (raw) => {
    expect(() => parseTrustProxy(raw)).toThrow(/TRUST_PROXY/);
  });
});

describe('rateLimitTracker', () => {
  it('counts a session user by id, wherever the request comes from', () => {
    expect(rateLimitTracker({ user: { id: 'u1' }, ip: '1.2.3.4' }, true)).toBe(
      'user:u1',
    );
  });

  it('counts an MCP token user by id', () => {
    expect(rateLimitTracker({ auth: { extra: { userId: 'u2' } } }, false)).toBe(
      'user:u2',
    );
  });

  it('counts an anonymous request by IP when the IP can be trusted', () => {
    expect(rateLimitTracker({ ip: '203.0.113.7' }, true)).toBe(
      'ip:203.0.113.7',
    );
  });

  it.each([
    ['an anonymous request without TRUST_PROXY', { ip: '10.0.0.2' }, false],
    ['a request without any IP', {}, true],
  ])('does not count %s', (_, req, ipTrusted) => {
    expect(rateLimitTracker(req, ipTrusted)).toBeUndefined();
  });

  it('counts a request another site makes the browser send by IP, not user', () => {
    const crossSite = {
      user: { id: 'u1' },
      ip: '198.51.100.4',
      headers: { 'sec-fetch-site': 'cross-site' },
    };
    expect(rateLimitTracker(crossSite, true)).toBe('ip:198.51.100.4');
    expect(rateLimitTracker(crossSite, false)).toBeUndefined();
    expect(
      rateLimitTracker(
        { ...crossSite, headers: { 'sec-fetch-site': 'same-site' } },
        true,
      ),
    ).toBe('user:u1');
  });

  it('ignores a user id that is not a non-empty string', () => {
    expect(rateLimitTracker({ user: { id: '' }, ip: '1.2.3.4' }, true)).toBe(
      'ip:1.2.3.4',
    );
    expect(rateLimitTracker({ user: { id: 7 } }, false)).toBeUndefined();
  });
});

@Controller('t')
class LimitedController {
  @Get('default')
  normal() {
    return 'ok';
  }

  @Get('tight')
  @RateLimit(2)
  tight() {
    return 'ok';
  }

  @Get('free')
  @NoRateLimit()
  free() {
    return 'ok';
  }

  @Get('signin')
  @RateLimit(1)
  @UseFilters(OAuthCallbackFilter)
  signIn() {
    return 'ok';
  }
}

async function makeApp(env: Record<string, string> = {}) {
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot({ throttlers: THROTTLERS })],
    controllers: [LimitedController],
    providers: [
      { provide: APP_GUARD, useClass: AppThrottlerGuard },
      { provide: ConfigService, useValue: { get: (key: string) => env[key] } },
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  const trustProxy = parseTrustProxy(env.TRUST_PROXY);
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
  // Stands in for the session: `x-user` signs the request in.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-user');
    if (id) (req as unknown as { user?: unknown }).user = { id };
    next();
  });
  await app.init();
  return app;
}

async function statuses(
  app: INestApplication,
  path: string,
  n: number,
  user?: string,
) {
  const codes: number[] = [];
  for (let i = 0; i < n; i++) {
    const req = request(app.getHttpServer()).get(path);
    codes.push((await (user ? req.set('x-user', user) : req)).status);
  }
  return codes;
}

describe('AppThrottlerGuard over HTTP', () => {
  let app: INestApplication | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('answers 429 with Retry-After once a user goes over a route limit', async () => {
    app = await makeApp();
    expect(await statuses(app, '/t/tight', 2, 'u1')).toEqual([200, 200]);
    const res = await request(app.getHttpServer())
      .get('/t/tight')
      .set('x-user', 'u1');
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('keeps a separate count per user', async () => {
    app = await makeApp();
    await statuses(app, '/t/tight', 3, 'u1');
    expect(await statuses(app, '/t/tight', 2, 'u2')).toEqual([200, 200]);
  });

  it('never limits a NoRateLimit route, not even in bursts', async () => {
    app = await makeApp({ TRUST_PROXY: '0' });
    const codes = await statuses(app, '/t/free', 70, 'u1');
    expect(codes.every((code) => code === 200)).toBe(true);
  });

  it('limits a burst on a default route (60 every 10 s)', async () => {
    app = await makeApp();
    const codes = await statuses(app, '/t/default', 61, 'u1');
    expect(codes.slice(0, 60).every((code) => code === 200)).toBe(true);
    expect(codes[60]).toBe(429);
  });

  it('does not count anonymous requests without TRUST_PROXY', async () => {
    app = await makeApp();
    expect(await statuses(app, '/t/tight', 4)).toEqual([200, 200, 200, 200]);
  });

  it('counts anonymous requests by IP with TRUST_PROXY', async () => {
    app = await makeApp({ TRUST_PROXY: '0' });
    expect(await statuses(app, '/t/tight', 3)).toEqual([200, 200, 429]);
  });

  it('sends a rate-limited sign-in back to the login page with a reason', async () => {
    app = await makeApp({ TRUST_PROXY: '0' });
    await request(app.getHttpServer()).get('/t/signin').expect(200);
    const res = await request(app.getHttpServer()).get('/t/signin');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/login?error=too_many_attempts');
  });

  it('never blocks longer than the window (sliding, no penalty)', async () => {
    app = await makeApp();
    await statuses(app, '/t/tight', 2, 'u1');
    const res = await request(app.getHttpServer())
      .get('/t/tight')
      .set('x-user', 'u1');
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
  });

  it('does not spend the user quota on requests another site sends', async () => {
    app = await makeApp();
    for (let i = 0; i < 3; i++) {
      await request(app.getHttpServer())
        .get('/t/tight')
        .set('x-user', 'u1')
        .set('sec-fetch-site', 'cross-site');
    }
    expect(await statuses(app, '/t/tight', 2, 'u1')).toEqual([200, 200]);
  });
});

describe('AppThrottlerGuard on the real routes', () => {
  type Ctor = abstract new (...args: never[]) => unknown;

  async function makeGuard() {
    const increment = jest.fn().mockResolvedValue({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    const storage: ThrottlerStorage = { increment };
    const config = { get: () => '1' } as unknown as ConfigService;
    const guard = new AppThrottlerGuard(
      { throttlers: THROTTLERS },
      storage,
      new Reflector(),
      config,
    );
    await guard.onModuleInit();
    return { guard, increment };
  }

  /** A request of a signed-in user to `classRef.method`. */
  function route(
    classRef: Ctor,
    method: string,
    type = 'http',
  ): ExecutionContext {
    const handler = (classRef.prototype as Record<string, unknown>)[method];
    expect(handler).toBeInstanceOf(Function);
    const req = { user: { id: 'u1' }, ip: '1.2.3.4', headers: {} };
    const res = { header: jest.fn() };
    return {
      getType: () => type,
      getClass: () => classRef,
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    } as unknown as ExecutionContext;
  }

  it('never counts NATS handlers (sensor data → live stream)', async () => {
    const { guard, increment } = await makeGuard();
    await expect(
      guard.canActivate(route(SSEController, 'handleNewSensorData', 'rpc')),
    ).resolves.toBe(true);
    expect(increment).not.toHaveBeenCalled();
  });

  it.each<[string, Ctor, string]>([
    ['edge bundle', EdgeController, 'getRules'],
    ['edge executions', EdgeController, 'uploadExecutions'],
    ['live stream', SSEController, 'stream'],
    ['Telegram webhook', TelegramController, 'handleWebhook'],
    ['Alexa directives', AlexaDirectiveController, 'handle'],
    ['Alexa token', AlexaOAuthController, 'token'],
  ])('never counts the %s route', async (_, classRef, method) => {
    const { guard, increment } = await makeGuard();
    await expect(guard.canActivate(route(classRef, method))).resolves.toBe(
      true,
    );
    expect(increment).not.toHaveBeenCalled();
  });

  it.each<[string, Ctor, string]>([
    ['field series', ReportsController, 'getFieldSeries'],
    ['home prices', PricingController, 'getHomePrices'],
  ])(
    'lets the %s route take a page of parallel requests',
    async (_, classRef, method) => {
      const { guard, increment } = await makeGuard();
      await guard.canActivate(route(classRef, method));
      expect(increment).toHaveBeenCalledWith(
        expect.any(String),
        10_000,
        300,
        0,
        'burst',
      );
    },
  );

  it('counts device commands at 120 a minute per user', async () => {
    const { guard, increment } = await makeGuard();
    await guard.canActivate(route(DeviceController, 'sendCommand'));
    expect(increment).toHaveBeenCalledWith(
      expect.any(String),
      60_000,
      120,
      0,
      'default',
    );
  });

  it.each<[string, string, number]>([
    ['saves', 'put', 20],
    ['deletes', 'remove', 10],
    ['reads an old version of', 'revision', 60],
    ['asks the design assistant about', 'assistant', 10],
    ['replays a day of', 'replay', 10],
  ])(
    'counts what %s the 3D layout per user (%s, %i a minute)',
    async (_, method, limit) => {
      const { guard, increment } = await makeGuard();
      await guard.canActivate(route(HomeLayoutController, method));
      expect(increment).toHaveBeenCalledWith(
        expect.any(String),
        60_000,
        limit,
        0,
        'default',
      );
    },
  );

  it('keeps layout saves to a few in a row (autosave, double clicks)', async () => {
    const { guard, increment } = await makeGuard();
    await guard.canActivate(route(HomeLayoutController, 'put'));
    expect(increment).toHaveBeenCalledWith(
      expect.any(String),
      10_000,
      5,
      0,
      'burst',
    );
  });
});

describe('rateLimitTracker for displays', () => {
  it('counts a display against its token', () => {
    expect(
      rateLimitTracker({ display: { tokenId: 'd1' }, ip: '1.2.3.4' }, true),
    ).toBe('display:d1');
  });

  it('prefers the display to a session that came along', () => {
    expect(
      rateLimitTracker(
        { display: { tokenId: 'd1' }, user: { id: 'u1' } },
        true,
      ),
    ).toBe('display:d1');
  });
});
