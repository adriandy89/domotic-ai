import { haCommandTopicsOutsideHome, isHomeTopic } from './home-topic';

describe('isHomeTopic', () => {
  it.each([
    'home/id/home-a/zigbee/lamp/set',
    'home/id/home-a/wifi/tv1/set/power',
  ])('accepts %s inside home-a', (topic) => {
    expect(isHomeTopic(topic, 'home-a')).toBe(true);
  });

  it.each([
    ['another home', 'home/id/home-b/zigbee/Front Door/set'],
    ['a home whose id starts the same', 'home/id/home-ab/zigbee/lock/set'],
    ['the bare prefix', 'home/id/home-a/'],
    ['a multi-level wildcard', 'home/id/home-a/#'],
    ['a single-level wildcard', 'home/id/home-a/+/lock/set'],
    ['a NUL', 'home/id/home-a/zigbee/lock\u0000/set'],
    ['a topic outside homes', 'zigbee2mqtt/lock/set'],
    ['a non-string', 42],
  ])('refuses %s', (_, topic) => {
    expect(isHomeTopic(topic, 'home-a')).toBe(false);
  });

  it('fails closed without a home', () => {
    expect(isHomeTopic('home/id//x', '')).toBe(false);
  });
});

describe('haCommandTopicsOutsideHome', () => {
  const config = (over: Record<string, unknown> = {}) => ({
    dev: { ids: ['tv1'], name: 'TV' },
    '~': 'home/id/home-a/wifi/tv1',
    avty_t: '~/availability',
    cmps: {
      power: {
        p: 'switch',
        uniq_id: 'tv1_power',
        stat_t: '~/state',
        cmd_t: '~/set/power',
        ...over,
      },
    },
  });

  it('is empty for a config inside its home', () => {
    expect(haCommandTopicsOutsideHome(config() as any, 'home-a')).toEqual([]);
  });

  it('lists a command topic in another home', () => {
    expect(
      haCommandTopicsOutsideHome(
        config({ cmd_t: 'home/id/home-b/zigbee/Front Door/set' }) as any,
        'home-a',
      ),
    ).toEqual(['home/id/home-b/zigbee/Front Door/set']);
  });

  it('lists a wildcard command topic', () => {
    expect(
      haCommandTopicsOutsideHome(
        config({ cmd_t: 'home/id/#' }) as any,
        'home-a',
      ),
    ).toEqual(['home/id/#']);
  });

  it('ignores state and availability topics (not published to)', () => {
    expect(
      haCommandTopicsOutsideHome(
        {
          ...config({ stat_t: 'home/id/home-b/zigbee/door/state' }),
          avty_t: 'home/TheengsGateway/LWT',
        } as any,
        'home-a',
      ),
    ).toEqual([]);
  });
});
