import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-microsoft';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth.service';
import { SessionUser } from '@app/models';
import { microsoftEmail, microsoftEmailTrusted } from '../login-policy';

/**
 * Arity 5 makes passport-oauth2 pass the token response (`params`, with the
 * ID token) to validate: validate(accessToken, refreshToken, params, profile).
 */
@Injectable()
export class MicrosoftStrategy extends PassportStrategy(
  Strategy,
  'microsoft',
  5,
) {
  private readonly emailTrusted: boolean;

  constructor(
    private configService: ConfigService,
    private authService: AuthService,
  ) {
    super({
      clientID: configService.get<string>('MICROSOFT_CLIENT_ID')!,
      clientSecret: configService.get<string>('MICROSOFT_CLIENT_SECRET')!,
      callbackURL: configService.get<string>('MICROSOFT_CALLBACK_URL')!,
      // openid + email: an ID token whose claims (tid, email, xms_edov) say
      // whether Microsoft vouches for the email; user.read for the profile.
      scope: ['openid', 'email', 'profile', 'user.read'],
      tenant: configService.get<string>('MICROSOFT_TENANT_ID') || 'common',
      // Login CSRF: the callback must carry the state this session started.
      state: true,
      pkce: true,
    });
    this.emailTrusted = microsoftEmailTrusted(
      configService.get<string>('MICROSOFT_TENANT_ID'),
    );
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    params: { id_token?: string },
    profile: any,
  ): Promise<SessionUser> {
    const { id, displayName, name } = profile;
    // Graph's `mail` is set by each tenant's admin (nOAuth): see
    // microsoftEmail for when Microsoft vouches for the address. An
    // unverified one never opens or creates an account.
    const { email, emailVerified } = microsoftEmail(
      params?.id_token,
      profile,
      this.emailTrusted,
    );
    return this.authService.validateOAuthUser({
      provider: 'microsoft',
      providerId: id,
      email,
      emailVerified,
      firstName: name?.givenName || displayName || '',
      lastName: name?.familyName || '',
      picture: profile.photos?.[0]?.value,
    });
  }
}
