/**
 * AiService — every message to the AI agent (web chat and Telegram alike)
 * spends one of the user's daily messages: each one is an LLM call.
 */
import {
  AI_DAILY_MESSAGES,
  AiDailyLimitError,
  AiService,
  secondsUntilUtcMidnight,
} from './ai.service';

function makeService(used: number) {
  const nats = { sendMessage: jest.fn().mockResolvedValue('hola') };
  const cache = { incrWithExpire: jest.fn().mockResolvedValue(used) };
  const service = new AiService(nats as any, cache as any);
  return { service, nats, cache };
}

const request = { userId: 'u1', message: 'hi', conversationId: 'u1' };

describe('AiService.chat daily messages', () => {
  afterEach(() => jest.useRealTimers());

  it('counts the message per user and UTC day, then asks the agent', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-04T23:30:00Z') });
    const { service, nats, cache } = makeService(1);
    await expect(service.chat(request)).resolves.toMatchObject({
      response: 'hola',
    });
    expect(cache.incrWithExpire).toHaveBeenCalledWith(
      'ai:daily:u1:2026-12-04',
      2 * 24 * 3600,
    );
    expect(nats.sendMessage).toHaveBeenCalledWith(
      'ai.generate',
      expect.objectContaining({ userId: 'u1' }),
    );
  });

  it(`allows the ${AI_DAILY_MESSAGES}th message of the day`, async () => {
    const { service, nats } = makeService(AI_DAILY_MESSAGES);
    await service.chat(request);
    expect(nats.sendMessage).toHaveBeenCalled();
  });

  it('refuses the next one until 00:00 UTC, without calling the agent', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-04T23:30:00Z') });
    const { service, nats } = makeService(AI_DAILY_MESSAGES + 1);
    const error = await service.chat(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiDailyLimitError);
    expect((error as AiDailyLimitError).retryAfterSeconds).toBe(1800);
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  it('does not call the agent when the counter is unavailable (fails closed)', async () => {
    const { service, nats } = makeService(-1);
    await expect(service.chat(request)).resolves.toMatchObject({
      error: expect.any(String),
    });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });
});

describe('secondsUntilUtcMidnight', () => {
  it.each([
    ['2026-12-04T00:00:00Z', 86_400],
    ['2026-12-04T23:59:59.500Z', 1],
    ['2026-12-31T12:00:00Z', 43_200],
  ])('from %s', (now, seconds) => {
    expect(secondsUntilUtcMidnight(new Date(now))).toBe(seconds);
  });
});
