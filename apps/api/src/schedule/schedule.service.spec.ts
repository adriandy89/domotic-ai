/**
 * ScheduleService — a schedule runs as its home, so it may only name a home
 * the user belongs to and devices of that home.
 */
import { AutomationScopeError } from '@app/db';
import { ScheduleService } from './schedule.service';

// home-1 (the user's) holds lamp1; lock-b is in another home.
function makeService({ member = true } = {}) {
  const db = {
    schedule: {
      create: jest.fn().mockResolvedValue({ id: 's1', home_id: 'home-1' }),
      update: jest.fn().mockResolvedValue({ id: 's1', home_id: 'home-1' }),
      findUnique: jest.fn().mockResolvedValue({ home_id: 'home-1' }),
    },
    userHome: {
      findFirst: jest
        .fn()
        .mockResolvedValue(member ? { home_id: 'home-1' } : null),
    },
    device: {
      count: jest.fn(({ where }: any) =>
        Promise.resolve(
          where.home_id === 'home-1'
            ? where.id.in.filter((id: string) => id === 'lamp1').length
            : 0,
        ),
      ),
    },
  };
  const nats = { emit: jest.fn().mockResolvedValue(undefined) };
  const edgeSync = { notifyByHomeId: jest.fn().mockResolvedValue(undefined) };
  const service = new ScheduleService(db as any, nats as any, edgeSync as any);
  return { service, db, edgeSync };
}

const schedule = (device_id: string) =>
  ({
    name: 'Night',
    home_id: 'home-1',
    frequency: 'DAILY',
    date: '2027-01-01T03:00:00Z',
    actions: [{ device_id, attribute: 'state', data: { value: 'ON' } }],
  }) as any;

describe('ScheduleService scope', () => {
  it('creates a schedule on a device of a home the user belongs to', async () => {
    const { service, db } = makeService();
    await service.createSchedule(schedule('lamp1'), 'u1', 'org1');
    expect(db.schedule.create).toHaveBeenCalled();
  });

  it('refuses a home the user does not belong to', async () => {
    const { service, db, edgeSync } = makeService({ member: false });
    await expect(
      service.createSchedule(schedule('lamp1'), 'u1', 'org1'),
    ).rejects.toBeInstanceOf(AutomationScopeError);
    expect(db.schedule.create).not.toHaveBeenCalled();
    expect(edgeSync.notifyByHomeId).not.toHaveBeenCalled();
  });

  it('refuses an action on a device of another home', async () => {
    const { service, db } = makeService();
    await expect(
      service.createSchedule(schedule('lock-b'), 'u1', 'org1'),
    ).rejects.toBeInstanceOf(AutomationScopeError);
    expect(db.schedule.create).not.toHaveBeenCalled();
  });

  it('checks an update against the schedule home when the body names none', async () => {
    const { service, db } = makeService();
    const { home_id: _home, ...body } = schedule('lock-b');
    await expect(
      service.updateSchedule('s1', body, 'u1', 'org1'),
    ).rejects.toBeInstanceOf(AutomationScopeError);
    expect(db.schedule.findUnique).toHaveBeenCalledWith({
      where: { id: 's1' },
      select: { home_id: true },
    });
    expect(db.schedule.update).not.toHaveBeenCalled();
  });
});
