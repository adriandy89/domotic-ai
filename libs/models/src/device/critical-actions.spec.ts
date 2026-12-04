import {
  criticalCommandKeys,
  isCriticalAction,
  mayRunCriticalActions,
} from './critical-actions';

const lock = {
  property: 'state',
  type: 'binary',
  valueOn: 'LOCK',
  valueOff: 'UNLOCK',
};
const light = {
  property: 'state',
  type: 'binary',
  valueOn: 'ON',
  valueOff: 'OFF',
};
const siren = { property: 'warning', type: 'composite' };
const tuyaAlarm = {
  property: 'alarm',
  type: 'binary',
  valueOn: true,
  valueOff: false,
};
const brightness = { property: 'brightness', type: 'numeric' };

describe('critical actions', () => {
  it.each([
    ['a lock', lock],
    ['a zigbee siren', siren],
    ['a binary alarm', tuyaAlarm],
  ])('treats %s as critical', (_, action) => {
    expect(isCriticalAction(action)).toBe(true);
  });

  it.each([
    ['a light', light],
    ['a dimmer', brightness],
  ])('does not treat %s as critical', (_, action) => {
    expect(isCriticalAction(action)).toBe(false);
  });

  it('finds the command keys that reach a critical action', () => {
    expect(criticalCommandKeys({ state: 'UNLOCK' }, [lock])).toEqual(['state']);
    expect(
      criticalCommandKeys({ state: 'ON', brightness: 10 }, [light, brightness]),
    ).toEqual([]);
    expect(criticalCommandKeys({ unknown: 1 }, [lock])).toEqual([]);
  });

  it('lets only MANAGER and ADMIN run them (fails closed)', () => {
    expect(mayRunCriticalActions('ADMIN')).toBe(true);
    expect(mayRunCriticalActions('MANAGER')).toBe(true);
    for (const role of ['USER', 'GUEST', undefined, null, '', 'admin']) {
      expect(mayRunCriticalActions(role)).toBe(false);
    }
  });
});
