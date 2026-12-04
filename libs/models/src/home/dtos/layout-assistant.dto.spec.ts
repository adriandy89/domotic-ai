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

describe('LayoutAssistantDto image', () => {
  /** Base64 of bytes that start with a format's signature. */
  const b64 = (head: number[], size = 300) =>
    Buffer.concat([Buffer.from(head), Buffer.alloc(size, 7)]).toString(
      'base64',
    );
  const JPEG = b64([0xff, 0xd8, 0xff, 0xe0]);
  const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const WEBP = b64([
    ...Buffer.from('RIFF'),
    0,
    0,
    0,
    0,
    ...Buffer.from('WEBP'),
  ]);

  it('accepts a JPEG, PNG or WebP photo of a plan', async () => {
    for (const [mediaType, data] of [
      ['image/jpeg', JPEG],
      ['image/png', PNG],
      ['image/webp', WEBP],
    ]) {
      expect(await check({ ...ok, image: { mediaType, data } })).toEqual([]);
    }
  });

  it.each([
    ['another type', { mediaType: 'image/gif', data: JPEG }],
    ['bytes of another format', { mediaType: 'image/png', data: JPEG }],
    ['not base64', { mediaType: 'image/jpeg', data: `${JPEG.slice(0, 40)}$%` }],
    [
      'a data URL',
      { mediaType: 'image/jpeg', data: `data:image/jpeg;base64,${JPEG}` },
    ],
    ['nothing', { mediaType: 'image/jpeg', data: '' }],
    [
      'more than 1 MB of base64',
      { mediaType: 'image/jpeg', data: b64([0xff, 0xd8, 0xff], 800_000) },
    ],
    ['extra fields', { mediaType: 'image/jpeg', data: JPEG, url: 'x' }],
    ['a string', 'image/jpeg'],
  ])('refuses %s', async (_label, image) => {
    expect(await check({ ...ok, image })).toEqual(['image']);
  });
});
