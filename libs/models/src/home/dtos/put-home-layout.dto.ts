import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsObject, Max, Min } from 'class-validator';

/**
 * Saves a home's 3D layout. `data` is a HomeLayoutDoc; its shape is checked by
 * `validateLayout` (libs/home-layout), not here, so the engine stays the one
 * source of truth. `baseVersion` is the version the editor started from
 * (0 = the home has no layout yet).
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
}
