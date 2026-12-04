import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateBy,
} from 'class-validator';

/** Entity ids of a layout (libs/home-layout ID_PATTERN). */
const LAYOUT_ID = /^[a-z0-9_-]{1,40}$/;

const DEVICE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Devices a home can have, at most (the assistant reads 300). */
export const ASSISTANT_DEVICE_KINDS_MAX = 300;

/**
 * Device id → kind word (light, switch…): a plain object with at most 300
 * entries. Which words are kinds is the engine's business: an unknown one
 * just means "other".
 */
function IsDeviceKinds() {
  return ValidateBy({
    name: 'isDeviceKinds',
    validator: {
      validate: (value: unknown) => {
        if (typeof value !== 'object' || value === null) return false;
        if (Array.isArray(value)) return false;
        const entries = Object.entries(value as Record<string, unknown>);
        return (
          entries.length <= ASSISTANT_DEVICE_KINDS_MAX &&
          entries.every(
            ([id, kind]) =>
              DEVICE_ID.test(id) &&
              typeof kind === 'string' &&
              /^[a-z]{1,20}$/.test(kind),
          )
        );
      },
      defaultMessage: () =>
        `deviceKinds must map up to ${ASSISTANT_DEVICE_KINDS_MAX} device ids to a kind`,
    },
  });
}

export const ASSISTANT_LOCALES = ['en', 'es', 'fr'] as const;
export type AssistantLocale = (typeof ASSISTANT_LOCALES)[number];

/**
 * One message to the design assistant of the 3D editor. `draft` is the
 * editor's current document (checked by `validateLayout`, like a save);
 * the assistant changes a copy and streams the ops back, it never saves.
 * `selection` (ids of rooms, walls, items…) and `levelId` say what "this"
 * and "here" mean.
 */
export class LayoutAssistantDto {
  @ApiProperty({ description: 'What the user asks for', maxLength: 2000 })
  @IsString()
  @Length(1, 2000)
  readonly message: string;

  @ApiProperty({
    description: 'The current draft (HomeLayoutDoc, schemaVersion 1)',
    type: Object,
  })
  @IsObject()
  readonly draft: Record<string, unknown>;

  @ApiProperty({ description: 'Saved version the draft started from' })
  @IsInt()
  @Min(0)
  @Max(2_000_000_000)
  readonly baseVersion: number;

  @ApiPropertyOptional({
    description: 'Selected entities (ids), as context',
    type: [String],
    maxItems: 50,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Matches(LAYOUT_ID, { each: true })
  readonly selection?: string[];

  @ApiPropertyOptional({ description: 'The level on screen' })
  @IsOptional()
  @Matches(LAYOUT_ID)
  readonly levelId?: string;

  @ApiPropertyOptional({
    description: 'Language of the UI (names of new rooms, replies)',
    enum: ASSISTANT_LOCALES,
  })
  @IsOptional()
  @IsIn(ASSISTANT_LOCALES)
  readonly locale?: AssistantLocale;

  @ApiPropertyOptional({
    description:
      "Kinds of the home's devices (id → light, switch…), as the editor reads them",
    type: Object,
  })
  @IsOptional()
  @IsDeviceKinds()
  readonly deviceKinds?: Record<string, string>;
}
