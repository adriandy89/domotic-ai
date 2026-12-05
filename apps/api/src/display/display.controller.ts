import type { DisplayCommandResponse } from '@app/models';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  type MessageEvent,
  Post,
  Req,
  Res,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { NoRateLimit, RateLimit } from '../security/rate-limit';
import type { DisplayRequest } from './display-auth.middleware';
import { DisplayCommandService } from './display-command.service';
import { DisplaySnapshotService } from './display-snapshot.service';
import { DisplayStreamService } from './display-stream.service';
import { DisplayTokenGuard } from './display-token.guard';
import type { DisplayPrincipal } from './display-token.service';

/** Whether an If-None-Match header names this ETag (or is `*`). */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .some((t) => t === etag || t === '*');
}

/**
 * The home display API, contract v1 (`libs/models/src/display/contract.ts`).
 * DisplayAuthMiddleware authenticates every route by bearer token (and sets
 * `req.display` for the per-display rate limit); the guard fails closed.
 */
@ApiTags('Display')
@Controller('display')
@UseGuards(DisplayTokenGuard)
export class DisplayController {
  constructor(
    private readonly snapshots: DisplaySnapshotService,
    private readonly streams: DisplayStreamService,
    private readonly commands: DisplayCommandService,
  ) {}

  /** The render model, revalidated with its ETag (304 when unchanged). */
  @Get('snapshot')
  @RateLimit(30)
  async snapshot(@Req() req: DisplayRequest, @Res() res: Response) {
    const snapshot = await this.snapshots.build(principal(req));
    const etag = `"${snapshot.revision}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (etagMatches(req.header('if-none-match'), etag)) {
      res.status(304).end();
      return;
    }
    res.status(200).json(snapshot);
  }

  /** Live events of the display's home. */
  @Sse('stream')
  @NoRateLimit()
  stream(@Req() req: DisplayRequest): Observable<MessageEvent> {
    const display = principal(req);
    this.streams.assertCanOpen(display);
    return this.streams.stream(display);
  }

  @Post('command')
  @HttpCode(200)
  @RateLimit(120)
  command(
    @Req() req: DisplayRequest,
    @Body() body: unknown,
  ): Promise<DisplayCommandResponse> {
    return this.commands.execute(principal(req), body);
  }
}

/** Set by the middleware; the guard has checked it is there. */
function principal(req: DisplayRequest): DisplayPrincipal {
  return req.display as DisplayPrincipal;
}
