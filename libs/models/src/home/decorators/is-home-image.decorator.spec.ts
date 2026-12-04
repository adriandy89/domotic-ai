import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateHomeDto } from '../dtos/create-home.dto';
import { UpdateHomeDto } from '../dtos/update-home.dto';
import { UpdateHomeImageDto } from '../dtos/update-home-image.dto';
import { isHomeImage } from './is-home-image.decorator';

describe('isHomeImage', () => {
  it.each([
    '/homes/home-1.jpg',
    '/homes/home-19.jpg',
    'https://example.com/plan.jpg',
    'https://cdn.example.com/a/b/plan.png?v=2#top',
  ])('accepts %s', (value) => {
    expect(isHomeImage(value)).toBe(true);
  });

  it.each([
    ['plain http', 'http://example.com/plan.jpg'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='],
    ['protocol-relative', '//evil.example/plan.jpg'],
    ['another local path', '/api/v1/users/me'],
    ['path traversal', '/homes/../api/v1/users'],
    ['credentials', 'https://user:pass@example.com/plan.jpg'],
    ['a quote', 'https://example.com/a"onerror="x.jpg'],
    ['whitespace', 'https://example.com/a plan.jpg'],
    ['a backslash', 'https://example.com\\@evil.example/plan.jpg'],
    ['too long', `https://example.com/${'a'.repeat(490)}.jpg`],
    ['empty', ''],
    ['not a string', 42],
  ])('refuses %s', (_, value) => {
    expect(isHomeImage(value)).toBe(false);
  });
});

describe('home DTOs', () => {
  const errorsFor = async (cls: new () => object, image: unknown) => {
    const dto = plainToInstance(cls, { name: 'Casa', image });
    const errors = await validate(dto);
    return errors.filter((e) => e.property === 'image');
  };

  it.each([CreateHomeDto, UpdateHomeDto, UpdateHomeImageDto])(
    '%p refuses an image that is not a plan or an https URL',
    async (cls) => {
      expect(await errorsFor(cls, 'javascript:alert(1)')).toHaveLength(1);
      expect(await errorsFor(cls, 'http://example.com/a.jpg')).toHaveLength(1);
      expect(await errorsFor(cls, '/homes/home-3.jpg')).toHaveLength(0);
      expect(await errorsFor(cls, 'https://example.com/a.jpg')).toHaveLength(0);
    },
  );
});
