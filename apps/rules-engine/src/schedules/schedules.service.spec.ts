/**
 * SchedulesService.executeSchedule — a schedule acts as its author: it runs
 * only while the author is active and still a member of the home.
 */
import { SchedulesService } from './schedules.service';

const schedule = (user: unknown) => ({
  id: 's1',
  name: 'Night',
  active: true,
  run_offline: false,
  frequency: 'DAILY',
  home: { id: 'h1', unique_id: 'home-1', edge_enabled: false },
  user,
  actions: [
    {
      id: 'a1',
      device_id: 'd1',
      attribute: 'state',
      data: { value: 'ON' },
    },
  ],
});

function makeService(user: unknown) {
  const db = {
    schedule: {
      findUnique: jest.fn().mockResolvedValue(schedule(user)),
      update: jest.fn(),
    },
    device: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ unique_id: 'lamp', organization_id: 'org1' }),
    },
  };
  const nats = { emit: jest.fn().mockResolvedValue(undefined) };
  const service = new SchedulesService(db as any, nats as any, {} as any);
  return { service, nats };
}

describe('SchedulesService.executeSchedule', () => {
  it('runs for an active member of the home', async () => {
    const { service, nats } = makeService({
      is_active: true,
      role: 'MANAGER',
      expiration_time: null,
      organization: { is_active: true },
      homes: [{ home_id: 'h1' }],
    });
    await service.executeSchedule('s1');
    expect(nats.emit).toHaveBeenCalled();
  });

  it.each([
    [
      'disabled',
      {
        is_active: false,
        role: 'MANAGER',
        expiration_time: null,
        organization: { is_active: true },
        homes: [{ home_id: 'h1' }],
      },
    ],
    [
      'removed from the home',
      {
        is_active: true,
        role: 'MANAGER',
        expiration_time: null,
        organization: { is_active: true },
        homes: [],
      },
    ],
    [
      'demoted to USER',
      {
        is_active: true,
        role: 'USER',
        expiration_time: null,
        organization: { is_active: true },
        homes: [{ home_id: 'h1' }],
      },
    ],
  ])('does nothing when its author was %s', async (_, user) => {
    const { service, nats } = makeService(user);
    await service.executeSchedule('s1');
    expect(nats.emit).not.toHaveBeenCalled();
  });
});
