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

/** The tenant of personal Microsoft accounts (outlook.com, hotmail…). */
const MICROSOFT_PERSONAL_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

/**
 * The claims of an ID token, or null if it is missing or not a JWT with a
 * JSON object payload. The signature is not checked: the token comes straight
 * from Microsoft's token endpoint over TLS (OIDC Core 3.1.3.7), never from
 * the browser.
 */
function idTokenClaims(idToken: unknown): Record<string, unknown> | null {
  if (typeof idToken !== 'string') return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    );
    return claims && typeof claims === 'object' && !Array.isArray(claims)
      ? (claims as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The email of a Microsoft sign-in and whether Microsoft vouches for it.
 * Graph's `mail` (and the UPN) is set by each tenant's admin to any address
 * (nOAuth), so it is only trusted when sign-in is limited to one tenant. In
 * a multi-tenant app the ID token's `email` is trusted for a personal
 * account (Microsoft verifies it) or when `xms_edov` says Microsoft verified
 * the domain owner — an optional claim the app registration must request.
 */
export function microsoftEmail(
  idToken: unknown,
  profile: { emails?: { value?: string }[]; userPrincipalName?: string },
  tenantTrusted: boolean,
): { email: string; emailVerified: boolean } {
  const graphEmail =
    profile.emails?.[0]?.value || profile.userPrincipalName || '';
  if (tenantTrusted) return { email: graphEmail, emailVerified: true };

  const claims = idTokenClaims(idToken);
  const email = claims?.email;
  const vouched =
    claims?.tid === MICROSOFT_PERSONAL_TENANT || claims?.xms_edov === true;
  if (typeof email === 'string' && email && vouched) {
    return { email, emailVerified: true };
  }
  return { email: graphEmail, emailVerified: false };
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
