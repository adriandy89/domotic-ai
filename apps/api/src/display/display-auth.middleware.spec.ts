/**
 * DisplayAuthMiddleware — a display authenticates with its bearer token only;
 * a token in the query string is refused without being looked at.
 */
import { DisplayAuthMiddleware } from './display-auth.middleware';
import { DisplayTokenGuard } from './display-token.guard';

const principal = {
  tokenId: 'd1',
  name: 'Cocina',
  homeId: 'h1',
  homeUniqueId: 'home-u1',
  organizationId: 'org1',
  allowControl: true,
  allowCritical: true,
  language: 'es',
};

function setup(found: unknown = principal) {
  const tokens = {
    authenticate: jest.fn().mockResolvedValue(found),
    touchLastUsed: jest.fn().mockResolvedValue(undefined),
  };
  const middleware = new DisplayAuthMiddleware(tokens as any);
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  const next = jest.fn();
  const run = (headers: Record<string, string>, query: object = {}) => {
    const req: any = {
      header: (name: string) => headers[name.toLowerCase()],
      query,
      ip: '192.0.2.1',
    };
    return middleware.use(req, res as any, next).then(() => req);
  };
  return { tokens, res, next, run };
}

describe('DisplayAuthMiddleware', () => {
  it('refuses a request without a token', async () => {
    const { res, next, tokens, run } = setup();
    await run({});
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(tokens.authenticate).not.toHaveBeenCalled();
  });

  it('refuses a token in the query string without looking it up', async () => {
    const { res, next, tokens, run } = setup();
    await run({}, { token: 'dsp_abc' });
    await run({ authorization: 'Bearer dsp_abc' }, { token: 'dsp_abc' });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.status).toHaveBeenCalledTimes(2);
    expect(next).not.toHaveBeenCalled();
    expect(tokens.authenticate).not.toHaveBeenCalled();
  });

  it('refuses an invalid or revoked token', async () => {
    const { res, next, run } = setup(null);
    await run({ authorization: 'Bearer dsp_nope' });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('sets the display on the request and notes its use', async () => {
    const { next, tokens, run } = setup();
    const req = await run({ authorization: 'Bearer dsp_abc' });
    expect(tokens.authenticate).toHaveBeenCalledWith('dsp_abc');
    expect(req.display).toEqual(principal);
    expect(tokens.touchLastUsed).toHaveBeenCalledWith('d1');
    expect(next).toHaveBeenCalledWith();
  });

  it('answers 503 when the lookup fails, without letting the request through', async () => {
    const { tokens, res, next, run } = setup();
    tokens.authenticate.mockRejectedValue(new Error('db down'));
    await run({ authorization: 'Bearer dsp_abc' });
    expect(res.status).toHaveBeenCalledWith(503);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('DisplayTokenGuard', () => {
  const ctx = (req: object) =>
    ({ switchToHttp: () => ({ getRequest: () => req }) }) as any;

  it('lets an authenticated display through', () => {
    expect(
      new DisplayTokenGuard().canActivate(ctx({ display: principal })),
    ).toBe(true);
  });

  it('refuses a request the middleware did not authenticate', () => {
    expect(() => new DisplayTokenGuard().canActivate(ctx({}))).toThrow();
  });
});

describe('etagMatches', () => {
  // Imported here to keep the controller's pure helper covered.
  const { etagMatches } = jest.requireActual('./display.controller');
  it.each([
    ['"abc"', true],
    ['W/"abc"', true],
    ['"x", "abc"', true],
    ['*', true],
    ['"abd"', false],
    [undefined, false],
  ])('If-None-Match %s → %s', (header, expected) => {
    expect(etagMatches(header, '"abc"')).toBe(expected);
  });
});
