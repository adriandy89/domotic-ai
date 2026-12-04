import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LayoutAssistantDto } from './layout-assistant.dto';

const check = async (body: Record<string, unknown>) =>
  (
    await validate(plainToInstance(LayoutAssistantDto, body), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).map((e) => e.property);

const UUID = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';

const ok = { message: 'Un piso de 2 dormitorios', draft: {}, baseVersion: 0 };

describe('LayoutAssistantDto', () => {
  it('accepts a message with its draft, and optional context', async () => {
    expect(await check(ok)).toEqual([]);
    expect(
      await check({
        ...ok,
        selection: ['r1', 'w12', 'i3'],
        levelId: 'l0',
        locale: 'es',
        deviceKinds: { [UUID]: 'light' },
      }),
    ).toEqual([]);
  });

  it.each([
    ['an empty message', { ...ok, message: '' }, 'message'],
    [
      'a message over 2000 characters',
      { ...ok, message: 'x'.repeat(2001) },
      'message',
    ],
    ['a draft that is not an object', { ...ok, draft: 'doc' }, 'draft'],
    ['a negative version', { ...ok, baseVersion: -1 }, 'baseVersion'],
    [
      'device kinds that are a list',
      { ...ok, deviceKinds: ['light'] },
      'deviceKinds',
    ],
    [
      'a device kind keyed by something else than a device id',
      { ...ok, deviceKinds: { r1: 'light' } },
      'deviceKinds',
    ],
    [
      'a device kind that is not a word',
      { ...ok, deviceKinds: { [UUID]: { kind: 'light' } } },
      'deviceKinds',
    ],
    [
      'device kinds for over 300 devices',
      {
        ...ok,
        deviceKinds: Object.fromEntries(
          Array.from({ length: 301 }, (_, i) => [
            `3f2b8c9e-1d4a-4b6f-9c2e-${String(i).padStart(12, '0')}`,
            'light',
          ]),
        ),
      },
      'deviceKinds',
    ],
    [
      'too many selected ids',
      { ...ok, selection: Array.from({ length: 51 }, (_, i) => `i${i}`) },
      'selection',
    ],
    [
      'a selected id that is not an id',
      { ...ok, selection: ['r1', 'DROP TABLE'] },
      'selection',
    ],
    ['a bad level id', { ...ok, levelId: '../x' }, 'levelId'],
    ['an unknown locale', { ...ok, locale: 'de' }, 'locale'],
    ['an unknown field', { ...ok, model: 'gpt' }, 'model'],
  ])('refuses %s', async (_, body, property) => {
    expect(await check(body)).toEqual([property]);
  });
});
