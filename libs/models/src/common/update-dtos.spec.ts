/**
 * Update DTOs carry only what the client sent: the API's ValidationPipe
 * returns the validated instance as plain data, so a field initializer in a Create DTO would be inherited by its
 * PartialType and silently written on every edit — re-enabling a disabled
 * device or disabling the edited user.
 */
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateDeviceDto } from '../device/dtos/update-device.dto';
import { UpdateUserDto } from '../user/dtos/update-user.dto';

// Same options as apps/api/src/main.ts.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
});
const parse = (metatype: new () => object, body: object) =>
  pipe.transform(body, { type: 'body', metatype });

describe('UpdateDeviceDto', () => {
  it('does not add `disabled` to a rename', async () => {
    const dto = await parse(UpdateDeviceDto, { name: 'Front door' });
    expect(dto).not.toHaveProperty('disabled');
  });
});

describe('UpdateUserDto', () => {
  it('does not add `is_active` or `language` to an edit', async () => {
    const dto = await parse(UpdateUserDto, { name: 'Ana' });
    expect(dto).not.toHaveProperty('is_active');
    expect(dto).not.toHaveProperty('language');
  });

  it.each([
    ['password', { password: 'hunter22' }],
    ['email', { email: 'victim@example.com' }],
  ])('refuses %s', async (_, body) => {
    await expect(parse(UpdateUserDto, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
