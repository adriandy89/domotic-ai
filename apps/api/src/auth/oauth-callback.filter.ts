import { ArgumentsHost, Catch, ExceptionFilter, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Response } from 'express';
import { LoginRejectedError } from './login-policy';

/**
 * Where a failed OAuth callback sends the browser: back to the login page
 * with a reason it can explain (`?error=`). Anything other than a refused
 * sign-in — a state mismatch, a cancelled consent, a provider or database
 * error — is a generic `failed`, so no detail leaks to the page; too many
 * sign-in attempts from one IP are `too_many_attempts`.
 */
export function loginErrorPath(error: unknown): string {
  const reason =
    error instanceof LoginRejectedError
      ? error.reason
      : error instanceof ThrottlerException
        ? 'too_many_attempts'
        : 'failed';
  return `/login?error=${reason}`;
}

/** Bound to the sign-in routes: a sign-in never ends on a JSON error. */
@Catch()
export class OAuthCallbackFilter implements ExceptionFilter {
  private readonly logger = new Logger(OAuthCallbackFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof LoginRejectedError) {
      this.logger.log(`OAuth sign-in refused: ${exception.reason}`);
    } else {
      this.logger.warn(
        `OAuth callback failed: ${exception instanceof Error ? exception.message : String(exception)}`,
      );
    }
    res.redirect(loginErrorPath(exception));
  }
}
