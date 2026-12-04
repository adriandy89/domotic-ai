import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LayoutReplayQueryDto } from './layout-replay.dto';

const parse = (query: Record<string, unknown>) =>
  plainToInstance(LayoutReplayQueryDto, query);
const check = (query: Record<string, unknown>) =>
  validate(parse(query), { whitelist: true, forbidNonWhitelisted: true });

describe('LayoutReplayQueryDto', () => {
  it('takes 1 to 24 hours from the query string, 24 by default', async () => {
    expect(await check({})).toEqual([]);
    expect(parse({}).hours).toBe(24);
    expect(await check({ hours: '1' })).toEqual([]);
    expect(parse({ hours: '6' }).hours).toBe(6);
    expect(await check({ hours: '24' })).toEqual([]);
  });

  it.each([['0'], ['25'], ['1.5'], ['x'], ['-3']])(
    'refuses hours=%s',
    async (hours) => {
      const errors = await check({ hours });
      expect(errors.map((e) => e.property)).toEqual(['hours']);
    },
  );

  it('refuses anything else in the query', async () => {
    const errors = await check({ hours: '2', deviceId: 'x' });
    expect(errors.map((e) => e.property)).toEqual(['deviceId']);
  });
});
