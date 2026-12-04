import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  IsEmail,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NotificationChannel, Role } from 'generated/prisma/enums';
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES } from '../enums';
import type { Language } from '../enums';

export class CreateUserDto {
  @ApiProperty({
    description: 'email',
    example: 'johndoe@example.com',
    maxLength: 255,
    minLength: 2,
  })
  @IsString()
  @IsEmail()
  @MinLength(2)
  @MaxLength(255)
  readonly email: string;

  // phone
  @ApiProperty({
    description: 'phone with country code',
    example: '34692789012',
    minLength: 8,
    maxLength: 32,
    required: false,
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(32)
  readonly phone?: string;

  @ApiProperty({
    description: 'name',
    example: 'John Doe',
    maxLength: 124,
    minLength: 2,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(124)
  readonly name: string;

  @ApiProperty({
    description: 'password',
    example: 'Password123*',
    maxLength: 32,
    minLength: 8,
  })
  @IsString()
  @MinLength(8)
  @MaxLength(32)
  @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9])(?=.{8,})/)
  readonly password: string;

  @ApiProperty({
    description: `Enable/Disable`,
    default: false,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  // No initializers here: UpdateUserDto (PartialType) would inherit them and
  // disable the user (or reset the language) on every edit. Prisma applies
  // the same defaults on create.
  readonly is_active?: boolean;

  @ApiProperty({
    description: 'role',
    example: Role.USER,
    enum: Role,
  })
  @IsOptional()
  @IsEnum(Role)
  readonly role?: Role;

  @ApiPropertyOptional({
    enum: [NotificationChannel],
    default: [NotificationChannel.EMAIL],
  })
  @IsString({ each: true })
  @IsOptional()
  readonly channels: NotificationChannel[];

  @ApiPropertyOptional({
    description: 'Preferred language (ISO 639-1) for UI and notifications',
    enum: SUPPORTED_LANGUAGES,
    default: DEFAULT_LANGUAGE,
  })
  @IsOptional()
  @IsIn(SUPPORTED_LANGUAGES as readonly string[])
  readonly language?: Language;
}
