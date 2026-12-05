import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { NoRateLimit } from '../security/rate-limit';
import { EdgeService, EdgeExecutionInput } from './edge.service';
import { EdgeTokenGuard } from './edge-token.guard';

interface UploadExecutionsDto {
  homeUniqueId: string;
  executions: EdgeExecutionInput[];
}

/**
 * Edge-facing endpoints (token-auth, no session):
 *   GET  /api/v1/edge/rules/:homeUniqueId  → signed offline bundle (pull fallback)
 *   POST /api/v1/edge/executions           → upload buffered executions (idempotent)
 *   POST /api/v1/edge/display-commands     → commands run for displays (hub mode)
 * Never rate limited: it carries what the homes ran while offline.
 */
@Controller('edge')
@UseGuards(EdgeTokenGuard)
@NoRateLimit()
export class EdgeController {
  constructor(private readonly edgeService: EdgeService) {}

  @Get('rules/:homeUniqueId')
  async getRules(@Param('homeUniqueId') homeUniqueId: string) {
    const signed = await this.edgeService.getSignedBundle(homeUniqueId);
    if (!signed) throw new NotFoundException('home not found');
    return signed;
  }

  @Post('executions')
  async uploadExecutions(@Body() body: UploadExecutionsDto) {
    return this.edgeService.ingestExecutions(
      body.homeUniqueId,
      body.executions ?? [],
    );
  }

  /** `{ homeUniqueId, items }`: the token guard checks the home. */
  @Post('display-commands')
  async uploadDisplayCommands(
    @Body() body: { homeUniqueId: string; items?: unknown },
  ) {
    return this.edgeService.ingestDisplayCommands(body.homeUniqueId, {
      items: body.items,
    });
  }
}
