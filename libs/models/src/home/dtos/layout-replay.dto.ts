import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** The longest replay: the view looks back one day at most. */
export const REPLAY_MAX_HOURS = 24;

/** `GET /homes/:id/layout/replay?hours=` — how far back to look. */
export class LayoutReplayQueryDto {
  @ApiPropertyOptional({
    description: 'Hours to look back (1 to 24)',
    minimum: 1,
    maximum: REPLAY_MAX_HOURS,
    default: REPLAY_MAX_HOURS,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(REPLAY_MAX_HOURS)
  readonly hours: number = REPLAY_MAX_HOURS;
}
