import { IsBoolean, IsOptional, IsString, Length } from 'class-validator';

export class CreateDisplayDto {
  @IsString()
  @Length(1, 80)
  readonly name!: string;

  /** May it control devices at all (default true). */
  @IsOptional()
  @IsBoolean()
  readonly allowControl?: boolean;

  /** May it operate locks and sirens (default true). */
  @IsOptional()
  @IsBoolean()
  readonly allowCritical?: boolean;
}
