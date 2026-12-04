import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth.service';
import { SessionUser } from '@app/models';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(
    private configService: ConfigService,
    private authService: AuthService,
  ) {
    super({
      clientID: configService.get<string>('GOOGLE_CLIENT_ID')!,
      clientSecret: configService.get<string>('GOOGLE_CLIENT_SECRET')!,
      callbackURL: configService.get<string>('GOOGLE_CALLBACK_URL')!,
      scope: ['email', 'profile'],
      // Login CSRF: the callback must carry the state this session started.
      state: true,
      pkce: true,
    });
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: any,
    done: (error: any, user?: any) => void,
  ): Promise<any> {
    const { id, emails, name, photos } = profile;

    try {
      const user: SessionUser = await this.authService.validateOAuthUser({
        provider: 'google',
        providerId: id,
        email: emails[0].value,
        // Google's `email_verified` (true, or "true" in some payloads).
        emailVerified: String(emails[0].verified) === 'true',
        firstName: name?.givenName || profile.displayName || '',
        lastName: name?.familyName || '',
        picture: photos?.[0]?.value,
      });

      done(null, user);
    } catch (error: any) {
      done(error, null);
    }
  }
}
