/**
 * Who may sign in, and when a new OAuth identity may join an existing
 * account. Pure so it can be tested without Nest; fails closed.
 */

import { AccountState, isAccountUsable } from '@app/models';

export type OAuthProvider = 'google' | 'microsoft' | 'github';

/** Why a sign-in is refused: shown on the login page as `?error=`. */
export type LoginRejection = 'inactive' | 'email_unverified' | 'account_exists';

export type LoginState = AccountState;

/** Null when the user may sign in (and keep a session) now. */
export function loginBlockedReason(
  user: LoginState,
  now: Date = new Date(),
): LoginRejection | null {
  return isAccountUsable(user, now) ? null : 'inactive';
}

/** Microsoft tenants that admit accounts of any organization (or personal ones). */
const MICROSOFT_MULTI_TENANT = new Set([
  'common',
  'organizations',
  'consumers',
]);

/**
 * Whether Microsoft's `mail` may be taken as verified: only when sign-in is
 * limited to one tenant (MICROSOFT_TENANT_ID), whose administrator the
 * platform operator chose. In a multi-tenant app any tenant's admin sets it
 * to any address (nOAuth).
 */
export function microsoftEmailTrusted(tenant: string | undefined): boolean {
  const t = tenant?.trim().toLowerCase();
  return !!t && !MICROSOFT_MULTI_TENANT.has(t);
}

/**
 * Whether a new identity may be linked to the existing user with the same
 * email (null) or why not. The email must be verified by the provider:
 * Google and GitHub say so. Microsoft's `mail` is only trusted from a single
 * tenant (see microsoftEmailTrusted), and even then it only claims an invited
 * user (no identity yet), never an account someone already signs in to. An
 * account whose only identities are Microsoft ones may hold an email nobody
 * verified: it is not handed over.
 */
export function canLinkByEmail(
  identity: { provider: OAuthProvider; emailVerified: boolean },
  linkedProviders: string[],
): LoginRejection | null {
  if (identity.provider === 'microsoft') {
    return identity.emailVerified && linkedProviders.length === 0
      ? null
      : 'account_exists';
  }
  if (!identity.emailVerified) return 'email_unverified';
  if (
    linkedProviders.length > 0 &&
    linkedProviders.every((p) => p === 'microsoft')
  )
    return 'account_exists';
  return null;
}

/** A sign-in refused for a reason the login page can explain. */
export class LoginRejectedError extends Error {
  constructor(readonly reason: LoginRejection) {
    super(`Login rejected: ${reason}`);
    this.name = 'LoginRejectedError';
  }
}
