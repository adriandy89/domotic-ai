/**
 * McpTokenService.authenticate — a bearer token acts as its user only while
 * that account may act (same rule as signing in).
 */
import { McpTokenService } from './mcp-token.service';

const user = (over: Record<string, unknown> = {}) => ({
  id: 'u1',
  role: 'MANAGER',
  organization_id: 'org1',
  is_active: true,
  expiration_time: null,
  organization: { is_active: true },
  ...over,
});

function makeService(row: unknown) {
  const db = { mcpToken: { findUnique: jest.fn().mockResolvedValue(row) } };
  return new McpTokenService(db as any);
}

describe('McpTokenService.authenticate', () => {
  it('resolves a live token of an active user', async () => {
    const service = makeService({ id: 't1', revoked_at: null, user: user() });
    await expect(service.authenticate('mcp_abc')).resolves.toEqual({
      token: { id: 't1' },
      user: { id: 'u1', role: 'MANAGER', organization_id: 'org1' },
    });
  });

  it.each([
    ['a disabled user', user({ is_active: false })],
    ['an inactive organization', user({ organization: { is_active: false } })],
    ['an expired user', user({ expiration_time: new Date('2000-01-01') })],
  ])('refuses the token of %s', async (_, u) => {
    const service = makeService({ id: 't1', revoked_at: null, user: u });
    await expect(service.authenticate('mcp_abc')).resolves.toBeNull();
  });

  it('refuses a revoked token or one without the prefix', async () => {
    await expect(
      makeService({
        id: 't1',
        revoked_at: new Date(),
        user: user(),
      }).authenticate('mcp_abc'),
    ).resolves.toBeNull();
    await expect(makeService(null).authenticate('abc')).resolves.toBeNull();
  });
});
