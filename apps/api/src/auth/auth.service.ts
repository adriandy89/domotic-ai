import { Injectable } from '@nestjs/common';
import { DbService } from '@app/db';
import { OAuthUserDto } from './dto/oauth-user.dto';
import { OAuthAccountsService } from './oauth-accounts.service';
import { SessionUser } from '@app/models';
import {
  LoginRejectedError,
  canLinkByEmail,
  loginBlockedReason,
  type LoginState,
} from './login-policy';

export const SELECT_USER_SESSION = {
  id: true,
  email: true,
  name: true,
  is_org_admin: true,
  organization_id: true,
  is_active: true,
  role: true,
  phone: true,
  attributes: true,
  telegram_chat_id: true,
  channels: true,
  notification_batch_minutes: true,
  language: true,
  created_at: true,
  updated_at: true,
} as const;

/** What a login decision needs beyond the session fields. */
const SELECT_LOGIN_STATE = {
  ...SELECT_USER_SESSION,
  expiration_time: true,
  organization: { select: { is_active: true } },
} as const;

/** How long a session's role/organization check is reused. */
export const SESSION_ACCESS_TTL_MS = 15_000;
const SESSION_ACCESS_CACHE_MAX = 5_000;

type LoginRow = SessionUser & LoginState;

/** The session fields only (no organization, expiry or linked accounts). */
function toSessionUser(row: SessionUser): SessionUser {
  const user = {} as Record<string, unknown>;
  for (const key of Object.keys(SELECT_USER_SESSION)) {
    user[key] = (row as unknown as Record<string, unknown>)[key];
  }
  return user as unknown as SessionUser;
}

export type SessionAccess = Pick<
  SessionUser,
  'role' | 'organization_id' | 'is_org_admin' | 'is_active'
>;

@Injectable()
export class AuthService {
  private readonly accessCache = new Map<
    string,
    { value: SessionAccess | null; expires: number }
  >();

  constructor(
    private dbService: DbService,
    private oauthAccountsService: OAuthAccountsService,
  ) {}

  /**
   * Signs an OAuth identity in. A known identity signs in to its user; a new
   * one joins the user with the same email only when `canLinkByEmail`
   * allows it (a provider-verified email; Microsoft only claims invited
   * users); otherwise, if the provider verified the email, a new
   * organization and admin are created. Disabled, expired or
   * inactive-organization users are refused. Refusals throw
   * `LoginRejectedError` (shown on the login page).
   */
  async validateOAuthUser(oauthUser: OAuthUserDto): Promise<SessionUser> {
    // 1. A known identity.
    const oauthAccount = await this.oauthAccountsService.findByProvider(
      oauthUser.provider,
      oauthUser.providerId,
    );
    if (oauthAccount) {
      const user = await this.dbService.user.findUnique({
        where: { id: oauthAccount.user.id },
        select: SELECT_LOGIN_STATE,
      });
      return this.admit(user);
    }

    // An email the provider did not verify neither joins nor creates an
    // account: it could be someone else's address (a Microsoft tenant admin
    // can set any `mail`). Refused before looking it up, so the answer never
    // tells whether that address has an account here.
    if (!oauthUser.emailVerified) {
      throw new LoginRejectedError('email_unverified');
    }

    // 2. An existing account with the same email.
    const existingUser = await this.dbService.user.findUnique({
      where: { email: oauthUser.email },
      select: {
        ...SELECT_LOGIN_STATE,
        oauth_accounts: { select: { provider: true } },
      },
    });
    if (existingUser) {
      const refused = canLinkByEmail(
        oauthUser,
        existingUser.oauth_accounts.map((a) => a.provider),
      );
      if (refused) throw new LoginRejectedError(refused);
      const admitted = this.admit(existingUser);
      await this.oauthAccountsService.create(
        oauthUser.provider,
        oauthUser,
        existingUser.id,
      );
      return admitted;
    }

    // 3. New user - create organization and user (verified email only,
    // checked above).
    const organization = await this.dbService.organization.create({
      data: {
        name: `Organization of ${oauthUser.email}`,
        is_active: true,
      },
    });

    const newUser = await this.dbService.user.create({
      data: {
        email: oauthUser.email,
        name: `${oauthUser.firstName} ${oauthUser.lastName}`.trim(),
        is_org_admin: true, // OAuth users are org admins
        organization_id: organization.id,
        is_active: true,
        password: null, // No password for OAuth users
        role: 'ADMIN', // Set as admin role
      },
      select: SELECT_USER_SESSION,
    });

    // Create OAuth account link
    await this.oauthAccountsService.create(
      oauthUser.provider,
      oauthUser,
      newUser.id,
    );

    return newUser;
  }

  /**
   * For each request of a session: the user's current role and organization
   * from the database, or null when the user may no longer be signed in
   * (deleted, disabled, expired, inactive organization). Cached for
   * SESSION_ACCESS_TTL_MS, so a change takes effect within that time.
   */
  async sessionAccess(userId: string): Promise<SessionAccess | null> {
    const now = Date.now();
    const cached = this.accessCache.get(userId);
    if (cached && cached.expires > now) return cached.value;

    const row = await this.dbService.user.findUnique({
      where: { id: userId },
      select: SELECT_LOGIN_STATE,
    });
    const value: SessionAccess | null =
      row && !loginBlockedReason(row)
        ? {
            role: row.role,
            organization_id: row.organization_id,
            is_org_admin: row.is_org_admin,
            is_active: row.is_active,
          }
        : null;
    if (this.accessCache.size >= SESSION_ACCESS_CACHE_MAX)
      this.accessCache.clear();
    this.accessCache.set(userId, {
      value,
      expires: now + SESSION_ACCESS_TTL_MS,
    });
    return value;
  }

  async findUserById(id: string): Promise<SessionUser | null> {
    return this.dbService.user.findUnique({
      where: { id },
      select: SELECT_USER_SESSION,
    });
  }

  /** The session user, if this user may sign in now. */
  private admit(user: LoginRow | null): SessionUser {
    if (!user) throw new LoginRejectedError('inactive');
    const refused = loginBlockedReason(user);
    if (refused) throw new LoginRejectedError(refused);
    // A fresh sign-in must not meet a cached "no access" from before (e.g.
    // the user was just re-enabled).
    this.accessCache.delete(user.id);
    return toSessionUser(user);
  }
}
