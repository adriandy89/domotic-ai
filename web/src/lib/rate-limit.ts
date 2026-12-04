import i18next from 'i18next';
import { toast } from 'sonner';

/** Whether a failed request was refused by the API's rate limits. */
export function isRateLimited(error: unknown): boolean {
  return (
    (error as { response?: { status?: unknown } } | null)?.response?.status ===
    429
  );
}

/**
 * Seconds to wait from a Retry-After header (the API sends whole seconds);
 * null when it is missing or not a positive number of seconds.
 */
export function retryAfterSeconds(value: unknown): number | null {
  if (typeof value === 'string' && !/^\s*\d+(\.\d+)?\s*$/.test(value)) {
    return null;
  }
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

/** The notice for a 429, with the wait in seconds, minutes or hours. */
export function tooManyRequestsMessage(retryAfter: unknown): string {
  const seconds = retryAfterSeconds(retryAfter);
  if (seconds === null) return i18next.t('common.errors.tooManyRequests');
  if (seconds < 60) {
    return i18next.t('common.errors.tooManyRequestsWait', { seconds });
  }
  if (seconds < 3600) {
    return i18next.t('common.errors.tooManyRequestsWaitMinutes', {
      minutes: Math.ceil(seconds / 60),
    });
  }
  return i18next.t('common.errors.tooManyRequestsWaitHours', {
    hours: Math.ceil(seconds / 3600),
  });
}

/** One toast for a whole burst of 429s (same id). */
export function notifyTooManyRequests(retryAfter: unknown): void {
  toast.error(tooManyRequestsMessage(retryAfter), { id: 'too-many-requests' });
}
