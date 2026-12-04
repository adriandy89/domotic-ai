/**
 * Who may sign in, and when a new OAuth identity may join an existing
 * account. Pure so it can be tested without Nest; fails closed.
 */

export type OAuthProvider = 'google' | 'microsoft' | 'github';

/** Why a sign-in is refused: shown on the login page as `?error=`. */
export type LoginRejection = 'inactive' | 'email_unverified' | 'account_exists';

export interface LoginState {
  is_active: boolean;
  expiration_time: Date | null;
  organization: { is_active: boolean } | null;
}

/** Null when the user may sign in (and keep a session) now. */
export function loginBlockedReason(
  user: LoginState,
  now: Date = new Date(),
): LoginRejection | null {
  if (!user.is_active) return 'inactive';
  if (!user.organization?.is_active) return 'inactive';
  if (user.expiration_time && user.expiration_time.getTime() <= now.getTime())
    return 'inactive';
  return null;
}

/**
 * Whether a new identity may be linked to the existing user with the same
 * email (null) or why not. The email must be verified by the provider:
 * Google and GitHub say so; Microsoft's `mail` is set by each tenant's admin
 * (nOAuth), so it never links. An account whose only identities are
 * Microsoft ones may hold an email nobody verified: it is not handed over.
 * An invited user (no identity yet) may be claimed by a verified email.
 */
export function canLinkByEmail(
  identity: { provider: OAuthProvider; emailVerified: boolean },
  linkedProviders: string[],
): LoginRejection | null {
  if (identity.provider === 'microsoft') return 'account_exists';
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
