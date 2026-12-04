/**
 * AiController — a user out of daily AI messages gets a 429 the web chat can
 * explain (code AI_DAILY_LIMIT) and when to come back (Retry-After).
 */
import { HttpException } from '@nestjs/common';
import { AiController } from './ai.controller';
import { AiDailyLimitError } from './ai.service';

const user = { id: 'u1' } as any;

describe('AiController.chat', () => {
  it('answers 429 AI_DAILY_LIMIT with Retry-After when the day is spent', async () => {
    const ai = {
      chat: jest.fn().mockRejectedValue(new AiDailyLimitError(900)),
    };
    const res = { setHeader: jest.fn() };
    const controller = new AiController(ai as any);
    const error = await controller
      .chat({ message: 'hi' } as any, user, res as any)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'AI_DAILY_LIMIT',
    });
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '900');
  });

  it('returns the answer otherwise', async () => {
    const ai = {
      chat: jest
        .fn()
        .mockResolvedValue({ response: 'hola', conversationId: 'u1' }),
    };
    const controller = new AiController(ai as any);
    await expect(
      controller.chat({ message: 'hi' } as any, user, {} as any),
    ).resolves.toEqual({ message: 'hola', conversationId: 'u1' });
  });
});
