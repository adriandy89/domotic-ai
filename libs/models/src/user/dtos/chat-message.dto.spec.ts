import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ChatMessageDto } from './chat-message.dto';

const errors = (body: object) =>
  validateSync(plainToInstance(ChatMessageDto, body)).map((e) => e.property);

describe('ChatMessageDto', () => {
  it('takes a message with or without a conversation', () => {
    expect(errors({ message: 'hola' })).toEqual([]);
    expect(
      errors({
        message: 'hola',
        conversationId: '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f',
      }),
    ).toEqual([]);
  });

  it('refuses the threads of the 3D design assistant', () => {
    expect(errors({ message: 'hola', conversationId: 'layout:h1:u2' })).toEqual(
      ['conversationId'],
    );
    expect(errors({ message: 'hola', conversationId: 'LAYOUT:h1:u2' })).toEqual(
      ['conversationId'],
    );
  });
});
