import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, ValidateBy } from 'class-validator';
import { isLayoutThreadId } from '../../home/interfaces/layout-assistant.interface';

export class ChatMessageDto {
  @ApiProperty({
    description: 'The message to send to the AI assistant',
    example: '¿Qué tiempo hace en Madrid?',
  })
  @IsString()
  readonly message: string;

  @ApiPropertyOptional({
    description: 'Optional conversation ID to maintain context',
    example: 'uuid-v4-string',
  })
  @IsOptional()
  @IsString()
  @ValidateBy({
    name: 'isChatConversation',
    validator: {
      validate: (v: unknown) => typeof v === 'string' && !isLayoutThreadId(v),
      defaultMessage: () =>
        'conversationId must not be a design-assistant thread',
    },
  })
  readonly conversationId?: string;

  @ApiPropertyOptional({
    description: 'Optional timezone for time-aware responses',
    example: 'Europe/Madrid',
  })
  @IsOptional()
  @IsString()
  readonly timeZone?: string;
}
