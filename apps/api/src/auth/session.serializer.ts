import { SessionUser } from '@app/models';
import { Injectable } from '@nestjs/common';
import { PassportSerializer } from '@nestjs/passport';
import { AuthService } from './auth.service';

/**
 * Sessions keep the user as of login (patched by `updateAllUserSessions` for
 * profile changes). On every request the security fields — role,
 * organization, admin flag — come from the database (`sessionAccess`,
 * cached briefly), and a user who was deleted, disabled or expired, or whose
 * organization is inactive, is signed out.
 */
@Injectable()
export class SessionSerializer extends PassportSerializer {
  constructor(private readonly authService: AuthService) {
    super();
  }

  serializeUser(
    user: SessionUser,
    done: (err: Error | null, payload: SessionUser) => void,
  ) {
    done(null, user);
  }

  async deserializeUser(
    payload: SessionUser,
    done: (err: Error | null, user: SessionUser | null) => void,
  ) {
    try {
      const access = payload?.id
        ? await this.authService.sessionAccess(payload.id)
        : null;
      // null makes passport drop the session's user: the request is anonymous.
      done(null, access ? { ...payload, ...access } : null);
    } catch (err) {
      done(err as Error, null);
    }
  }
}
