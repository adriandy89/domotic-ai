import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { DisplayRequest } from './display-auth.middleware';

/**
 * Fails closed if DisplayAuthMiddleware did not run (a route mounted outside
 * it, a refactor that dropped it): no display, no access.
 */
@Injectable()
export class DisplayTokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<DisplayRequest>();
    if (!req.display) throw new UnauthorizedException();
    return true;
  }
}
