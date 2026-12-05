import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { DisplayPrincipal, DisplayTokenService } from './display-token.service';

/** A request a display made, once DisplayAuthMiddleware has let it through. */
export type DisplayRequest = Request & { display?: DisplayPrincipal };

/**
 * Authenticates the display API (`/display/*`) by its bearer token. A
 * middleware, not a guard, so that `req.display` is set before the global
 * throttler counts the request against the display (`display:{tokenId}`).
 * A token in the query string is refused unread: URLs end up in logs.
 */
@Injectable()
export class DisplayAuthMiddleware implements NestMiddleware {
  private readonly logger = new Logger(DisplayAuthMiddleware.name);

  constructor(private readonly tokens: DisplayTokenService) {}

  async use(req: DisplayRequest, res: Response, next: NextFunction) {
    if (req.query?.token !== undefined) {
      return unauthorized(res, 'Send the token in the Authorization header');
    }
    const raw = bearer(req);
    if (!raw) return unauthorized(res, 'Missing token');

    let display: DisplayPrincipal | null;
    try {
      display = await this.tokens.authenticate(raw);
    } catch (err) {
      this.logger.error(
        `display auth lookup failed: ${(err as Error).message}`,
      );
      return res
        .status(503)
        .json({ statusCode: 503, message: 'Try again later' });
    }
    if (!display) {
      this.logger.warn(`display auth failed ip=${req.ip}`);
      return unauthorized(res, 'Invalid or revoked token');
    }

    req.display = display;
    void this.tokens.touchLastUsed(display.tokenId).catch(() => undefined);
    next();
  }
}

function bearer(req: Request): string | null {
  const h = req.header('authorization');
  if (!h?.toLowerCase().startsWith('bearer ')) return null;
  return h.slice(7).trim() || null;
}

function unauthorized(res: Response, message: string) {
  return res.status(401).json({ statusCode: 401, message });
}
