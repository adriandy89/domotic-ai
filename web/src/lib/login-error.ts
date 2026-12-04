/**
 * The reason the API sent a refused sign-in back with (`/login?error=`),
 * as the `auth.errors.*` key that explains it. Any other value gets the
 * generic message: the page never shows text taken from the URL.
 */
export type LoginErrorKey =
  'inactive' | 'emailUnverified' | 'accountExists' | 'failed';

const KNOWN: Record<string, LoginErrorKey> = {
  inactive: 'inactive',
  email_unverified: 'emailUnverified',
  account_exists: 'accountExists',
  failed: 'failed',
};

export function loginErrorKey(search: string): LoginErrorKey | null {
  const reason = new URLSearchParams(search).get('error');
  if (reason === null) return null;
  return Object.hasOwn(KNOWN, reason) ? KNOWN[reason] : 'failed';
}
