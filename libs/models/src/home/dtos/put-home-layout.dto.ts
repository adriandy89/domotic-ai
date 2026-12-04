import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsObject, IsOptional, Max, Min } from 'class-validator';

/** Where a saved version came from, kept with its revision. */
export const HOME_LAYOUT_SOURCES = [
  'manual',
  'template',
  'assistant',
  'restore',
] as const;
export type HomeLayoutSource = (typeof HOME_LAYOUT_SOURCES)[number];

/**
 * Saves a home's 3D layout. `data` is a HomeLayoutDoc; its shape is checked by
 * `validateLayout` (libs/home-layout), not here, so the engine stays the one
 * source of truth. `baseVersion` is the version the editor started from
 * (0 = the home has no layout yet). `source` says where this version came
 * from (default `manual`); anything else is refused.
 */
export class PutHomeLayoutDto {
  @ApiProperty({
    description: 'The layout document (HomeLayoutDoc, schemaVersion 1)',
    type: Object,
  })
  @IsObject()
  readonly data: Record<string, unknown>;

  @ApiProperty({
    description: 'Version the editor started from; 0 creates the layout',
    example: 0,
  })
  @IsInt()
  @Min(0)
  @Max(2_000_000_000)
  readonly baseVersion: number;

  @ApiPropertyOptional({
    description: 'Where this version came from',
    enum: HOME_LAYOUT_SOURCES,
    default: 'manual',
  })
  @IsOptional()
  @IsIn(HOME_LAYOUT_SOURCES)
  readonly source?: HomeLayoutSource;
}
