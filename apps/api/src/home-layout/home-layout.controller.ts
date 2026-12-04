import type { SessionUser } from '@app/models';
import {
  LayoutAssistantDto,
  LayoutReplayQueryDto,
  PutHomeLayoutDto,
} from '@app/models';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Role } from 'generated/prisma/enums';
import { GetUserInfo, Permissions } from '../auth/decorators';
import { AuthenticatedGuard, PermissionsGuard } from '../auth/guards';
import { BurstLimit, RateLimit } from '../security/rate-limit';
import { streamAssistant } from './assistant-sse';
import { HomeLayoutService } from './home-layout.service';
import { HomeLayoutReplayService } from './layout-replay.service';
import {
  HomeLayoutAssistantService,
  LayoutQuotaError,
} from './layout-assistant.service';

/**
 * The 3D layout of a home and its saved versions. Reading the layout: any
 * member of the home. Writing, deleting and the history: MANAGER (ADMIN
 * passes), member of the home. Bodies up to 512 KB on the PUT and 2 MB on
 * the assistant's POST (a photo of a plan) only (see
 * security/body-limits.ts); each save writes the layout and a revision, so
 * saves are limited well below the default rate (the editor saves by hand).
 */
@ApiTags('Home layout')
@Controller('homes')
@UseGuards(AuthenticatedGuard)
export class HomeLayoutController {
  constructor(
    private readonly layouts: HomeLayoutService,
    private readonly assistantTurns: HomeLayoutAssistantService,
    private readonly replays: HomeLayoutReplayService,
  ) {}

  @Get(':id/layout')
  get(@Param('id') id: string, @GetUserInfo() user: SessionUser) {
    return this.layouts.get(id, user);
  }

  @Put(':id/layout')
  @RateLimit(20)
  @BurstLimit(5)
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  put(
    @Param('id') id: string,
    @Body() body: PutHomeLayoutDto,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.layouts.put(id, user, body);
  }

  @Delete(':id/layout')
  @RateLimit(10)
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  remove(
    @Param('id') id: string,
    @Query('baseVersion', ParseIntPipe) baseVersion: number,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.layouts.remove(id, user, baseVersion);
  }

  /**
   * What the placed devices did over the last hours (1 to 24), for the 3D
   * view's replay: any member of the home, their own devices only.
   */
  @Get(':id/layout/replay')
  @RateLimit(10)
  @ApiOperation({ summary: 'State changes and hourly readings to replay' })
  replay(
    @Param('id') id: string,
    // The global pipe validates without converting: here `hours` must
    // arrive as a number, with its default.
    @Query(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    )
    query: LayoutReplayQueryDto,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.replays.replay(id, user, query.hours);
  }

  @Get(':id/layout/revisions')
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  revisions(@Param('id') id: string, @GetUserInfo() user: SessionUser) {
    return this.layouts.revisions(id, user);
  }

  @Get(':id/layout/revisions/:version')
  @RateLimit(60)
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  revision(
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.layouts.revision(id, user, version);
  }

  /**
   * One message to the 3D editor's design assistant. The answer is a
   * stream of server-sent events (step, ops, text, then done or error);
   * checks that fail before the stream starts answer with plain JSON.
   * Every message is a model call: 10 a minute and a daily count.
   */
  @Post(':id/layout/assistant')
  @RateLimit(10)
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  @ApiOperation({ summary: 'Ask the 3D design assistant (SSE stream)' })
  async assistant(
    @Param('id') id: string,
    @Body() body: LayoutAssistantDto,
    @GetUserInfo() user: SessionUser,
    @Res() res: Response,
  ): Promise<void> {
    let run: Awaited<ReturnType<HomeLayoutAssistantService['prepare']>>;
    try {
      run = await this.assistantTurns.prepare(id, user, body);
    } catch (error) {
      if (!(error instanceof LayoutQuotaError)) throw error;
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'AI_LAYOUT_DAILY_LIMIT',
          message: error.message,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    streamAssistant(this.assistantTurns.stream(run), res);
  }
}
