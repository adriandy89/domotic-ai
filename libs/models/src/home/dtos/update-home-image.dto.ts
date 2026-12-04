import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { IsHomeImage } from '../decorators/is-home-image.decorator';

export class UpdateHomeImageDto {
  @ApiProperty({
    description:
      'Floor plan: a bundled plan (/homes/home-N.jpg) or an https URL',
    example: '/homes/home-1.jpg',
    required: false,
    maxLength: 500,
    minLength: 1,
  })
  @IsOptional()
  @IsString()
  @IsHomeImage()
  readonly image: string;
}
