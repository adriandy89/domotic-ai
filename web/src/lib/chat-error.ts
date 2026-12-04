import { isRateLimited } from './rate-limit';

/** The `chat.*` text the assistant answers with when a message fails. */
export function chatErrorKey(
  error: unknown,
): 'chat.dailyLimit' | 'chat.tooFast' | 'chat.error' {
  if (!isRateLimited(error)) return 'chat.error';
  const code = (error as { response?: { data?: { code?: unknown } } }).response
    ?.data?.code;
  // The server counts the day's AI messages per user, web and Telegram.
  return code === 'AI_DAILY_LIMIT' ? 'chat.dailyLimit' : 'chat.tooFast';
}
