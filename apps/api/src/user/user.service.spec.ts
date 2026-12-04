/**
 * UserService AI config — the provider key is stored server-side and only
 * ever leaves masked; an empty or masked key on save keeps the stored one.
 */
import { UserService } from './user.service';

const KEY = 'sk-live-0123456789abcdef';

function makeService() {
  const db = {
    organization: {
      findUnique: jest.fn().mockResolvedValue({
        attributes: {
          other: 1,
          ai: { enabled: true, provider: 'openai', apiKey: KEY },
        },
      }),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const nats = { emit: jest.fn().mockResolvedValue(undefined) };
  const service = new UserService(db as any, {} as any, nats as any);
  return { service, db };
}

const savedAi = (db: ReturnType<typeof makeService>['db']) =>
  db.organization.update.mock.calls[0][0].data.attributes.ai;

describe('UserService AI config', () => {
  it('returns the provider key masked', async () => {
    const { service } = makeService();
    const { ai } = await service.findAiConfig('org1');
    expect(ai).toMatchObject({ provider: 'openai', apiKey: '••••cdef' });
    expect(JSON.stringify(ai)).not.toContain(KEY);
  });

  it.each([
    ['no key', undefined],
    ['the masked key', '••••cdef'],
  ])('keeps the stored key when the client sends %s', async (_, apiKey) => {
    const { service, db } = makeService();
    await service.updateAiConfig(
      { enabled: true, provider: 'openai', apiKey } as any,
      'org1',
    );
    expect(savedAi(db).apiKey).toBe(KEY);
  });

  it('stores a new key', async () => {
    const { service, db } = makeService();
    await service.updateAiConfig(
      { enabled: true, provider: 'openai', apiKey: 'sk-new-key-9999' } as any,
      'org1',
    );
    expect(savedAi(db).apiKey).toBe('sk-new-key-9999');
  });
});
