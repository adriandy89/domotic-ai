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

/** The photo or sketch of a plan the assistant may read. */
export const ASSISTANT_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type AssistantImageType = (typeof ASSISTANT_IMAGE_TYPES)[number];
/** Base64 characters of an image, at most (1 MB: the browser scales down). */
export const ASSISTANT_IMAGE_MAX_BASE64 = 1_048_576;

export interface AssistantImage {
  mediaType: AssistantImageType;
  /** Plain base64 (no data: URL). */
  data: string;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Whether the bytes start like the format they claim to be. */
function hasSignature(type: AssistantImageType, head: Buffer): boolean {
  switch (type) {
    case 'image/jpeg':
      return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case 'image/png':
      return head.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
    case 'image/webp':
      return (
        head.subarray(0, 4).toString('latin1') === 'RIFF' &&
        head.subarray(8, 12).toString('latin1') === 'WEBP'
      );
  }
}

/** `{ mediaType, data }` and nothing else: a known type, base64 that
 * starts like that type, at most 1 MB of it. */
export function isAssistantImage(value: unknown): value is AssistantImage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (
    keys.length !== 2 ||
    !keys.includes('mediaType') ||
    !keys.includes('data')
  ) {
    return false;
  }
  const { mediaType, data } = value as Record<string, unknown>;
  if (!(ASSISTANT_IMAGE_TYPES as readonly unknown[]).includes(mediaType)) {
    return false;
  }
  if (
    typeof data !== 'string' ||
    data.length < 16 ||
    data.length > ASSISTANT_IMAGE_MAX_BASE64 ||
    data.length % 4 !== 0 ||
    !BASE64.test(data)
  ) {
    return false;
  }
  return hasSignature(
    mediaType as AssistantImageType,
    Buffer.from(data.slice(0, 16), 'base64'),
  );
}

function IsAssistantImage() {
  return ValidateBy({
    name: 'isAssistantImage',
    validator: {
      validate: (value: unknown) => isAssistantImage(value),
      defaultMessage: () =>
        `image must be { mediaType: ${ASSISTANT_IMAGE_TYPES.join(' | ')}, data: base64 } of at most ${ASSISTANT_IMAGE_MAX_BASE64} characters`,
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

  @ApiPropertyOptional({
    description:
      'A photo or sketch of a floor plan to start from (JPEG, PNG or WebP, base64, up to 1 MB)',
    type: Object,
  })
  @IsOptional()
  @IsAssistantImage()
  readonly image?: AssistantImage;
}
