import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateUserDto } from './create-user.dto';

/**
 * No `password` (it would be stored unhashed, and nothing signs in with it)
 * and no `email`: an account is claimed by its email at first OAuth sign-in,
 * so changing it would hand the account to whoever owns the new address.
 */
export class UpdateUserDto extends PartialType(
  OmitType(CreateUserDto, ['password', 'email'] as const),
) {}
