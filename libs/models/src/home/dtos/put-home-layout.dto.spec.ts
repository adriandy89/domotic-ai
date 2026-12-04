import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PutHomeLayoutDto } from './put-home-layout.dto';

const check = (body: Record<string, unknown>) =>
  validate(plainToInstance(PutHomeLayoutDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

describe('PutHomeLayoutDto', () => {
  it('accepts a save with or without a known source', async () => {
    expect(await check({ data: {}, baseVersion: 0 })).toEqual([]);
    for (const source of ['manual', 'template', 'assistant', 'restore']) {
      expect(await check({ data: {}, baseVersion: 3, source })).toEqual([]);
    }
  });

  it('refuses an unknown source (fail closed)', async () => {
    const errors = await check({ data: {}, baseVersion: 1, source: 'import' });
    expect(errors.map((e) => e.property)).toEqual(['source']);
  });
});
