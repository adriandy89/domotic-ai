import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Whether `userId` is listed in PLATFORM_ADMIN_USER_IDS (comma-separated
 * user UUIDs). The organization ADMIN role is not enough for platform-wide
 * settings: every new sign-up is ADMIN of its own organization. Ids, not
 * emails, because an email can be claimed through an unverifying provider.
 * Unset or empty → nobody (fails closed).
 */
export function isPlatformAdmin(
  userId: string | undefined,
  allowList: string | undefined,
): boolean {
  if (!userId || !allowList) return false;
  return allowList
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .includes(userId);
}

/** Guards platform-wide endpoints (e.g. market price provider tokens). */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest().user as
      { id?: string } | undefined;
    return isPlatformAdmin(
      user?.id,
      this.config.get<string>('PLATFORM_ADMIN_USER_IDS'),
    );
  }
}
