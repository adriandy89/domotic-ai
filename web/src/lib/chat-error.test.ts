import { describe, expect, it } from 'vitest';
import { chatErrorKey } from './chat-error';

describe('chatErrorKey', () => {
  it('explains that the day’s AI messages are spent', () => {
    expect(
      chatErrorKey({
        response: { status: 429, data: { code: 'AI_DAILY_LIMIT' } },
      }),
    ).toBe('chat.dailyLimit');
  });

  it('asks to slow down on any other 429', () => {
    expect(chatErrorKey({ response: { status: 429, data: {} } })).toBe(
      'chat.tooFast',
    );
  });

  it.each([
    [{ response: { status: 500, data: { code: 'AI_DAILY_LIMIT' } } }],
    [new Error('network')],
    [undefined],
  ])('falls back to the generic error (%#)', (error) => {
    expect(chatErrorKey(error)).toBe('chat.error');
  });
});
