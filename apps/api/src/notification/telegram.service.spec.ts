/**
 * TelegramService — who may link a Telegram chat to a user (whoever sends the
 * code to the bot gets the user's alerts and AI), and the bot side of it.
 */
import { translate } from '@app/i18n';
import { UnauthorizedException } from '@nestjs/common';
import { AiDailyLimitError } from '../ai/ai.service';
import { TelegramController } from './telegram.controller';
import { TelegramService } from './telegram.service';

function makeService({ inOrg = 1, code = 'u-target' as string | null } = {}) {
  const config = {
    get: (key: string, def: string) =>
      key === 'TELEGRAM_WEBHOOK_SECRET' ? 's3cret' : def,
  };
  const db = {
    user: {
      count: jest.fn().mockResolvedValue(inOrg),
      update: jest.fn().mockResolvedValue({ language: 'es' }),
    },
  };
  let attempts = 0;
  const cache = {
    incrWithExpire: jest.fn(() => Promise.resolve(++attempts)),
    get: jest.fn().mockResolvedValue(code),
    set: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(undefined),
  };
  const service = new TelegramService(
    config as any,
    db as any,
    cache as any,
    {} as any,
  );
  (service as any).bot = { sendMessage: jest.fn().mockResolvedValue({}) };
  return { service, db, cache };
}

const admin = { id: 'u-admin', role: 'ADMIN', organization_id: 'org1' };

describe('TelegramService.canGenerateCodeFor', () => {
  it('lets any user link their own chat', async () => {
    const { service, db } = makeService();
    await expect(
      service.canGenerateCodeFor(
        { id: 'u1', role: 'USER', organization_id: 'org1' },
        'u1',
      ),
    ).resolves.toBe(true);
    expect(db.user.count).not.toHaveBeenCalled();
  });

  it('lets an ADMIN link a user of their organization', async () => {
    const { service, db } = makeService();
    await expect(service.canGenerateCodeFor(admin, 'u2')).resolves.toBe(true);
    expect(db.user.count).toHaveBeenCalledWith({
      where: { id: 'u2', organization_id: 'org1' },
    });
  });

  it('refuses an ADMIN for a user of another organization', async () => {
    const { service } = makeService({ inOrg: 0 });
    await expect(service.canGenerateCodeFor(admin, 'u-other')).resolves.toBe(
      false,
    );
  });

  it('refuses a MANAGER for anyone else (e.g. the ADMIN)', async () => {
    const { service } = makeService();
    await expect(
      service.canGenerateCodeFor(
        { id: 'u-mgr', role: 'MANAGER', organization_id: 'org1' },
        'u-admin',
      ),
    ).resolves.toBe(false);
  });
});

describe('TelegramService codes', () => {
  it('generates a 6-digit code', async () => {
    const { service } = makeService();
    await expect(service.generateVerificationCode('u1')).resolves.toMatch(
      /^\d{6}$/,
    );
  });

  it('stops looking codes up after 5 attempts from a chat', async () => {
    const { service, cache, db } = makeService({ code: null });
    for (let i = 0; i < 5; i++) {
      await service.verifyAndLinkAccount('chat1', '123456');
    }
    expect(cache.get).toHaveBeenCalledTimes(5);
    (cache.get as jest.Mock).mockResolvedValue('u-target');
    await expect(service.verifyAndLinkAccount('chat1', '654321')).resolves.toBe(
      false,
    );
    expect(cache.get).toHaveBeenCalledTimes(5);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('does not look a code up when the attempt counter fails (Redis down)', async () => {
    const { service, cache, db } = makeService();
    (cache.incrWithExpire as jest.Mock).mockResolvedValue(-1);
    await expect(service.verifyAndLinkAccount('chat1', '123456')).resolves.toBe(
      false,
    );
    expect(cache.get).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('links the chat with a valid code', async () => {
    const { service, db } = makeService();
    await expect(service.verifyAndLinkAccount('chat1', '123456')).resolves.toBe(
      true,
    );
    expect(db.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u-target' },
        data: { telegram_chat_id: 'chat1' },
      }),
    );
  });
});

describe('TelegramService webhook', () => {
  it.each([
    ['a wrong secret', 'nope!!'],
    ['a secret of another length', 's3cret-longer'],
  ])('refuses %s', async (_, secret) => {
    const { service } = makeService();
    await expect(
      service.processWebhookUpdate({ message: {} }, secret),
    ).resolves.toMatchObject({ success: false });
  });

  it('recognises the secret Telegram was given', () => {
    expect(makeService().service.isWebhookAuthentic('s3cret')).toBe(true);
  });

  it.each([
    ['a wrong secret', 'nope!!'],
    ['a secret of another length', 's3cret-longer'],
    ['no secret', undefined],
    ['an empty secret', ''],
    ['a non-string header', ['s3cret']],
  ])('does not take %s as Telegram', (_, secret) => {
    expect(makeService().service.isWebhookAuthentic(secret)).toBe(false);
  });

  it('takes no call as Telegram while no secret is configured', () => {
    const service = new TelegramService(
      { get: (_key: string, def: string) => def } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(service.isWebhookAuthentic('')).toBe(false);
    expect(service.isWebhookAuthentic('anything')).toBe(false);
  });
});

describe('TelegramController webhook', () => {
  it('refuses a call without the secret before queueing any work', async () => {
    const service = {
      isWebhookAuthentic: jest.fn().mockReturnValue(false),
      processWebhookUpdate: jest.fn(),
    };
    const controller = new TelegramController(service as any);
    await expect(
      controller.handleWebhook({ message: {} }, 'nope'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await new Promise((resolve) => setImmediate(resolve));
    expect(service.processWebhookUpdate).not.toHaveBeenCalled();
  });

  it('acknowledges Telegram at once and processes the update after', async () => {
    const service = {
      isWebhookAuthentic: jest.fn().mockReturnValue(true),
      processWebhookUpdate: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new TelegramController(service as any);
    await expect(
      controller.handleWebhook({ message: {} }, 's3cret'),
    ).resolves.toEqual({ success: true });
    await new Promise((resolve) => setImmediate(resolve));
    expect(service.processWebhookUpdate).toHaveBeenCalledWith(
      { message: {} },
      's3cret',
    );
  });
});

describe('TelegramService messages', () => {
  const update = (type: string, text: string) => ({
    message: { chat: { id: 42, type }, text },
  });

  it.each(['group', 'supergroup', 'channel', undefined])(
    'never links a %s chat',
    async (type) => {
      const { service, db, cache } = makeService();
      await service.processWebhookUpdate(
        update(type as string, '/verify 123456'),
        's3cret',
      );
      expect(cache.get).not.toHaveBeenCalled();
      expect(db.user.update).not.toHaveBeenCalled();
    },
  );

  it('links from a private chat', async () => {
    const { service, db } = makeService();
    await service.processWebhookUpdate(
      update('private', '/verify 123456'),
      's3cret',
    );
    expect(db.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { telegram_chat_id: '42' } }),
    );
  });
});

describe('TelegramService AI messages', () => {
  function makeAiService(chat: jest.Mock) {
    const db = {
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'u1',
          language: 'es',
          organization: { attributes: { ai: { enabled: true } } },
        }),
      },
    };
    const cache = {
      setnx: jest.fn().mockResolvedValue(true),
      del: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramService(
      {
        get: (key: string, def: string) =>
          key === 'TELEGRAM_WEBHOOK_SECRET' ? 's3cret' : def,
      } as any,
      db as any,
      cache as any,
      { chat } as any,
    );
    const bot = { sendMessage: jest.fn().mockResolvedValue({}) };
    (service as any).bot = bot;
    return { service, cache, bot };
  }
  const message = {
    message: { chat: { id: 42, type: 'private' }, text: 'enciende la luz' },
  };

  it('spends the same daily AI messages as the web chat', async () => {
    const chat = jest.fn().mockRejectedValue(new AiDailyLimitError(600));
    const { service, cache, bot } = makeAiService(chat);
    await service.processWebhookUpdate(message, 's3cret');
    expect(bot.sendMessage).toHaveBeenCalledWith(
      42,
      translate('telegram.bot.aiDailyLimit', 'es'),
    );
    // The next message is not stuck behind "previous request in progress".
    expect(cache.del).toHaveBeenCalledWith('ai:in_progress:u1');
  });

  it('answers with the agent reply', async () => {
    const chat = jest
      .fn()
      .mockResolvedValue({ response: 'Hecho', conversationId: 'u1' });
    const { service, cache, bot } = makeAiService(chat);
    await service.processWebhookUpdate(message, 's3cret');
    expect(bot.sendMessage).toHaveBeenCalledWith(42, 'Hecho', {
      parse_mode: 'HTML',
    });
    expect(cache.del).toHaveBeenCalledWith('ai:in_progress:u1');
  });
});
