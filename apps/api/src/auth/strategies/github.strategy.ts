import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, Profile } from 'passport-github2';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth.service';
import { SessionUser } from '@app/models';

@Injectable()
export class GitHubStrategy extends PassportStrategy(Strategy, 'github') {
  constructor(
    private configService: ConfigService,
    private authService: AuthService,
  ) {
    super({
      clientID: configService.get<string>('GITHUB_CLIENT_ID')!,
      clientSecret: configService.get<string>('GITHUB_CLIENT_SECRET')!,
      callbackURL: configService.get<string>('GITHUB_CALLBACK_URL')!,
      scope: ['user:email'],
      // Every address with its `primary`/`verified` flags.
      allRawEmails: true,
      // Login CSRF: the callback must carry the state this session started.
      // passport-oauth2 takes `true` (session nonce store); @types says string.
      state: true as unknown as string,
    });
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: Profile,
    done: (error: any, user?: any) => void,
  ): Promise<any> {
    const { id, emails, displayName, name, photos } = profile;

    try {
      // The primary address if GitHub verified it; else any verified one;
      // else a placeholder that never matches a real account.
      const list = (emails ?? []) as {
        value: string;
        primary?: boolean;
        verified?: boolean;
      }[];
      const verified =
        list.find((e) => e.primary && e.verified) ??
        list.find((e) => e.verified);
      const email = verified?.value ?? `${profile.username}@github.local`;

      const user: SessionUser = await this.authService.validateOAuthUser({
        provider: 'github',
        providerId: id,
        email: email,
        emailVerified: Boolean(verified),
        firstName: name?.givenName || displayName || profile.username || '',
        lastName: name?.familyName || '',
        picture: photos?.[0]?.value,
      });

      done(null, user);
    } catch (error: any) {
      done(error, null);
    }
  }
}
